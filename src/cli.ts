#!/usr/bin/env node
/**
 * auto-speech CLI — unified entry point with subcommands.
 *
 * Pipeline stages (each can run independently on an output dir):
 *   slides       — Extract Google Slides + generate script
 *   voice        — Edge TTS synthesis
 *   content      — Extract title/bullets via Claude CLI
 *   highlights   — Add subtitle keyword highlights via Claude CLI
 *   pollinations — Generate AI background images (free)
 *   manifest     — Build manifest.json from existing assets
 *   render       — Render final video via Remotion
 *   all          — Run full pipeline for a Google Slides URL
 */
import "dotenv/config";
import { Command } from "commander";
import {
  ingestSlides,
  ingestPpt,
  runVoiceStep,
  extractContent,
  addHighlights,
  runPollinations,
  generateIllustrations,
  narratorRewrite,
  buildManifestStep,
  mergeSubtitles,
  renderVideo,
} from "./pipeline.js";
import { loginYouTube, logoutYouTube } from "./publisher/oauth.js";
import { runReview } from "./qa/review.js";
import { iterate } from "./qa/iterate.js";
import {
  buildYouTubeMetadata,
  uploadToYouTube,
} from "./publisher/youtube.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Manifest } from "./types.js";
import { loadConfig } from "./config.js";
import { resolveOutputBase } from "./output-base.js";
import { withRunLogger } from "./logger.js";
import { printSummary } from "./summary.js";

// ---- Friendly error handler ----
function fatal(label: string, err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`\n✗ ${label} failed: ${msg}\n`);
  if (process.env.DEBUG === "1" && err instanceof Error && err.stack) {
    console.error(err.stack);
  } else {
    console.error("  (Set DEBUG=1 for full stack trace.)\n");
  }
  process.exit(1);
}

const program = new Command();

program
  .name("auto-speech")
  .description("AI Video Production Pipeline")
  .version("2.8.0")
  .option(
    "--brand <name>",
    "Brand profile folder under brands/ (e.g. default, 跨域版). Also settable via AUTO_SPEECH_BRAND env var.",
  )
  .hook("preAction", (thisCommand) => {
    const brand = thisCommand.opts().brand;
    if (brand) process.env.AUTO_SPEECH_BRAND = brand;
  });

// ------------------------------------------------------------
// slides <url>
// ------------------------------------------------------------
program
  .command("slides <url>")
  .description("Extract Google Slides and generate script. Output: <title>_v<major>.<minor>_(<pages>p)/")
  .option("-p, --pages <N>", "Max pages to extract", (v) => parseInt(v, 10))
  .option("--output-base <path>", "Base output directory (default: ~/Documents/gen_video)")
  .option("--major-bump", "Increment major version (1.5 → 2.0) instead of minor (1.5 → 1.6)")
  .action(async (url: string, opts: { pages?: number; outputBase?: string; majorBump?: boolean }) => {
    try {
      const config = await loadConfig("config.yaml").catch(() => loadConfig());
      const outputBase = resolveOutputBase({ cliFlag: opts.outputBase, config });
      const out = await ingestSlides({ url, maxPages: opts.pages, outputBase, majorBump: opts.majorBump });
      console.log(`\n✓ Output dir: ${out}`);
    } catch (err) {
      fatal("slides", err);
    }
  });

// ------------------------------------------------------------
// ppt <file>
// ------------------------------------------------------------
program
  .command("ppt <pptxPath>")
  .description("Extract a .pptx file (LibreOffice + poppler required) and generate script. Output: <title>_v<major>.<minor>_(<pages>p)/")
  .option("-p, --pages <N>", "Max pages to extract", (v) => parseInt(v, 10))
  .option("--output-base <path>", "Base output directory (default: ~/Documents/gen_video)")
  .option("--major-bump", "Increment major version (1.5 → 2.0) instead of minor (1.5 → 1.6)")
  .action(async (pptxPath: string, opts: { pages?: number; outputBase?: string; majorBump?: boolean }) => {
    try {
      const config = await loadConfig("config.yaml").catch(() => loadConfig());
      const outputBase = resolveOutputBase({ cliFlag: opts.outputBase, config });
      const out = await ingestPpt({ pptxPath, maxPages: opts.pages, outputBase, majorBump: opts.majorBump });
      console.log(`\n✓ Output dir: ${out}`);
    } catch (err) {
      fatal("ppt", err);
    }
  });

// ------------------------------------------------------------
// narrate <output-dir>  [--humor 0-10] [--liveliness 0-10] [--formality 0-10]
// ------------------------------------------------------------
program
  .command("narrate <outputDir>")
  .description(
    "Rewrite script into documentary narrator style with voice direction markers ([pause] / [slow]). Personality dials override brand.yaml defaults.",
  )
  .option("--humor <n>", "幽默度 0-10 (0=嚴肅 / 5=一點幽默 / 10=脫口秀)")
  .option("--liveliness <n>", "活潑度 0-10 (0=冥想 / 5=平衡 / 10=熱血)")
  .option("--formality <n>", "正式度 0-10 (0=朋友閒聊 / 5=正式講者 / 10=學術嚴謹)")
  .action(async (outputDir: string, opts: { humor?: string; liveliness?: string; formality?: string }) => {
    try {
      const parseDial = (s?: string): number | undefined => {
        if (s === undefined) return undefined;
        const n = Number(s);
        if (!Number.isFinite(n) || n < 0 || n > 10) {
          throw new Error(`Dial value must be between 0 and 10 (got: ${s})`);
        }
        return n;
      };
      await withRunLogger(outputDir, "narrate", () =>
        narratorRewrite(outputDir, {
          humor: parseDial(opts.humor),
          liveliness: parseDial(opts.liveliness),
          formality: parseDial(opts.formality),
        }),
      );
    } catch (err) {
      fatal("narrate", err);
    }
  });

// ------------------------------------------------------------
// voice <output-dir>
// ------------------------------------------------------------
program
  .command("voice <outputDir>")
  .description("Synthesize TTS audio from script.json (skips scenes with existing audio by default)")
  .option("--force", "Re-synth all scenes, even if audio already exists")
  .action(async (outputDir: string, opts: { force?: boolean }) => {
    try {
      await withRunLogger(outputDir, "voice", () => runVoiceStep(outputDir, { force: opts.force }));
    } catch (err) {
      fatal("voice", err);
    }
  });

// ------------------------------------------------------------
// content <output-dir>
// ------------------------------------------------------------
program
  .command("content <outputDir>")
  .description("Extract title+bullets for each scene via Claude CLI (skips scenes with existing content by default)")
  .option("--force", "Re-generate content for all scenes, overwriting content.json")
  .action(async (outputDir: string, opts: { force?: boolean }) => {
    try {
      await withRunLogger(outputDir, "content", () => extractContent(outputDir, { force: opts.force }));
    } catch (err) {
      fatal("content", err);
    }
  });

// ------------------------------------------------------------
// highlights <output-dir>
// ------------------------------------------------------------
program
  .command("highlights <outputDir>")
  .description("Add keyword highlights to subtitles via Claude CLI (skips already-highlighted segments by default)")
  .option("--force", "Re-generate highlights for all segments")
  .action(async (outputDir: string, opts: { force?: boolean }) => {
    try {
      await withRunLogger(outputDir, "highlights", () => addHighlights(outputDir, { force: opts.force }));
    } catch (err) {
      fatal("highlights", err);
    }
  });

// ------------------------------------------------------------
// append-slides <existingDir> <url> --pages <range>
// ------------------------------------------------------------
program
  .command("append-slides <existingDir> <slidesUrl>")
  .description("Append new scenes from a Google Slides page range to an existing output folder (preserves existing scenes)")
  .requiredOption("-p, --pages <range>", "Page range to append (e.g. \"34-35\" or \"3,7,15-17\")")
  .action(async (existingDir: string, slidesUrl: string, opts: { pages: string }) => {
    try {
      const { appendSlides } = await import("./pipeline.js");
      await withRunLogger(existingDir, "append-slides", () =>
        appendSlides({ existingDir, slidesUrl, pageRange: opts.pages }),
      );
    } catch (err) {
      fatal("append-slides", err);
    }
  });

// ------------------------------------------------------------
// detect-regions <output-dir> --scenes <range>
// ------------------------------------------------------------
program
  .command("detect-regions <outputDir>")
  .description("OCR diagram labels (tesseract chi_tra+eng) + match karaoke segments to regions. Tags scene with layout=\"slide-full\".")
  .requiredOption("-s, --scenes <range>", "Scene range to process (e.g. \"6-10\" or \"6,7,8\")")
  .option("--force", "Re-run OCR even if regions.json exists")
  .option("--min-score <n>", "Minimum match score for a segment to attach a region (default 3)", (v) => parseFloat(v))
  .action(async (outputDir: string, opts: { scenes: string; force?: boolean; minScore?: number }) => {
    try {
      const { detectSceneRegions } = await import("./pipeline.js");
      await withRunLogger(outputDir, "detect-regions", () =>
        detectSceneRegions(outputDir, { sceneRange: opts.scenes, force: opts.force, minScore: opts.minScore }),
      );
    } catch (err) {
      fatal("detect-regions", err);
    }
  });

// ------------------------------------------------------------
// summary <output-dir>
// ------------------------------------------------------------
program
  .command("summary <outputDir>")
  .description("Print run summary report: video metrics, per-stage token/time stats, recent runs")
  .action(async (outputDir: string) => {
    try {
      await printSummary(outputDir);
    } catch (err) {
      fatal("summary", err);
    }
  });

// ------------------------------------------------------------
// pollinations <output-dir>
// ------------------------------------------------------------
program
  .command("pollinations <outputDir>")
  .description("Generate AI background images via Pollinations.ai (free)")
  .action(async (outputDir: string) => {
    try {
      await runPollinations(outputDir);
    } catch (err) {
      fatal("pollinations", err);
    }
  });

// ------------------------------------------------------------
// slides-md <dir>
// ------------------------------------------------------------
program
  .command("slides-md <dir>")
  .description(
    "Build scenes/manifest from a plan.md outline (skips Google Slides extract; used by adog Stage 4)",
  )
  .action(async (dir: string) => {
    try {
      const { writeSlidesFromPlan } = await import("./slides-md-loader.js");
      const planPath = join(dir, "plan.md");
      const md = await readFile(planPath, "utf8");
      await writeSlidesFromPlan(md, dir);
      console.log(`✓ slides-md: wrote scenes/ + manifest.json under ${dir}`);
    } catch (err) {
      fatal("slides-md", err);
    }
  });

// ------------------------------------------------------------
// thumbnail <output-dir>  [--force]
// ------------------------------------------------------------
program
  .command("thumbnail <outputDir>")
  .description(
    "Generate YouTube thumbnail (1920×1080 PNG) — punch headline + AI character via Pollinations + Remotion compose. Requires brand.thumbnail.enabled.",
  )
  .option("--force", "Regenerate even if thumbnail.png + character image already exist")
  .option("--headline <text>", "Override headline (default: script.hook.headlines[0] → manifest.title)")
  .action(async (outputDir: string, opts: { force?: boolean; headline?: string }) => {
    try {
      await withRunLogger(outputDir, "thumbnail", async () => {
        const { loadBrand, resolveBrandDir } = await import("./brand/loader.js");
        const { generateThumbnail } = await import("./designer/thumbnail.js");
        const brand = await loadBrand(resolveBrandDir());
        if (!brand.thumbnail.enabled) {
          console.warn("[thumbnail] brand.thumbnail.enabled = false — skipping. Enable in brand.yaml to use.");
          return;
        }
        const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf-8"));
        const script = JSON.parse(await readFile(join(outputDir, "script.json"), "utf-8"));
        await generateThumbnail(
          { outputDir, brand, manifest, script, headline: opts.headline },
          { force: opts.force ?? false },
        );
      });
    } catch (err) {
      fatal("thumbnail", err);
    }
  });

// ------------------------------------------------------------
// manifest <output-dir>
// ------------------------------------------------------------
program
  .command("manifest <outputDir>")
  .description("Build manifest.json from existing pipeline outputs")
  .action(async (outputDir: string) => {
    try {
      await buildManifestStep(outputDir);
    } catch (err) {
      fatal("manifest", err);
    }
  });

// ------------------------------------------------------------
// illustrations <output-dir>
// ------------------------------------------------------------
program
  .command("illustrations <outputDir>")
  .description(
    "Replace slide images with cinematic situational illustrations (Claude CLI + Pollinations)",
  )
  .action(async (outputDir: string) => {
    try {
      await generateIllustrations(outputDir);
    } catch (err) {
      fatal("illustrations", err);
    }
  });

// ------------------------------------------------------------
// merge-subs <output-dir>
// ------------------------------------------------------------
program
  .command("merge-subs <outputDir>")
  .description("Merge per-scene karaoke segments into a single merged.srt with absolute timestamps")
  .action(async (outputDir: string) => {
    try {
      await mergeSubtitles(outputDir);
    } catch (err) {
      fatal("merge-subs", err);
    }
  });

// ------------------------------------------------------------
// render <output-dir> [--preview] [--encoding fast|quality]
// ------------------------------------------------------------
program
  .command("render <outputDir>")
  .description("Render final video via Remotion")
  .option("--preview", "Render 10-second preview (low quality)")
  .option(
    "--encoding <mode>",
    "Encoding mode: fast or quality",
    "quality",
  )
  .action(
    async (
      outputDir: string,
      opts: { preview?: boolean; encoding?: "fast" | "quality" },
    ) => {
      try {
        await withRunLogger(outputDir, "render", () =>
          renderVideo(outputDir, {
            preview: opts.preview,
            encoding: opts.encoding,
          }),
        );
        // Auto-print summary after each render
        if (!opts.preview) {
          console.log("\n");
          await printSummary(outputDir);
        }
      } catch (err) {
        fatal("render", err);
      }
    },
  );

// ------------------------------------------------------------
// all <url> [--pages N] [--preview]
// ------------------------------------------------------------
program
  .command("all <url>")
  .description("Run full pipeline for a Google Slides URL")
  .option("-p, --pages <N>", "Max pages", (v) => parseInt(v, 10))
  .option("--preview", "Render 10-second preview only")
  .option("--no-images", "Skip AI image generation (use slides only)")
  .option("--output-base <path>", "Base output directory (default: ~/Documents/gen_video)")
  .action(
    async (
      url: string,
      opts: { pages?: number; preview?: boolean; images?: boolean; outputBase?: string },
    ) => {
      try {
        const config = await loadConfig("config.yaml").catch(() => loadConfig());
        const outputBase = resolveOutputBase({ cliFlag: opts.outputBase, config });

        console.log("═══ Step 1: Ingest slides ═══");
        const outputDir = await ingestSlides({ url, maxPages: opts.pages, outputBase });

        console.log("\n═══ Step 2: Voice synthesis ═══");
        await runVoiceStep(outputDir);

        console.log("\n═══ Step 3: Extract content cards ═══");
        await extractContent(outputDir);

        console.log("\n═══ Step 4: Add highlights ═══");
        await addHighlights(outputDir);

        if (opts.images !== false) {
          // For slides input, we already have slide images. Skip pollinations.
          // If user explicitly wants AI images, they can run `auto-speech pollinations` separately.
        }

        console.log("\n═══ Step 5: Build manifest ═══");
        await buildManifestStep(outputDir);

        console.log("\n═══ Step 6: Merge subtitles ═══");
        await mergeSubtitles(outputDir);

        console.log("\n═══ Step 7: Render ═══");
        await renderVideo(outputDir, { preview: opts.preview });

        console.log("\n✓ Pipeline complete.");
      } catch (err) {
        fatal("pipeline", err);
      }
    },
  );

// ------------------------------------------------------------
// review <output-dir>
// ------------------------------------------------------------
program
  .command("review <outputDir>")
  .description(
    "Run QA graders + test audience personas → quality-report.json with scores",
  )
  .action(async (outputDir: string) => {
    try {
      await runReview(outputDir);
    } catch (err) {
      fatal("review", err);
    }
  });

// ------------------------------------------------------------
// iterate <output-dir> [--target 7] [--max-rounds 3] [--skip-render]
// ------------------------------------------------------------
program
  .command("iterate <outputDir>")
  .description(
    "Loop review → auto-regenerate weak stages with critique → re-review until target met",
  )
  .option("-t, --target <score>", "Target quality score (1-10)", (v) => parseFloat(v), 7)
  .option("-r, --max-rounds <N>", "Max iteration rounds", (v) => parseInt(v, 10), 3)
  .option("--skip-render", "Skip re-render between rounds (faster iteration)")
  .action(
    async (
      outputDir: string,
      opts: { target: number; maxRounds: number; skipRender?: boolean },
    ) => {
      try {
        await iterate(outputDir, {
          targetScore: opts.target,
          maxRounds: opts.maxRounds,
          skipRender: opts.skipRender,
        });
      } catch (err) {
        fatal("iterate", err);
      }
    },
  );

// ------------------------------------------------------------
// youtube-login
// ------------------------------------------------------------
program
  .command("youtube-login")
  .description("Authenticate with YouTube via OAuth (one-time setup)")
  .action(async () => {
    try {
      await loginYouTube();
    } catch (err) {
      fatal("youtube-login", err);
    }
  });

program
  .command("youtube-logout")
  .description("Remove cached YouTube OAuth token")
  .action(async () => {
    try {
      await logoutYouTube();
    } catch (err) {
      fatal("youtube-logout", err);
    }
  });

// ------------------------------------------------------------
// publish-youtube <output-dir>
// ------------------------------------------------------------
program
  .command("publish-youtube <outputDir>")
  .description("Upload final.mp4 to YouTube (requires youtube-login first)")
  .option("--privacy <status>", "public, unlisted, or private", "unlisted")
  .option("--category <id>", "Category ID (default: 27 = Education)", "27")
  .option(
    "--publish-at <iso>",
    "Schedule the video to go public at this ISO timestamp (uploads private until then)",
  )
  .option(
    "--auto-schedule",
    "Compute next available 19:45 Asia/Taipei slot after the last scheduled video on your channel",
  )
  .action(
    async (
      outputDir: string,
      opts: {
        privacy?: string;
        category?: string;
        publishAt?: string;
        autoSchedule?: boolean;
      },
    ) => {
      try {
        const manifest: Manifest = JSON.parse(
          await readFile(join(outputDir, "manifest.json"), "utf-8"),
        );
        const videoPath = join(
          outputDir,
          "long",
          "youtube",
          manifest.language,
          "final.mp4",
        );

        // Build chapter labels from scene content titles when available
        const sceneNames = manifest.scenes.map(
          (s) => s.content?.title ?? `Scene ${s.scene_number}`,
        );

        const meta = await buildYouTubeMetadata(
          manifest,
          sceneNames,
          opts.privacy ?? "unlisted",
          opts.category ?? "27",
        );

        // Resolve publishAt (either explicit --publish-at or computed via --auto-schedule)
        let publishAt = opts.publishAt;
        if (!publishAt && opts.autoSchedule) {
          const { findNextScheduleSlot } = await import("./publisher/youtube.js");
          const { loadBrand, resolveBrandDir } = await import("./brand/loader.js");
          const brand = await loadBrand(resolveBrandDir()).catch(() => null);
          const slot = await findNextScheduleSlot(new Date(), brand);
          publishAt = slot.toISOString();
          const slotLocal = brand?.publish?.schedule?.daily_slot ?? "19:45";
          const slotTz = brand?.publish?.schedule?.timezone ?? "Asia/Taipei";
          console.log(`[publish] Auto-scheduled for: ${publishAt}  (${slotLocal} ${slotTz})`);
        }
        if (publishAt) {
          meta.publishAt = publishAt;
        }

        // Auto-find merged SRT for caption upload
        const { access } = await import("node:fs/promises");
        const srtPath = join(outputDir, "subs", manifest.language, "merged.srt");
        let captionPath: string | undefined;
        try {
          await access(srtPath);
          captionPath = srtPath;
          console.log(`[publish] Found subtitles: ${srtPath}`);
        } catch {
          console.log(`[publish] No merged.srt found — uploading video without captions`);
          console.log(`  (run \`auto-speech merge-subs ${outputDir}\` first to enable captions)`);
        }

        // Auto-find thumbnail.png. If missing AND brand.thumbnail.enabled,
        // auto-generate so every published video gets a custom thumbnail.
        const thumbnailPath = join(outputDir, "thumbnail.png");
        let thumbnail: string | undefined;
        try {
          await access(thumbnailPath);
          thumbnail = thumbnailPath;
          console.log(`[publish] Found thumbnail: ${thumbnailPath}`);
        } catch {
          const { loadBrand, resolveBrandDir } = await import("./brand/loader.js");
          const brand = await loadBrand(resolveBrandDir()).catch(() => null);
          if (brand?.thumbnail.enabled) {
            console.log(`[publish] No thumbnail.png — auto-generating (brand.thumbnail.enabled=true)...`);
            try {
              const { generateThumbnail } = await import("./designer/thumbnail.js");
              const script = JSON.parse(
                await (await import("node:fs/promises")).readFile(
                  join(outputDir, "script.json"), "utf-8",
                ),
              );
              await generateThumbnail({ outputDir, brand, manifest, script });
              await access(thumbnailPath);
              thumbnail = thumbnailPath;
              console.log(`[publish] Thumbnail generated: ${thumbnailPath}`);
            } catch (genErr) {
              console.warn(`[publish] Auto-generate thumbnail failed: ${(genErr as Error).message}`);
              console.warn(`[publish] Falling back to YouTube auto-frame thumbnail`);
            }
          } else {
            console.log(`[publish] No thumbnail.png — using YouTube's auto-frame thumbnail`);
            console.log(`  (enable brand.thumbnail.enabled=true to auto-generate)`);
          }
        }

        console.log(`[publish] Uploading: ${meta.title}`);
        const videoId = await uploadToYouTube(videoPath, meta, captionPath, thumbnail);
        const url = `https://youtu.be/${videoId}`;
        if (publishAt) {
          console.log(`\n✓ Uploaded (scheduled, will go public at ${publishAt}): ${url}\n`);
        } else {
          console.log(`\n✓ Uploaded: ${url}\n`);
        }
      } catch (err) {
        fatal("publish-youtube", err);
      }
    },
  );

// CLI 子指令完成後必須立刻退出。Node 預設等 event loop 排空才退，但下列資源
// 會留長尾 keep-alive 阻止退出（過去實際發生 — adog produce.ts 因子程序不退
// 等不到 child exit、整條 pipeline 卡死）：
//   - googleapis (gaxios HTTPS keep-alive)
//   - Remotion chrome-headless-shell 子孫程序
//   - undici Agent (voxcpm headersTimeout 30min)
//   - Edge TTS / Python 子程序 stdio pipe
// 直接 process.exit(0) 治標而且可靠；withRunLogger 的 logger.end() 已 await
// 過所以 log 檔不會掉。如需診斷哪個 handle 在拖延，設 DEBUG_EXIT_HANDLES=1。
program.parseAsync()
  .then(() => {
    if (process.env.DEBUG_EXIT_HANDLES === "1") {
      console.error("[cli] active resources at exit:", process.getActiveResourcesInfo());
      // _getActiveHandles is undocumented but useful for diagnosis
      const handles = (process as unknown as { _getActiveHandles?: () => unknown[] })._getActiveHandles?.();
      console.error("[cli] active handles count:", handles?.length ?? "n/a");
      if (handles) {
        for (const h of handles) {
          console.error("  -", (h as { constructor?: { name: string } }).constructor?.name ?? typeof h);
        }
      }
    }
    process.exit(0);
  })
  .catch((err) => fatal("cli", err));

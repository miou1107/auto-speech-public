/**
 * Thumbnail generator. Pollinations builds the character image, Remotion's
 * still renderer composites it with the punch headline + brand bar into a
 * 1920×1080 PNG. Output: `<outputDir>/thumbnail.png`.
 */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve as resolveAbs } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import type { BrandKit } from "../brand/schema.js";
import type { Manifest, Script } from "../types.js";
import { generatePollinations } from "./pollinations.js";
import { generateImage as generateGeminiImage } from "./gemini-imagen.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Map text patterns to dramatic-but-real-person facial expressions.
 * Style: theatrical YouTuber reaction shot — exaggerated emotion clearly read
 * from 5m away on a phone screen, BUT still a real photographed human (skin
 * texture preserved, not cartoon distortion).
 */
function deriveExpression(headline: string): string {
  if (/[？?]/.test(headline)) return "puzzled exaggerated expression — both eyebrows up, mouth open in 'huh?', wide curious eyes";
  if (/(真相|揭|曝|爆|竟然|原來)/.test(headline)) return "wide-eyed shocked surprise — jaw clearly dropped, eyebrows raised high, eyes huge with realization";
  if (/(失效|淘汰|沒用|不認|消失|刪除|救不了)/.test(headline)) return "dramatic worried look — eyes wide with concern, mouth in clear 'oh no' shape, eyebrows pulled together";
  if (/(對手|別人|九成|你也是)/.test(headline)) return "alarmed serious expression — wide alert eyes, mouth slightly open in warning, sharp focused gaze";
  if (/(怎麼|為什麼|為何)/.test(headline)) return "exasperated questioning expression — both eyebrows pushed up, palms-up shrug face, mouth slightly open";
  return "intense excited expression — wide eager eyes, big confident smile showing teeth, engaging dramatic gaze";
}

/**
 * Deterministic small integer hash (fnv-1a-ish) for headline+title so the same
 * episode always picks the same pose but different episodes vary.
 */
function smallHash(...parts: string[]): number {
  let h = 2166136261;
  for (const s of parts) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return h >>> 0;
}

/**
 * Map text patterns + episode hash to body language. Tone: professional
 * knowledge YouTuber, mostly natural conversational gestures. Not melodrama.
 * 3-4 candidates per category so cross-episode variety without ever feeling
 * cartoonish.
 */
function derivePose(headline: string, episodeHash: number): string {
  const pickFrom = (options: string[]): string => options[episodeHash % options.length];

  if (/[？?]/.test(headline)) {
    return pickFrom([
      "both hands raised palms-up in big 'WTF?' shrug, shoulders pulled up to ears",
      "one hand thrown to forehead in dramatic 'I can't believe it' gesture, other hand on hip",
      "both palms pressed to cheeks framing the face, eyes wide in puzzlement",
    ]);
  }
  if (/(真相|揭|曝|爆|竟然|原來)/.test(headline)) {
    return pickFrom([
      "both hands clutching the sides of the face, jaw dropped, classic shock pose",
      "one hand covering open mouth dramatically, other hand pointing at something off-frame",
      "leaning back with both palms thrown up in defensive 'whoa!' gesture",
    ]);
  }
  if (/(失效|淘汰|沒用|不認|消失|刪除|救不了)/.test(headline)) {
    return pickFrom([
      "both hands clasped on top of head in dramatic 'oh no' despair gesture",
      "one hand dragging down the face in exasperated worry, mouth pulled wide",
      "shoulders slumped dramatically, both hands thrown up in 'give up' gesture",
    ]);
  }
  if (/(對手|別人|九成|你也是)/.test(headline)) {
    return pickFrom([
      "one finger jabbed sharply toward viewer in accusatory pointing gesture",
      "arms crossed defensively with sharp side-eye glare, lips pursed",
      "one hand cupped around mouth as if whispering a warning, eyes alert",
    ]);
  }
  if (/(怎麼|為什麼|為何)/.test(headline)) {
    return pickFrom([
      "both arms thrown wide in big 'what gives?!' exasperated shrug",
      "one hand karate-chopping into the other palm in 'let me explain' gesture",
      "both hands gesturing rapidly mid-air as if breaking down a topic, animated",
    ]);
  }
  // Default: high-energy excited knowledge sharer
  return pickFrom([
    "one fist raised in triumphant 'YES!' celebration, big smile",
    "both hands spread wide in excited 'check this out' presenter gesture",
    "leaning aggressively toward camera, finger pointed at viewer, intense smile",
    "one hand pulling down dramatically as if revealing something, other on hip",
  ]);
}

/**
 * Build the full image-gen prompt for Pollinations / generic providers.
 * More cinematic-portrait language → less generic-looking output.
 */
export function buildCharacterPrompt(brand: BrandKit, headline: string): string {
  const expression = deriveExpression(headline);
  const styleHint =
    brand.thumbnail.style === "anime" ? "modern anime illustration, vibrant cel-shading, sharp lineart" :
    brand.thumbnail.style === "realistic" ? "photorealistic portrait photography, 85mm lens, shallow depth of field, sharp focus on face, cinematic key light from upper left, rim light on the other side" :
    "stylized digital illustration, semi-realistic, bold dramatic shading, strong rim light, cinematic color grading";
  return [
    "Eye-catching YouTube thumbnail portrait, vertical 9:16 framing, half-body close-up shot",
    brand.thumbnail.character_prompt,
    expression,
    styleHint,
    "direct eye contact with camera, intense gaze",
    "dark teal-to-black gradient background with subtle volumetric light, slight motion blur",
    "high contrast, slightly desaturated, trending on YouTube",
    "no text, no captions, no watermark, no logo, single person",
  ].join(", ");
}

export interface ThumbnailArgs {
  outputDir: string;
  brand: BrandKit;
  manifest: Manifest;
  script: Script;
  /** Override the punch headline (default: script.hook.headlines[0]). */
  headline?: string;
}

/**
 * End-to-end thumbnail generation. Idempotent: if `thumbnail.png` already
 * exists in outputDir, returns early unless `force` is true.
 */
export async function generateThumbnail(
  args: ThumbnailArgs,
  opts: { force?: boolean } = {},
): Promise<string> {
  const { outputDir, brand, manifest, script } = args;
  const thumbnailPath = join(outputDir, "thumbnail.png");

  // Resolve headline: explicit > hook.headlines[0] > manifest title
  const headline =
    args.headline ??
    script.hook?.headlines?.[0] ??
    manifest.title;
  if (!headline) {
    throw new Error("[thumbnail] no headline available (no script.hook.headlines, no manifest.title)");
  }
  // Subline = second headline (white smaller line below the yellow punch).
  const subline = script.hook?.headlines?.[1];
  // Callouts = remaining headlines [2..]. Capped by brand.thumbnail.callouts.max_count.
  const callouts = (script.hook?.headlines ?? []).slice(2, 2 + brand.thumbnail.callouts.max_count);

  // Step 1: Character render via brand-configured provider. Failure here is
  // non-fatal — thumbnail still renders (left text + dark gradient right),
  // just without the AI character. Lets publish-youtube proceed even when
  // image provider is failing.
  const characterPath = join(outputDir, "thumbnail-character.png");
  let characterAvailable = await fileExists(characterPath) && !opts.force;
  if (!characterAvailable) {
    const characterPrompt = buildCharacterPrompt(brand, headline);
    const provider = brand.thumbnail.provider;
    console.log(`[thumbnail] generating character via ${provider}: ${characterPrompt.slice(0, 100)}...`);
    await mkdir(outputDir, { recursive: true });
    // Provider chain: try configured provider first, fall back to Pollinations
    // if it fails (Gemini API key may not have image quota — paid tier only),
    // then text-only if even Pollinations fails. Ensures pipeline never blocks.
    const tryGemini = async () => {
      // Reference style: 老高與小茉 / 啟點商學院 / 三立講堂 高 CTR 中文知識
      // YouTuber 縮圖 — 乾淨 3D CG 角色 (Pixar 風), 友善表情, 設計感背景圖.
      // 避免: 漫畫感、過度誇張、霓虹太吵.
      const episodeHash = smallHash(script.title, headline);
      const pose = derivePose(headline, episodeHash);
      const expression = deriveExpression(headline);
      const styleHint =
        brand.thumbnail.style === "anime"
          ? "modern anime style, clean cel-shading, professional design quality"
          : brand.thumbnail.style === "realistic"
          // 真人寫實 — 不是 3D CG / 不是 Pixar / 不是插畫. 必須像實際拍的照片.
          ? "photorealistic photography, real human, professional 85mm portrait lens headshot, natural skin texture with subtle pores and skin variation, three-point soft studio lighting, sharp focus on eyes, shallow depth of field, looks like an actual professional photograph"
          : "clean digital illustration, professional design style, smooth shading, no thick outlines";
      const richPrompt = [
        "Horizontal 16:9 YouTube thumbnail composition, 1920x1080 cinematic landscape",
        // Character is the PRIMARY subject and MUST be clearly visible, sharp,
        // and well-lit. Right 35-40% of frame, half-body close-up.
        "PRIMARY SUBJECT (must be clearly visible and well-lit): half-body close-up of a single character occupying the right 35-40% of the frame",
        brand.thumbnail.character_prompt,
        `FACE EXPRESSION: ${expression}`,
        `POSE: ${pose}`,
        styleHint,
        "theatrical YouTuber reaction shot — emotion exaggerated and instantly readable from 5 meters away, like a thumbnail YouTuber would capture",
        "real human acting dramatically — NOT cartoon distortion, NOT CG character, but a real photographed person performing an over-the-top reaction",
        // Background: clean infographic on LEFT, but with enough graphical
        // interest that it doesn't read as empty/boring.
        "LEFT 60% of frame: clean modern infographic-style background — subtle hexagon mesh, soft data lines, gentle gradient orbs, faded holographic UI panels, scientific diagram hints — flat-design feeling, NOT raster AI noise",
        "color palette: deep navy / dark teal gradient base with soft cyan, light blue, gentle warm amber accents (clean, professional, NOT loud neon)",
        "upper-left third should be the DARKEST area (for yellow title text contrast on the overlay)",
        "lighting: soft 3-point studio on the character, gentle rim light, even fill, NO harsh contrast or melodramatic shadows",
        "overall aesthetic: trusted-expert knowledge YouTube channel, modern infographic poster, clean professional",
        // CRITICAL: Imagen can't render Traditional Chinese reliably (produces
        // garbled glyphs). Force absolutely zero text — Remotion will overlay
        // all Chinese labels on top.
        "ABSOLUTELY NO TEXT anywhere in the image — no Chinese characters, no English words, no labels, no captions, no watermarks, no signs, no UI text",
        "leave clean negative space on the left side of the canvas for text overlays to be added in post",
        "single person only",
      ].join(", ");
      await generateGeminiImage(
        richPrompt,
        characterPath,
        "text, words, letters, characters, captions, typography, watermark, logo, signature, multiple people, busy foreground, low quality, blurry face, centered subject, full body shot, neutral expression, stiff posture, hands at sides, " +
        // Reject stylized art styles when realistic is requested
        "3D render, CG character, Pixar style, Disney style, anime, cartoon, comic book, illustrated character, digital painting, stylized art, " +
        // Note: we WANT the human to be visibly performing big reactions
        // (jaw dropped, hands on face), so we don't blacklist those gestures.
        // Only blacklist the things that ruin photorealism:
        "thick black outlines, plastic skin, mannequin face, doll face, smooth fake skin, " +
        "loud neon clutter, oversaturated colors, harsh shadows, gritty noise",
      );
    };
    const tryPollinations = () => generatePollinations(
      {
        prompt: characterPrompt,
        width: 1024,
        height: 1080,
        model: "flux",
        nologo: true,
      },
      characterPath,
    );

    const attempts: Array<{ name: string; fn: () => Promise<unknown> }> =
      provider === "gemini"
        ? [{ name: "gemini", fn: tryGemini }, { name: "pollinations (fallback)", fn: tryPollinations }]
        : [{ name: "pollinations", fn: tryPollinations }];

    for (const attempt of attempts) {
      try {
        await attempt.fn();
        characterAvailable = true;
        if (attempt.name.includes("fallback")) {
          console.log(`[thumbnail] used ${attempt.name} (primary provider failed)`);
        }
        break;
      } catch (err) {
        console.warn(`[thumbnail] ${attempt.name} failed: ${(err as Error).message}`);
      }
    }
    if (!characterAvailable) {
      console.warn(`[thumbnail] all providers failed — rendering text-only thumbnail`);
    }
  } else {
    console.log(`[thumbnail] character image exists, reusing: ${characterPath}`);
  }

  // Step 2: Remotion still render. staticFile() requires paths INSIDE publicDir
  // (= repo root). When outputDir is outside the repo (e.g. ~/Documents/gen_video),
  // we create an ephemeral symlink in repo root → outputDir and translate paths.
  const repoRoot = process.cwd();
  const { symlink, unlink, stat } = await import("node:fs/promises");
  const linkName = `.thumbnail-output-${Date.now()}`;
  const linkPath = join(repoRoot, linkName);
  let needSymlink = false;
  try {
    const resolved = resolveAbs(outputDir);
    needSymlink = !resolved.startsWith(repoRoot);
    if (needSymlink) {
      await symlink(resolved, linkPath);
    }
  } catch { /* if symlink fails we'll fall back to direct path */ }

  const characterRelToRepo = characterAvailable
    ? (needSymlink ? join(linkName, "thumbnail-character.png")
       : isAbsolute(characterPath) ? relative(repoRoot, characterPath) : characterPath)
    : undefined;

  console.log(`[thumbnail] bundling Remotion + rendering still...`);
  let bundled: string | undefined;
  try {
    bundled = await bundle({
      entryPoint: join(__dirname, "..", "editor", "Root.tsx"),
      publicDir: ".",
    });

    const inputProps = {
      headline,
      subline,
      callouts,
      calloutStyle: brand.thumbnail.callouts.style,
      brandLine: brand.name,
      characterPath: characterRelToRepo,
      brand,
    };

    const composition = await selectComposition({
      serveUrl: bundled,
      id: "ThumbnailPreview",
      inputProps,
    });

    await renderStill({
      composition,
      serveUrl: bundled,
      output: thumbnailPath,
      inputProps,
    });
  } finally {
    if (needSymlink) {
      try { await stat(linkPath); await unlink(linkPath); } catch { /* nothing to clean */ }
    }
    if (bundled) {
      try {
        const { rm } = await import("node:fs/promises");
        const bundledPath = bundled.startsWith("file://") ? bundled.slice(7) : bundled;
        if (bundledPath.includes("remotion-webpack-bundle")) {
          await rm(bundledPath, { recursive: true, force: true });
        }
      } catch { /* best-effort */ }
    }
  }

  console.log(`[thumbnail] done → ${thumbnailPath}`);
  return thumbnailPath;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await readFile(p);
    return true;
  } catch {
    return false;
  }
}


/**
 * High-level pipeline functions used by CLI.
 * Each step is idempotent and can be run independently on an output dir.
 */
import { readFile, writeFile, mkdir, access, statfs } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createWriteStream } from "node:fs";
import { get as httpsGet } from "node:https";
import { google } from "googleapis";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { callClaudeJson } from "./director/claude-cli.js";
import { loadConfig } from "./config.js";
import { loadBrand, resolveBrandDir, resolveBrandName } from "./brand/loader.js";
import { detectRegions } from "./ocr/tesseract.js";
import { matchSegmentsToRegions } from "./ocr/match.js";
import { runVoice } from "./voice/index.js";
import { generatePollinations } from "./designer/pollinations.js";
import { getAudioDuration } from "./voice/edge-tts.js";
import { extractPptx } from "./director/ppt-extractor.js";
import { enrichWithFocusRegions } from "./designer/enrich-focus.js";
import { readPngDimensions } from "./manifest.js";
import type {
  Script,
  Storyboard,
  Manifest,
  SceneAssets,
  SceneContent,
  Scene,
  KaraokeSegment,
} from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ============================================================
// Utility
// ============================================================

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Strip spaces + punctuation from a title for filesystem safety.
 * Keeps: letters, digits, CJK characters.
 * "2026 AI × 數據 × 自動化行銷規劃" → "2026AI數據自動化行銷規劃"
 */
function safeSlug(s: string, max = 50): string {
  return s.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, "").slice(0, max);
}

/**
 * Parse a 1-based page range spec into sorted unique page numbers.
 * Examples:
 *   "34-35"      → [34, 35]
 *   "34,35"      → [34, 35]
 *   "1-5,34-35"  → [1,2,3,4,5,34,35]
 *   "3,7,15-17"  → [3,7,15,16,17]
 */
export function parsePageRange(spec: string): number[] {
  const pages = new Set<number>();
  for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`Invalid page range: "${part}"`);
    const start = parseInt(m[1], 10);
    const end = m[2] ? parseInt(m[2], 10) : start;
    if (end < start) throw new Error(`Invalid range (end < start): "${part}"`);
    for (let p = start; p <= end; p++) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}

/**
 * Auto-increment naming: find highest existing `<title>_v<major>.<minor>_(<pages>p)`
 * folder for this title+pages combo, bump minor. First run → v1.0.
 * If `majorBump` is true, increment major and reset minor.
 */
async function resolveVersionedDir(
  title: string,
  pages: number,
  majorBump = false,
  baseDir = "output",
): Promise<string> {
  const { readdir } = await import("node:fs/promises");
  const slug = safeSlug(title);
  const suffix = `_(${pages}p)`;

  let highestMajor = 0;
  let highestMinor = -1;
  try {
    const existing = await readdir(baseDir);
    const pattern = new RegExp(`^${slug.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}_v(\\d+)\\.(\\d+)_\\(${pages}p\\)$`);
    for (const name of existing) {
      const m = name.match(pattern);
      if (m) {
        const maj = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        if (maj > highestMajor || (maj === highestMajor && min > highestMinor)) {
          highestMajor = maj;
          highestMinor = min;
        }
      }
    }
  } catch { /* baseDir may not exist yet */ }

  let major: number, minor: number;
  if (highestMinor < 0) {
    // First run for this title+pages
    major = 1;
    minor = 0;
  } else if (majorBump) {
    major = highestMajor + 1;
    minor = 0;
  } else {
    major = highestMajor;
    minor = highestMinor + 1;
  }
  return join(baseDir, `${slug}_v${major}.${minor}${suffix}`);
}

// ============================================================
// Step 1: Ingest Google Slides
// ============================================================

function extractPresentationId(url: string): string {
  const match = url.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) throw new Error(`Invalid Google Slides URL: ${url}`);
  return match[1];
}

function extractText(pageElements: any[] | undefined): string {
  if (!pageElements) return "";
  return pageElements
    .flatMap((el) => el.shape?.text?.textElements ?? [])
    .map((te: any) => te.textRun?.content ?? "")
    .join("")
    .trim();
}

async function downloadImage(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = createWriteStream(destPath);
    httpsGet(url, (response) => {
      response.pipe(file);
      file.on("finish", () => {
        file.close();
        resolve();
      });
    }).on("error", reject);
  });
}

const SLIDES_SCRIPT_PROMPT = `You are a video script writer and director. Given slide titles, body text, and (optionally) speaker notes, plan the optimal scene structure and write broadcast-quality narration in Traditional Chinese.

CRITICAL: You MUST return ONLY valid JSON. No prose, no commentary, no markdown fences.
Never refuse or apologize — always produce the best script you can.

## Scene Planning (you own the structure — do NOT blindly mirror slide count)

The slides are REFERENCE MATERIAL, not a scene template. Read ALL slides first, then plan:

### When to SPLIT (one slide → multiple scenes)
- A slide covers 3+ distinct concepts → split, one concept per scene
- A slide has both "what it is" and "how it works" → separate scenes
- Content would exceed ~25 seconds of narration if crammed into one scene

### When to MERGE (multiple slides → one scene)
- Two slides cover the same topic from different angles → combine
- A slide is too thin to stand alone (< 8 seconds of narration)
- Sequential slides form one continuous argument

### When to REORDER
- Slides are not in the best storytelling order
- Conclusion/summary appears mid-deck → move to end
- Background context appears late → move earlier
- Hook is buried → promote to opening

### When to ADD scenes not in the slides
- No clear opening hook → add a title scene with a compelling question
- Jumps into details without overview → add an architecture/overview scene
- No conclusion → add a summary or CTA scene
- Jarring transition between topics → add a bridge scene

### Scene count guidelines
- 1-3 slides: 3-5 scenes
- 4-8 slides: 5-8 scenes
- 9-15 slides: 7-12 scenes
- Max: 15 scenes

## Rules
- First scene: scene_type "title" with a hook (question / surprising fact / bold claim)
- Last scene: scene_type "summary" or "cta"
- Each scene = ONE clear idea. If explaining two things, make two scenes.
- Narration: 3-8 sentences (~10-30 seconds of speech)
- Polish speaker notes into natural spoken Chinese; if only slide text exists, expand it
- Keep English technical terms (Docker, AI, SEO, KOL, etc.) as-is
- In each scene's "notes" field, write which source slide(s) it draws from and why
  (e.g. "Merged slides 3-4: both cover KPI metrics")

## FACTS (absolutely critical)
- 🚫 DO NOT invent numbers, percentages, KPIs, dates, or brand names not in the source slides
- 🚫 DO NOT fabricate case studies, customer quotes, or success stories
- ✅ OK to rearrange, reframe, add hooks/transitions using ONLY facts from the source
- If a scene would benefit from concrete data but the source has none, write "[待補：具體數字]"

Output JSON only (no other text):
{
  "title": "<presentation title>",
  "description": "<one sentence description>",
  "tags": ["tag1", "tag2"],
  "language": "zh-TW",
  "scenes": [
    {
      "scene_number": 1,
      "scene_type": "title" | "content" | "summary" | "cta",
      "narration": "<polished narration>",
      "visual_description": "<brief English visual description for image gen>",
      "duration_hint": <seconds>,
      "notes": "<source slide refs + structural reasoning>"
    }
  ]
}`;

export async function ingestSlides(opts: {
  url: string;
  maxPages?: number;
  outputBase?: string;
  majorBump?: boolean;
}): Promise<string> {
  const presentationId = extractPresentationId(opts.url);
  const maxPages = opts.maxPages ?? 999;
  const outputBase = opts.outputBase ?? "output";

  console.log(`[slides] Fetching ${presentationId}...`);
  const auth = new google.auth.GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/presentations.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  });
  const slidesApi = google.slides({ version: "v1", auth });
  const presentation = await slidesApi.presentations.get({ presentationId });

  const allSlides = presentation.data.slides ?? [];
  const selected = allSlides.slice(0, maxPages);
  const title = presentation.data.title ?? "Untitled";
  console.log(`[slides] ${title} — using ${selected.length} of ${allSlides.length} slides`);

  const outputDir = await resolveVersionedDir(title, selected.length, opts.majorBump, outputBase);
  console.log(`[slides] Output: ${outputDir}`);
  const scenesDir = join(outputDir, "scenes");
  await mkdir(scenesDir, { recursive: true });

  const slideData: Array<{ number: number; text: string; notes: string }> = [];
  for (let i = 0; i < selected.length; i++) {
    const slide = selected[i];
    const num = i + 1;
    console.log(`[slides] ${num}/${selected.length}...`);

    const imagePath = join(scenesDir, `scene-${num}.png`);
    const thumb = await slidesApi.presentations.pages.getThumbnail({
      presentationId,
      pageObjectId: slide.objectId!,
      "thumbnailProperties.thumbnailSize": "LARGE",
    });
    if (thumb.data.contentUrl) {
      await downloadImage(thumb.data.contentUrl, imagePath);
    }

    const slideText = extractText(slide.pageElements);
    const notes = extractText(slide.slideProperties?.notesPage?.pageElements);
    slideData.push({ number: num, text: slideText, notes });
  }

  // Generate script
  console.log("[script] Planning scene structure + narration via Claude CLI...");
  const userMessage = [
    `Presentation title: ${title}`,
    `Total source slides: ${selected.length} (for reference — your scene count can differ)`,
    "",
    "--- SOURCE SLIDES ---",
    "Read ALL slides below, then plan the optimal scene structure.",
    "You may split dense slides, merge thin ones, reorder for storytelling, or add scenes.",
    "",
    ...slideData.map(
      (s) =>
        `--- Slide ${s.number} ---\nText:\n${s.text}\n\nSpeaker notes:\n${s.notes || "(empty)"}\n`,
    ),
  ].join("\n");

  const script = await callClaudeJson<Script>({
    systemPrompt: SLIDES_SCRIPT_PROMPT,
    userMessage,
    maxTokens: 8192,
  });

  await writeFile(join(outputDir, "script.json"), JSON.stringify(script, null, 2));
  await writeFile(join(outputDir, "storyboard.json"), JSON.stringify({ frames: [] }, null, 2));
  await writeFile(join(outputDir, ".image-source"), "slide");
  console.log(`[script] Saved. Scenes: ${script.scenes.length}`);

  return outputDir;
}

// ============================================================
// Step 1a2: Append slides to an existing output folder (extends with new scenes)
// ============================================================

const APPEND_SCENES_PROMPT = `You are EXTENDING an existing video script by appending NEW scenes.

## CRITICAL RULES
- 🚫 DO NOT modify, rephrase, or reorder the existing scenes. You ONLY write the new scenes.
- ✅ The output should be ONLY the new scenes, not the full script.
- New scenes continue seamlessly from where the existing script ends.

## TONE (match existing)
- 正式講者 + 有感情 + 一點幽默 (formal speaker + warm + slight humor)
- 用台灣口語，禁止中國大陸書面 buzzword（賦能/深化/淬煉/深耕 等）
- Keep technical terms English: SEO, KOL, AI, KPI, API

## NARRATION DEPTH (user instruction for these specific pages)
這些新增的頁面是深度細節頁 —— 使用者指示「內容細節多，要多花時間講解，講得細一點」。

- 每個新 scene 的 duration_hint 設在 **30-45 秒**（一般 scene 是 15-25 秒）
- narration 字數約 **250-350 字 / scene**
- 展開架構、模組組成、各模組負責什麼、彼此怎麼協作
- 節奏可以放慢：多用 [slow], [pause], [pause:long]
- **如果一張投影片概念很多，可以拆成 2 個 scene** 慢慢講
  - 例：P35「AI 行銷管理平台系統全貌」可能有 AI SEO + AI KOL + 中控台 + 儀表板 多個模組
  - 可以輸出 1 個 scene（概括）或 2 個 scene（拆解細講）

## BRIDGING
- 前一個 existing scene 可能是 summary 收尾（有結語感），新的第一個 scene 要**明確銜接**，例：
  - 「接下來，讓我們深入看這套系統的兩個核心平台...」
  - 「講完了策略，來看實作的細節...」
  - 「把這套系統拆開來看，關鍵的基石是...」
- 新的最後一個 scene 要重新收尾（因為舊 summary 變中段了）

## KOL TERMINOLOGY (if applicable)
- "AI KOL" = 用 AI 自動化經營多個 KOL 帳號
- 絕對不是「KOL 協作」「與網紅合作」「跟意見領袖合作」

## FACTS (absolutely critical)
- 🚫 DO NOT invent numbers, percentages, KPIs, dates, or brand names not in the new slides.
- 🚫 DO NOT fabricate case studies, customer quotes, or success stories.
- ✅ OK to rearrange, reframe, add emotional framing using ONLY facts from the new slides.
- If info is missing, write "[待補：具體XX]" placeholder, don't guess.

## Voice direction markers (insert inline)
[pause] [pause:long] [slow]...[/slow] [fast]...[/fast]
[soft]...[/soft] [warm]...[/warm] [bright]...[/bright] [emphasis]...[/emphasis]
Use 5-9 markers per scene (more than typical because we want expressive delivery for detail-heavy content).

## Output format (ONLY new scenes, no existing ones)
{
  "new_scenes": [
    {
      "scene_number": <starts from N+1, where N = last existing scene_number>,
      "scene_type": "content" | "summary" | "cta",
      "narration": "旁白文字含 inline markers",
      "visual_description": "What appears on screen (English)",
      "duration_hint": <30-45 for detail-heavy scenes>,
      "notes": "Which source slide this draws from + any structural reasoning"
    },
    ...
  ]
}

Output raw JSON only. No markdown fences, no commentary.`;

/**
 * Append scenes from a Google Slides source (specific page range) to an existing output folder.
 * Preserves all existing scenes, their narration, images, audio, and subtitles untouched.
 *
 * Flow:
 *  1. Load existing script.json; determine next scene number
 *  2. Fetch specified pages from the Google Slides URL
 *  3. Download page thumbnails as scenes/scene-<N>.png
 *  4. Call Claude to generate new scenes' narration (with existing context as reference)
 *  5. Append to script.json; write storyboard is unchanged
 */
export async function appendSlides(opts: {
  existingDir: string;
  slidesUrl: string;
  pageRange: string;
}): Promise<void> {
  const { existingDir, slidesUrl, pageRange } = opts;

  // 1. Load existing script
  const scriptPath = join(existingDir, "script.json");
  const script: Script = JSON.parse(await readFile(scriptPath, "utf-8"));
  const existingCount = script.scenes.length;
  const lastSceneNum = script.scenes[existingCount - 1]?.scene_number ?? 0;
  console.log(`[append-slides] Existing: ${existingCount} scenes (last: ${lastSceneNum})`);

  // 2. Fetch specified Google Slides pages
  const presentationId = extractPresentationId(slidesUrl);
  const auth = new google.auth.GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/presentations.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  });
  const slidesApi = google.slides({ version: "v1", auth });
  const presentation = await slidesApi.presentations.get({ presentationId });
  const allSlides = presentation.data.slides ?? [];
  const title = presentation.data.title ?? "Untitled";

  const pages = parsePageRange(pageRange);
  const selected = pages
    .map((p) => ({ page: p, slide: allSlides[p - 1] })) // 1-based → 0-based
    .filter((x) => x.slide !== undefined);
  if (selected.length === 0) {
    throw new Error(`No valid slides found for pages "${pageRange}" (deck has ${allSlides.length} slides)`);
  }
  console.log(`[append-slides] From "${title}": pulling pages ${selected.map((x) => x.page).join(", ")}`);

  // 3. Download thumbnails as scene-<N>.png
  const scenesDir = join(existingDir, "scenes");
  await mkdir(scenesDir, { recursive: true });
  const newSlideData: Array<{ sceneNumber: number; sourcePage: number; text: string; notes: string }> = [];
  for (let i = 0; i < selected.length; i++) {
    const newSceneNum = lastSceneNum + i + 1;
    const { page, slide } = selected[i];
    console.log(`[append-slides]   source p${page} → scene-${newSceneNum}.png`);

    const imagePath = join(scenesDir, `scene-${newSceneNum}.png`);
    const thumb = await slidesApi.presentations.pages.getThumbnail({
      presentationId,
      pageObjectId: slide!.objectId!,
      "thumbnailProperties.thumbnailSize": "LARGE",
    });
    if (thumb.data.contentUrl) {
      await downloadImage(thumb.data.contentUrl, imagePath);
    }

    const slideText = extractText(slide!.pageElements);
    const notes = extractText(slide!.slideProperties?.notesPage?.pageElements);
    newSlideData.push({ sceneNumber: newSceneNum, sourcePage: page, text: slideText, notes });
  }

  // 4. Generate narration for new scenes via Claude (with existing context)
  console.log(`[append-slides] Generating narration for ${newSlideData.length} new scene(s)...`);
  const existingContext = script.scenes.map((s) => ({
    scene_number: s.scene_number,
    scene_type: s.scene_type,
    narration_snippet: s.narration.slice(0, 160),
  }));

  const userMessage = [
    `You are appending scenes to an existing video about "${script.title}".`,
    `Existing scenes (${existingCount}) — DO NOT MODIFY THESE, only for context:`,
    JSON.stringify(existingContext, null, 2),
    "",
    `=== NEW SLIDES TO APPEND (from a different deck: "${title}") ===`,
    `The new scenes should bridge from scene ${lastSceneNum} (which may be a summary/closing).`,
    `Start with scene_number = ${lastSceneNum + 1}.`,
    "",
    ...newSlideData.map(
      (s) =>
        `--- Source page ${s.sourcePage} → scene-${s.sceneNumber} ---\nText:\n${s.text || "(empty)"}\n\nSpeaker notes:\n${s.notes || "(empty)"}\n`,
    ),
    "",
    `Remember: these pages are DETAIL-HEAVY. Take TIME to explain (duration_hint 30-45s, narration 250-350 words/scene).`,
    `You may split one dense source page into 2 scenes if needed.`,
  ].join("\n");

  const result = await callClaudeJson<{ new_scenes: Scene[] }>({
    systemPrompt: APPEND_SCENES_PROMPT,
    userMessage,
    maxTokens: 6000,
  });

  if (!result.new_scenes || result.new_scenes.length === 0) {
    throw new Error("Claude returned no new scenes");
  }

  // 5. Append to script.json
  //    Safety: renumber defensively in case Claude picked wrong scene_numbers
  const appendedScenes = result.new_scenes.map((s, i) => ({
    ...s,
    scene_number: lastSceneNum + i + 1,
    notes: s.notes || `From source page (appended via appendSlides)`,
  }));

  // 5b. If Claude split source pages into multiple scenes, duplicate the source images
  //     to match the scene count. Parse "slide N" / "source ... N" from notes to map.
  const { copyFile } = await import("node:fs/promises");
  const downloadedSourcePages = new Map<number, string>(); // page -> scene-N.png path
  for (const sd of newSlideData) {
    downloadedSourcePages.set(sd.sourcePage, join(scenesDir, `scene-${sd.sceneNumber}.png`));
  }

  for (const scene of appendedScenes) {
    const targetPath = join(scenesDir, `scene-${scene.scene_number}.png`);
    // Parse source page from notes, e.g. "Source: slide 34" or "source page 34"
    const m = scene.notes?.match(/(?:slide|source page|source: slide|p\.?)\s*(\d+)/i);
    const sourcePage = m ? parseInt(m[1], 10) : undefined;
    const sourceImagePath = sourcePage ? downloadedSourcePages.get(sourcePage) : undefined;

    // Check if target already exists (e.g. scene 6, 7 already downloaded)
    const { stat } = await import("node:fs/promises");
    const exists = await stat(targetPath).then(() => true).catch(() => false);
    if (exists) continue;

    // Otherwise, copy from detected source (or fallback to last downloaded image)
    const src = sourceImagePath ?? [...downloadedSourcePages.values()].pop();
    if (src) {
      await copyFile(src, targetPath);
      console.log(`[append-slides]   scene-${scene.scene_number}.png ← ${src.split("/").pop()} (duplicated from source p${sourcePage ?? "last"})`);
    }
  }

  script.scenes.push(...appendedScenes);
  await writeFile(scriptPath, JSON.stringify(script, null, 2));
  console.log(`[append-slides] Appended ${appendedScenes.length} scene(s). Total now: ${script.scenes.length}`);

  // Preview the bridge sentence for sanity
  const bridgePreview = appendedScenes[0].narration.slice(0, 80);
  console.log(`[append-slides] Bridge opening: ${bridgePreview}...`);
}

// ============================================================
// Step 1b: Ingest .pptx (PowerPoint) file
// ============================================================

export async function ingestPpt(opts: {
  pptxPath: string;
  maxPages?: number;
  outputBase?: string;
  majorBump?: boolean;
}): Promise<string> {
  const outputBase = opts.outputBase ?? "output";
  const outputDir = join(outputBase, `_ppt_tmp_${Date.now()}`);
  // We can't know the title before extraction, so use temp dir then rename
  await mkdir(outputDir, { recursive: true });

  const result = await extractPptx(opts.pptxPath, outputDir, opts.maxPages);
  console.log(`[ppt] Extracted: ${result.title} — ${result.slideCount} slides`);

  // Auto-versioned target dir: <title>_v<major>.<minor>_(<pages>p)
  const finalDir = await resolveVersionedDir(
    result.title,
    result.slideCount,
    opts.majorBump,
    outputBase,
  );
  console.log(`[ppt] Output: ${finalDir}`);
  const { rename } = await import("node:fs/promises");
  await rename(outputDir, finalDir);
  const useDir = finalDir;

  // Build slideData with both visible text and speaker notes
  const slideData: Array<{ number: number; text: string; notes: string }> = [];
  for (let i = 0; i < result.slideCount; i++) {
    slideData.push({
      number: i + 1,
      text: result.slideTexts[i] ?? "",
      notes: result.notes[i] ?? "",
    });
  }

  // Generate script via Claude CLI
  console.log("[script] Planning scene structure + narration via Claude CLI...");
  const userMessage = [
    `Presentation title: ${result.title}`,
    `Total source slides: ${result.slideCount} (for reference — your scene count can differ)`,
    "",
    "--- SOURCE SLIDES ---",
    "Read ALL slides below, then plan the optimal scene structure.",
    "You may split dense slides, merge thin ones, reorder for storytelling, or add scenes.",
    "",
    ...slideData.map(
      (s) =>
        `--- Slide ${s.number} ---\nVisible text:\n${s.text || "(empty)"}\n\nSpeaker notes:\n${s.notes || "(empty)"}\n`,
    ),
  ].join("\n");

  const script = await callClaudeJson<Script>({
    systemPrompt: SLIDES_SCRIPT_PROMPT,
    userMessage,
    maxTokens: 8192,
  });

  await writeFile(join(useDir, "script.json"), JSON.stringify(script, null, 2));
  await writeFile(join(useDir, "storyboard.json"), JSON.stringify({ frames: [] }, null, 2));
  await writeFile(join(useDir, ".image-source"), "slide");
  console.log(`[script] Saved. Scenes: ${script.scenes.length}`);

  return useDir;
}

// ============================================================
// Step 2: Voice synthesis (TTS)
// ============================================================

export async function runVoiceStep(
  outputDir: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  const config = await loadConfig("config.yaml").catch(() => loadConfig());
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );
  const brand = await loadBrand(resolveBrandDir()).catch(() => null);
  const language = script.language;

  // Precedence: brand.voice.name > config language voice > config default
  const voice =
    brand?.voice?.name ??
    config.languages.find((l) => l.code === language)?.voice ??
    config.voice.default_voice;
  const rates = brand?.voice?.rates;
  const provider = brand?.voice?.provider ?? "edge-tts";
  const voxcpmOptions = provider === "voxcpm" ? brand?.voice?.voxcpm : undefined;

  console.log(
    `[voice] ${script.scenes.length} scenes, provider: ${provider}, voice: ${voice} (brand: ${resolveBrandName()})${opts.force ? " [force]" : " [skip-existing]"}`,
  );
  await runVoice(script, voice, language, outputDir, undefined, rates, opts.force ?? false, provider, voxcpmOptions);
  console.log("[voice] Done.");
}

// ============================================================
// Step 3: Extract content cards via Claude CLI
// ============================================================

const CONTENT_PROMPT = `You convert scene narration into infographic card content for a video.

Analyze the narration and decide which visual structure best fits:

- "list" (default): plain bullet points
- "timeline": chronological stages (uses words like 第一/第二, Phase 1/2, 上半年/下半年, 步驟)
- "comparison": two things compared side-by-side (A vs B, 以前 vs 現在, Chatbot vs Agent)
- "stats": when there are concrete numbers/percentages that deserve emphasis (提升300%, 節省80%時間)
- "flow": an A→B→C pipeline/process (資料洞察→AI分析→產出)

Output schema (JSON only, no prose, no emoji):

{
  "title": "<5-15 Chinese chars / 2-6 English words>",
  "visual": {
    "type": "list" | "timeline" | "comparison" | "stats" | "flow",
    // include the matching field based on type:
    "bullets": ["...", "..."],                  // if type=list, 2-4 items (4-20 chars each)
    "timeline": [{ "label": "...", "description": "..." }],  // if type=timeline, 3-5 nodes
    "comparison": {
      "left":  { "heading": "...", "points": ["...", "..."] },
      "right": { "heading": "...", "points": ["...", "..."] }
    },                                          // if type=comparison
    "stats": [{ "value": "300", "label": "...", "suffix": "%" }],  // if type=stats, 1-3 items
    "flow": [{ "label": "...", "description": "..." }]              // if type=flow, 3-5 nodes
  }
}

Rules:
- Use SAME language as narration (don't translate)
- Titles and labels: no trailing punctuation, no emoji
- Keep text minimal — this is visual, not prose
- If unsure, fall back to "list"`;

export async function extractContent(
  outputDir: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );

  // Load existing content.json so we can preserve previously-generated entries
  let contents: Record<number, SceneContent> = {};
  if (!opts.force) {
    try {
      contents = JSON.parse(await readFile(join(outputDir, "content.json"), "utf-8"));
    } catch { /* content.json might not exist */ }
  }

  const mode = opts.force ? "[force]" : "[skip-existing]";
  console.log(`[content] ${script.scenes.length} scenes ${mode}`);

  for (const scene of script.scenes) {
    if (!opts.force && contents[scene.scene_number]) {
      console.log(`  scene ${scene.scene_number}: skip (content exists)`);
      continue;
    }
    console.log(`  scene ${scene.scene_number}: generating...`);
    interface ContentResult {
      title: string;
      visual?: SceneContent["visual"];
      bullets?: string[]; // legacy fallback
    }
    const result = await callClaudeJson<ContentResult>({
      systemPrompt: CONTENT_PROMPT,
      userMessage: `Scene ${scene.scene_number} (${scene.scene_type}):\n\n${scene.narration}`,
      maxTokens: 1024,
    });

    // If Claude nested bullets inside visual, also lift to top-level for backward compat
    const visual = result.visual;
    const legacyBullets =
      result.bullets ??
      (visual?.type === "list" ? visual.bullets : undefined);

    contents[scene.scene_number] = {
      scene_type: scene.scene_type,
      title: result.title,
      bullets: legacyBullets && legacyBullets.length > 0 ? legacyBullets : undefined,
      visual,
    };
  }

  await writeFile(join(outputDir, "content.json"), JSON.stringify(contents, null, 2));
  console.log("[content] Done.");
}

// ============================================================
// Step 4: Add keyword highlights to subtitles
// ============================================================

const HIGHLIGHT_PROMPT = `Extract 2-4 important keywords from a sentence for visual highlighting.

Rules:
- Pick key technical concepts, proper nouns, action verbs, or memorable terms
- Skip filler words (的, 了, 就是, etc.)
- Keywords must appear EXACTLY in the sentence
- Return 1-2 for short sentences, 2-4 for longer

Output JSON: { "keywords": ["word1", "word2"] }`;

export async function addHighlights(
  outputDir: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  const { readdir } = await import("node:fs/promises");
  const subsRoot = join(outputDir, "subs");
  // Filter hidden files (e.g. .DS_Store on macOS)
  const langs = (await readdir(subsRoot)).filter((l) => !l.startsWith("."));

  const mode = opts.force ? "[force]" : "[skip-existing]";

  for (const lang of langs) {
    const langDir = join(subsRoot, lang);
    const files = (await readdir(langDir)).filter((f) => f.endsWith(".json") && !f.startsWith(".")).sort();
    console.log(`[highlights] ${lang}: ${files.length} files ${mode}`);

    for (const file of files) {
      const path = join(langDir, file);
      const segments: (KaraokeSegment & { highlights?: string[] })[] = JSON.parse(
        await readFile(path, "utf-8"),
      );

      // Skip if ALL segments already have highlights (not undefined)
      if (!opts.force && segments.every((s) => s.highlights !== undefined)) {
        console.log(`  ${file}: skip (already highlighted)`);
        continue;
      }

      for (const seg of segments) {
        if (!opts.force && seg.highlights !== undefined) continue;
        try {
          const result = await callClaudeJson<{ keywords: string[] }>({
            systemPrompt: HIGHLIGHT_PROMPT,
            userMessage: `Sentence: ${seg.text}`,
            maxTokens: 256,
          });
          seg.highlights = (result.keywords || []).filter((k) => seg.text.includes(k));
        } catch {
          seg.highlights = [];
        }
      }
      await writeFile(path, JSON.stringify(segments, null, 2));
    }
  }
  console.log("[highlights] Done.");
}

// ============================================================
// Step 4b: Detect diagram regions via OCR + match to karaoke segments
// ============================================================

/**
 * For each scene in the specified range:
 *   1. OCR the scene image (via tesseract chi_tra+eng)
 *   2. Save regions to scenes/scene-<N>.regions.json
 *   3. Match each karaoke segment in subs/zh-TW/scene-<N>.json to a region
 *   4. Tag scene in script.json with layout="slide-full" (so Remotion knows to skip overlay)
 */
export async function detectSceneRegions(
  outputDir: string,
  opts: { sceneRange: string; minScore?: number; force?: boolean },
): Promise<void> {
  const { parsePageRange } = await import("./pipeline.js").catch(() => ({ parsePageRange: null as any }));
  // parsePageRange is in this same file, just use the local one
  const sceneNums = parsePageRange
    ? parsePageRange(opts.sceneRange)
    : opts.sceneRange.split(",").flatMap((s) => {
        const m = s.trim().match(/^(\d+)(?:-(\d+))?$/);
        if (!m) return [];
        const a = parseInt(m[1], 10);
        const b = m[2] ? parseInt(m[2], 10) : a;
        return Array.from({ length: b - a + 1 }, (_, i) => a + i);
      });

  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );
  const lang = script.language;
  const scenesDir = join(outputDir, "scenes");
  const subsDir = join(outputDir, "subs", lang);

  console.log(`[detect-regions] scenes ${sceneNums.join(", ")}`);

  for (const n of sceneNums) {
    const imagePath = join(scenesDir, `scene-${n}.png`);
    const regionsPath = join(scenesDir, `scene-${n}.regions.json`);
    const subsPath = join(subsDir, `scene-${n}.json`);

    // Skip OCR if already done
    let regionsDoc;
    try {
      const existing = await readFile(regionsPath, "utf-8");
      if (!opts.force) {
        regionsDoc = JSON.parse(existing);
        console.log(`  scene ${n}: using cached regions (${regionsDoc.regions.length} labels)`);
      }
    } catch { /* not cached */ }

    if (!regionsDoc) {
      console.log(`  scene ${n}: OCR...`);
      regionsDoc = await detectRegions(imagePath, n);
      await writeFile(regionsPath, JSON.stringify(regionsDoc, null, 2));
      console.log(`    → ${regionsDoc.regions.length} labels detected`);
    }

    // Tag the scene in script.json with layout="slide-full"
    const scene = script.scenes.find((s) => s.scene_number === n);
    if (scene && !(scene as any).layout) {
      (scene as any).layout = "slide-full";
    }

    // Match karaoke segments to regions
    try {
      const segments: KaraokeSegment[] = JSON.parse(await readFile(subsPath, "utf-8"));
      matchSegmentsToRegions(segments, regionsDoc.regions, { minScore: opts.minScore });
      const matched = segments.filter((s) => s.active_region_id).length;
      await writeFile(subsPath, JSON.stringify(segments, null, 2));
      console.log(`    → ${matched}/${segments.length} segments matched to regions`);
    } catch (err) {
      console.warn(`  scene ${n}: failed to match segments — ${(err as Error).message}`);
    }
  }

  await writeFile(join(outputDir, "script.json"), JSON.stringify(script, null, 2));
  console.log("[detect-regions] Done. script.json updated with layout: slide-full for these scenes.");
}

// ============================================================
// Step 2b: Narrator-style rewrite with voice direction markers (E + D)
// ============================================================

/**
 * Narrator personality dials (0-10 each). Map to descriptive instructions.
 */
export interface NarratorDials {
  humor: number;        // 0=嚴肅 / 5=一點幽默 / 10=脫口秀
  liveliness: number;   // 0=冥想 / 5=平衡起伏 / 10=吶喊熱血
  formality: number;    // 0=朋友閒聊 / 5=正式講者 / 10=學術嚴謹
}

function humorBucket(n: number): string {
  if (n <= 1) return "- 幽默：完全不開玩笑。像紀錄片旁白，專注事實陳述，不插俏皮話";
  if (n <= 3) return "- 幽默：克制。偶爾一句隱喻或輕微對比（每 2-3 場景最多 1 處），不外露";
  if (n <= 5) return "- 幽默：帶一點。每 1-2 場景一處自嘲或有趣對比，讓觀眾會心一笑。例：「聽起來像惡夢？如果技術沒搭起來，確實是」";
  if (n <= 7) return "- 幽默：明顯。每場景 1-2 處幽默，可用誇張對比、小玩笑。例：「我們不是第一次想自動化——但這次準備得比較夠」";
  if (n <= 9) return "- 幽默：喜劇感濃厚。密集笑點、自嘲、情境對比，但仍扣緊主題";
  return "- 幽默：脫口秀等級。每段都要有笑點，以幽默為主軸";
}

function livelinessBucket(n: number): string {
  if (n <= 1) return "- 活潑度：沉思冥想。語速慢、語氣低沉，像禪修或深夜電台";
  if (n <= 3) return "- 活潑度：冷靜沉穩。理性陳述，語速中等，情緒克制，像新聞主播";
  if (n <= 5) return "- 活潑度：平衡起伏。過場平穩、重點時強調，情緒有層次不過火";
  if (n <= 7) return "- 活潑度：活潑有情緒。多重音、多語氣起伏、情緒明顯，像熱情的講者";
  if (n <= 9) return "- 活潑度：熱血高能。語速偏快、頻繁驚嘆、高亢，像運動賽事主播";
  return "- 活潑度：吶喊激昂。全程高能量、像推銷式脫口秀";
}

function formalityBucket(n: number): string {
  if (n <= 1) return "- 正式度：朋友閒聊。「欸你知道嗎」「超扯的」「哈哈」大量口語俚語";
  if (n <= 3) return "- 正式度：口語偏輕鬆。台灣日常口語，偶爾玩笑，像跟朋友分享發現";
  if (n <= 5) return "- 正式度：中性。口語但帶點正式，像辦公室同事向主管簡報";
  if (n <= 7) return "- 正式度：講者 / TED 風格。專業感但不冰冷，用字準確但仍有人味";
  if (n <= 9) return "- 正式度：商業簡報。較拘謹、少口語、結構嚴謹";
  return "- 正式度：學術嚴謹。避免口語、精準用字、客觀陳述";
}

function buildNarratorPrompt(dials: NarratorDials): string {
  return `You are writing a voiceover script for a Taiwanese audience.
Rewrite the given narration in spoken Traditional Chinese.

PERSONALITY DIALS (follow these exactly — they define the narrator's character):
${humorBucket(dials.humor)}
${livelinessBucket(dials.liveliness)}
${formalityBucket(dials.formality)}

TONE GUIDANCE (apply alongside dials):
- 有信心、真的相信自己在講的東西；不冰冷、不官腔
- 適度情緒副詞（用量隨「活潑度」調整）：「老實說」「坦白講」「說真的」「其實」「你會發現」「我相信」「值得一提的是」「關鍵在於」
- 可以直接跟觀眾對話：「你有沒有想過...」「想像一下...」「先停一下」（頻率隨「活潑度」調整）
- 語氣起伏：開場吸引注意、中段強調重點、結尾放柔帶期待感或信心感
- 禁止官方報告收尾：「這就是...全貌」「可對外輸出的服務能力」「戰略藍圖」

STYLE RULES (always — Taiwan Mandarin):
- 用台灣口語習慣。禁止中國大陸書面 buzzword：賦能、賦予、深化、力量、力道、共創、共譜、精進、蒸餾、岔開、並行軌道、願景、征途、揭示、彰顯、錘鍊、淬煉、深耕、開墾、收穫(比喻除外)
- 禁用文言殘留：之、其、茲、乃、彰、俾
- 口語動詞優先：「做」「用」「拿」「走」「跑」「試」
- 句尾偶爾可以用：「嘛」「啦」「呢」「吧」（克制，不要每句都加）
- Keep technical terms English: SEO, KOL, AI, KPI, API
- Short sentences. Vary length. One idea per sentence.
- 避免「之所以...是因為...」，改用「為什麼...因為...」

FACTS (absolutely critical — no invention, regardless of dials):
- 🚫 DO NOT invent numbers, percentages, KPIs, dates, or brand names that are
  not already in the source narration. Zero exceptions.
- 🚫 DO NOT fabricate case studies, customer quotes, or success stories.
- ✅ OK to: rearrange, add emotional framing using ONLY facts already present,
  use analogies that don't claim any specific number.
- 關於 "KOL"：在這份簡報脈絡裡，"AI KOL" 指「用 AI 自動化經營多個 KOL 帳號」，
  不是「與網紅 / 意見領袖合作」。不要寫成「KOL 協作」「與網紅合作」「跟意見領袖合作」。
  正確說法：「AI 自動化經營 KOL 帳號」「一個人管好幾個 KOL 帳號」「自動化的 KOL 經營」。

Voice direction markers (insert inline):

Pauses:
- [pause]         — natural breath (0.2s)
- [pause:long]    — dramatic pause (0.4s, before reveals)

Pace:
- [slow]...[/slow]     — slower delivery (key concepts, important names)
- [fast]...[/fast]     — faster energetic delivery (excitement, enumeration)

Emotional tone:
- [soft]...[/soft]     — quieter, intimate (reflective, gentle reveals)
- [warm]...[/warm]     — warm, reassuring (positive outcomes, human stories)
- [bright]...[/bright] — energetic, higher-pitched (discoveries, excitement)
- [awe]...[/awe]       — reverent awe (grand statements)
- [emphasis]...[/emphasis] — punchy emphasis (key points)

Use 4-7 markers per scene (more = higher 活潑度).
Open with warmth ([warm] or [bright]), build with [emphasis], close with [soft] or [warm].
Mix — don't just sprinkle [pause] everywhere.

Output JSON (no prose, no markdown, no trailing commentary):
{
  "narration": "重寫後的旁白文字含標記"
}`;
}

export async function narratorRewrite(
  outputDir: string,
  dialsOverride?: Partial<NarratorDials>,
): Promise<void> {
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );

  // Resolve dials: brand.yaml default ← CLI override
  const brand = await loadBrand(resolveBrandDir()).catch(() => null);
  const brandDials = brand?.narrator ?? { humor: 4, liveliness: 6, formality: 6 };
  const dials: NarratorDials = {
    humor: dialsOverride?.humor ?? brandDials.humor,
    liveliness: dialsOverride?.liveliness ?? brandDials.liveliness,
    formality: dialsOverride?.formality ?? brandDials.formality,
  };
  const prompt = buildNarratorPrompt(dials);

  console.log(
    `[narrator] Rewriting ${script.scenes.length} scenes — humor=${dials.humor}/10 liveliness=${dials.liveliness}/10 formality=${dials.formality}/10`,
  );

  for (const scene of script.scenes) {
    console.log(`  Scene ${scene.scene_number}...`);
    try {
      const result = await callClaudeJson<{ narration: string }>({
        systemPrompt: prompt,
        userMessage: `Scene ${scene.scene_number} (${scene.scene_type}):\n\n${scene.narration}`,
        maxTokens: 2048,
      });
      scene.narration = result.narration;
    } catch (err) {
      console.warn(`  Scene ${scene.scene_number}: rewrite failed, keeping original. ${err}`);
    }
  }

  // Hook generation — idempotent: if upstream (runDirector for slides/ppt path)
  // already produced a hook, skip; otherwise generate now using the rewritten
  // narrations (slides-md path bypasses runDirector and lands here first).
  if (brand?.hook.enabled && !script.hook) {
    try {
      const { writeHook } = await import("./director/hook-writer.js");
      const hook = await writeHook(script, brand.hook.duration, brand.hook.threat_level);
      if (hook) {
        script.hook = hook;
        console.log(`[narrator] hook generated — threat=${brand.hook.threat_level}, ${hook.narration.length} chars, target ${hook.target_duration_sec}s`);
      }
    } catch (err) {
      console.warn(`[narrator] hook generation skipped: ${(err as Error).message}`);
    }
  }

  // Save under new filename so original is preserved
  await writeFile(
    join(outputDir, "script.original.json"),
    JSON.stringify(JSON.parse(await readFile(join(outputDir, "script.json"), "utf-8")), null, 2),
  ).catch(() => { /* already saved previously */ });
  await writeFile(join(outputDir, "script.json"), JSON.stringify(script, null, 2));
  console.log("[narrator] Done. script.json updated (backup: script.original.json).");
}

// ============================================================
// Step 4b: Generate contextual scene illustrations (replaces slide images)
// Uses Claude CLI to craft situational prompts per scene, then Pollinations
// to render them as cinematic backgrounds. This transforms text-heavy
// slides into visual scenes/illustrations.
// ============================================================

const ILLUSTRATION_PROMPT = `You write image-generation prompts for cinematic SCENE ILLUSTRATIONS
that visually communicate the meaning of a narration — NOT literal slide text.

For each scene narration, produce a prompt describing a concrete visual scenario,
environment, or metaphorical scene that an illustrator would draw.

Rules:
- Describe a SITUATION (e.g. "a team reviewing dashboards in a warm-lit office")
  or METAPHOR (e.g. "a seed sprouting through concrete symbolizing growth")
- Focus on atmosphere, composition, lighting — not text or diagrams
- Avoid: text, UI screenshots, charts, dashboards, logos
- Style: cinematic, soft painterly, editorial illustration, muted cream/burnt sienna palette
- One paragraph per scene, 30-60 words in English (Pollinations understands English best)
- Do NOT write Chinese — image prompts work better in English
- No trailing punctuation in description

Output JSON only:
{
  "illustrations": {
    "1": "cinematic illustration prompt for scene 1...",
    "2": "cinematic illustration prompt for scene 2...",
    ...
  }
}`;

export async function generateIllustrations(
  outputDir: string,
): Promise<void> {
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );
  const brand = await loadBrand(resolveBrandDir());

  console.log("[illustrations] Crafting situational prompts via Claude CLI...");
  const scenesInfo = script.scenes.map((s) => ({
    scene_number: s.scene_number,
    scene_type: s.scene_type,
    narration: s.narration.slice(0, 500), // truncate to keep prompt size reasonable
  }));

  const result = await callClaudeJson<{ illustrations: Record<string, string> }>({
    systemPrompt: ILLUSTRATION_PROMPT,
    userMessage: JSON.stringify(scenesInfo, null, 2),
    maxTokens: 4096,
  });

  const scenesDir = join(outputDir, "scenes");
  await mkdir(scenesDir, { recursive: true });

  // Keep original slide thumbnails as backup
  const slideThumbDir = join(outputDir, "slide-thumbnails");
  const { access: fsAccess, rename: fsRename, readdir: fsReaddir } = await import("node:fs/promises");
  try {
    await fsAccess(slideThumbDir);
  } catch {
    // First time — backup the original slides
    await mkdir(slideThumbDir, { recursive: true });
    for (const f of await fsReaddir(scenesDir)) {
      if (f.endsWith(".png") || f.endsWith(".jpg")) {
        await fsRename(join(scenesDir, f), join(slideThumbDir, f));
      }
    }
  }

  // Style suffix for Pollinations
  const styleSuffix =
    "cinematic composition, soft painterly style, editorial illustration, " +
    "muted cream and burnt sienna palette, warm ambient lighting, film grain, " +
    "shallow depth of field, no text, no watermark, no UI elements, no logos";

  for (const scene of script.scenes) {
    const num = scene.scene_number;
    const basePrompt = result.illustrations[String(num)];
    if (!basePrompt) {
      console.warn(`  Scene ${num}: no prompt received, skipping`);
      continue;
    }
    const fullPrompt = `${basePrompt}. ${styleSuffix}`;
    const outPath = join(scenesDir, `scene-${num}.png`);
    console.log(`[illustrations] ${num}: ${basePrompt.slice(0, 70)}...`);
    try {
      await generatePollinations(
        { prompt: fullPrompt, width: 1920, height: 1080, model: "flux", seed: num * 1000 + 777 },
        outPath,
      );
    } catch (err: any) {
      console.error(`  Failed: ${err.message ?? err}`);
    }
  }

  // Mark image source as generated so overlay mode kicks in
  await writeFile(join(outputDir, ".image-source"), "generated");
  console.log("[illustrations] Done. Image source set to 'generated'.");
}

// ============================================================
// Step 5: Pollinations AI background images
// ============================================================

const STYLE_PRESETS: Record<string, string> = {
  realistic: "photorealistic, high detail, professional photography, cinematic lighting",
  illustration: "digital illustration, clean lines, vibrant colors, modern style",
  "flat-design": "flat design, minimal, geometric shapes, solid colors",
  cinematic: "cinematic composition, dramatic lighting, film grain, wide angle, 8k, depth of field",
};

export async function runPollinations(outputDir: string): Promise<void> {
  const brand = await loadBrand(resolveBrandDir());
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );

  let storyboard: Storyboard | null = null;
  try {
    storyboard = JSON.parse(
      await readFile(join(outputDir, "storyboard.json"), "utf-8"),
    );
  } catch { /* no storyboard */ }

  const scenesDir = join(outputDir, "scenes");
  await mkdir(scenesDir, { recursive: true });
  await writeFile(join(outputDir, ".image-source"), "generated");

  const stylePrefix = STYLE_PRESETS[brand.designer.style] ?? STYLE_PRESETS.cinematic;

  for (const scene of script.scenes) {
    const num = scene.scene_number;
    const outPath = join(scenesDir, `scene-${num}.png`);
    const frame = storyboard?.frames.find((f) => f.scene_number === num);
    const visual = frame?.image_prompt ?? scene.visual_description;
    const prompt = `${stylePrefix}. ${visual}. No text, no watermarks.`;

    console.log(`[pollinations] ${num}: ${visual.slice(0, 60)}...`);
    try {
      await generatePollinations(
        { prompt, width: 1920, height: 1080, model: "flux", seed: num * 1000 + 42 },
        outPath,
      );
    } catch (err: any) {
      console.error(`  Failed: ${err.message ?? err}`);
    }
  }
  console.log("[pollinations] Done.");
}

// ============================================================
// Step 6: Build manifest
// ============================================================

/**
 * Strip narrator voice-direction markers like [bright]...[/bright], [pause],
 * [pause:long], [slow]...[/slow], [warm]...[/warm], [emphasis]...[/emphasis],
 * [soft]...[/soft]. These markers are meant for TTS engines, not for display.
 * Defensive — extractContent step normally produces marker-free title/bullets,
 * but if that step is skipped this fallback would leak markers into ContentCard.
 */
function stripVoiceMarkers(text: string): string {
  return text
    // Self-closing markers: [pause], [pause:long]
    .replace(/\[pause(?::[a-z]+)?\]/g, "")
    // Open/close markers: [bright]...[/bright], [warm]...[/warm], etc.
    .replace(/\[\/?(bright|warm|emphasis|slow|soft)\]/g, "")
    // Collapse multiple spaces produced by marker removal
    .replace(/\s+/g, " ")
    .trim();
}

function deriveContentFallback(scene: Scene): SceneContent {
  const narration = stripVoiceMarkers(scene.narration);
  const sentences = narration
    .split(/(?<=[。！？])/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  let title: string;
  if (sentences.length > 0 && sentences[0].length <= 30) {
    title = sentences[0].replace(/[。！？]$/u, "");
  } else {
    title = `場景 ${scene.scene_number}`;
  }
  const rest = sentences.slice(1).join("");
  const bullets = rest
    .split(/[，、；]/u)
    .map((s) => s.trim().replace(/[。！？]$/u, ""))
    .filter((s) => s.length >= 4 && s.length <= 28)
    .slice(0, 3);

  return {
    scene_type: scene.scene_type,
    title,
    bullets: bullets.length > 0 ? bullets : undefined,
  };
}

export async function buildManifestStep(outputDir: string): Promise<Manifest> {
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );
  const language = script.language;

  let externalContent: Record<number, SceneContent> = {};
  if (await fileExists(join(outputDir, "content.json"))) {
    externalContent = JSON.parse(
      await readFile(join(outputDir, "content.json"), "utf-8"),
    );
  }

  let imageSourceMode: "slide" | "generated" | "none" = "generated";
  if (await fileExists(join(outputDir, ".image-source"))) {
    const m = (await readFile(join(outputDir, ".image-source"), "utf-8")).trim();
    if (m === "slide" || m === "generated" || m === "none") imageSourceMode = m;
  }

  const scenes: SceneAssets[] = [];
  for (const scene of script.scenes) {
    const audioPath = join(outputDir, "audio", language, `scene-${scene.scene_number}.mp3`);
    const imagePath = join(outputDir, "scenes", `scene-${scene.scene_number}.png`);
    const karaokePath = join(outputDir, "subs", language, `scene-${scene.scene_number}.json`);

    // Scene visual timeline must accommodate:
    //   [transition-in 1.0s] → [narration] → [breathing tail 0.5s] → [transition-out 1.0s]
    // The transition-out overlaps with next scene's transition-in (TransitionSeries),
    // so we add TRANSITION_LEAD + BREATHING after the audio (the trailing transition
    // overlap is already counted by TransitionSeries).
    const TRANSITION_LEAD_SEC = 1.0;
    const BREATHING_TAIL_SEC = 0.5;
    // Minimum body hold for a silent slide (no narration audio). Ensures the
    // reader has time to parse on-slide text even when `duration_hint` is missing
    // or tiny. Same envelope shape as audio scenes for visual rhythm consistency.
    const MIN_SILENT_BODY_SEC = 1.0;

    const hasAudio = await fileExists(audioPath);
    const duration_sec = hasAudio
      ? TRANSITION_LEAD_SEC + (await getAudioDuration(audioPath)) + BREATHING_TAIL_SEC
      : TRANSITION_LEAD_SEC +
        Math.max(scene.duration_hint ?? 0, MIN_SILENT_BODY_SEC) +
        BREATHING_TAIL_SEC;

    const hasImage = await fileExists(imagePath);
    const content = externalContent[scene.scene_number] ?? deriveContentFallback(scene);

    // Load per-scene regions + image_size if detect-regions was run
    const regionsPath = join(outputDir, "scenes", `scene-${scene.scene_number}.regions.json`);
    let regions: import("./types.js").DiagramRegion[] | undefined;
    let image_size: { w: number; h: number } | undefined;
    if (await fileExists(regionsPath)) {
      try {
        const regionsDoc = JSON.parse(await readFile(regionsPath, "utf-8"));
        regions = regionsDoc.regions;
        image_size = regionsDoc.image_size;
      } catch { /* ignore malformed */ }
    }

    const sceneAsset: SceneAssets = {
      scene_number: scene.scene_number,
      image_path: hasImage ? imagePath : "",
      image_source: hasImage ? imageSourceMode : "none",
      layout: (scene as any).layout, // pass through from script.json (e.g. "slide-full")
      audio_path: hasAudio ? audioPath : null,
      timing_path: null,
      karaoke_path: hasAudio ? karaokePath : null,
      duration_sec,
      content,
      narration: scene.narration,
      regions,
      image_size,
    };

    // Probe PNG dimensions for renderer math (required when focus_regions present).
    if (hasImage) {
      const dims = readPngDimensions(imagePath);
      if (dims) {
        sceneAsset.image_width = dims.width;
        sceneAsset.image_height = dims.height;
      }
    }

    scenes.push(sceneAsset);
  }

  // Hook asset paths — present only when director generated a hook AND voice
  // step synthesized it successfully. Filesystem probe is the source of truth
  // (mirrors how scene paths are probed above).
  const hookAudioPath = join(outputDir, "audio", language, "hook.mp3");
  const hookKaraokePath = join(outputDir, "subs", language, "hook.json");
  const hookHasAudio = await fileExists(hookAudioPath);
  const hookHasKaraoke = await fileExists(hookKaraokePath);
  let hookDurationSec: number | null = null;
  if (hookHasAudio && hookHasKaraoke) {
    try {
      hookDurationSec = await getAudioDuration(hookAudioPath);
    } catch { /* fall through; null signals "hook present but duration unknown" */ }
  }

  const manifest: Manifest = {
    title: script.title,
    description: script.description,
    tags: script.tags,
    language,
    brand: "default",
    scenes,
    output_dir: outputDir,
    hook_audio_path: hookHasAudio && hookHasKaraoke ? hookAudioPath : null,
    hook_karaoke_path: hookHasAudio && hookHasKaraoke ? hookKaraokePath : null,
    hook_duration_sec: hookDurationSec,
    // Headlines come from script.hook.headlines (director output). Filesystem
    // doesn't store them — read directly from script.json. Empty/missing →
    // HookSequence falls back to displaying karaoke segment text.
    hook_headlines: Array.isArray(script.hook?.headlines) && script.hook.headlines.length > 0
      ? script.hook.headlines
      : null,
  };

  // Enrich scenes with AI-detected focus regions (timing-aware, fail-closed).
  const config = await loadConfig("config.yaml").catch(() => loadConfig());
  await enrichWithFocusRegions(
    manifest,
    outputDir,
    process.env.GEMINI_API_KEY,
    config.focus_regions,
  );

  await writeFile(join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(
    `[manifest] ${scenes.length} scenes, total ${scenes.reduce((s, sc) => s + sc.duration_sec, 0).toFixed(1)}s, source: ${imageSourceMode}`,
  );
  return manifest;
}

// ============================================================
// Step 6b: Merge per-scene karaoke segments into a single SRT
// with absolute timestamps for YouTube caption upload.
// ============================================================

function srtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export async function mergeSubtitles(
  outputDir: string,
  opts: { includeIntro?: boolean; includeHook?: boolean } = {},
): Promise<string> {
  const manifest: Manifest = JSON.parse(
    await readFile(join(outputDir, "manifest.json"), "utf-8"),
  );
  const brand = await loadBrand(resolveBrandDir());
  // Caller override wins; otherwise follow brand-level flags so subtitle timestamps
  // stay aligned with what pipeline.render() actually composed.
  const includeHook = opts.includeHook ?? (brand.hook.enabled && !!manifest.hook_audio_path);
  const includeIntro = opts.includeIntro ?? brand.intro.enabled;
  // Subtitles for the hook are rendered inside the HookSequence Remotion
  // component, not via the SRT pipeline. Scene subtitles therefore must start
  // AFTER hook + intro (cumulative offset).
  const hookDur = includeHook ? (manifest.hook_duration_sec ?? brand.hook.duration) : 0;
  const language = manifest.language;

  // Cumulative offset: each scene starts after hook + intro + sum of previous scene durations.
  // Note: we ignore transition overlap (simplification — off by ~0.8s per scene).
  let cumulativeOffset = hookDur + (includeIntro ? brand.intro.duration : 0);
  const cues: { start: number; end: number; text: string }[] = [];

  for (const scene of manifest.scenes) {
    if (scene.karaoke_path) {
      try {
        const segments: KaraokeSegment[] = JSON.parse(
          await readFile(scene.karaoke_path, "utf-8"),
        );
        for (const seg of segments) {
          cues.push({
            start: cumulativeOffset + seg.start_sec,
            end: cumulativeOffset + seg.end_sec,
            text: seg.text,
          });
        }
      } catch { /* no karaoke for this scene */ }
    }
    cumulativeOffset += scene.duration_sec;
  }

  if (cues.length === 0) {
    console.log("[merge-subs] No subtitle segments found.");
    return "";
  }

  // Build SRT
  const lines: string[] = [];
  cues.forEach((cue, i) => {
    lines.push(String(i + 1));
    lines.push(`${srtTime(cue.start)} --> ${srtTime(cue.end)}`);
    lines.push(cue.text);
    lines.push("");
  });

  const outPath = join(outputDir, "subs", language, "merged.srt");
  await writeFile(outPath, lines.join("\n"), "utf-8");
  console.log(`[merge-subs] ${cues.length} cues → ${outPath}`);
  return outPath;
}

// ============================================================
// Step 7: Render final video via Remotion
// ============================================================

export interface RenderOptions {
  preview?: boolean; // first 10 seconds only, low quality
  encoding?: "fast" | "quality";
}

export async function renderVideo(
  outputDir: string,
  opts: RenderOptions = {},
): Promise<string> {
  const manifest: Manifest = JSON.parse(
    await readFile(join(outputDir, "manifest.json"), "utf-8"),
  );
  const brand = await loadBrand(resolveBrandDir());

  // Load karaoke data (keyed by scene_number; "hook" reserved for the hook segment).
  const karaoke: Record<string | number, any[]> = {};
  for (const scene of manifest.scenes) {
    if (scene.karaoke_path) {
      try {
        karaoke[scene.scene_number] = JSON.parse(
          await readFile(scene.karaoke_path, "utf-8"),
        );
      } catch { /* no karaoke */ }
    }
  }
  if (manifest.hook_karaoke_path) {
    try {
      karaoke["hook"] = JSON.parse(
        await readFile(manifest.hook_karaoke_path, "utf-8"),
      );
    } catch { /* no hook karaoke — HookSequence will render audio only */ }
  }

  // Remotion's staticFile() only resolves paths inside publicDir (= repo root).
  // When output_base is outside the repo (e.g. ~/Documents/gen_video/…), scene
  // image/audio paths in the manifest are absolute and break staticFile().
  // Create an ephemeral symlink inside repo root and rewrite manifest paths
  // through it so Remotion can serve them.
  const { symlink, unlink } = await import("node:fs/promises");
  const repoRoot = resolve(__dirname, "..");
  const linkName = `.render-output-${Date.now()}`;
  const linkPath = join(repoRoot, linkName);
  await symlink(resolve(outputDir), linkPath);
  const toRelPath = (p: string | null): string => {
    if (!p) return p as unknown as string;
    if (p.startsWith(resolve(outputDir))) {
      return join(linkName, p.slice(resolve(outputDir).length + 1));
    }
    return p;
  };
  const rewrittenScenes = manifest.scenes.map((s) => ({
    ...s,
    image_path: toRelPath(s.image_path),
    audio_path: toRelPath(s.audio_path),
    timing_path: s.timing_path ? toRelPath(s.timing_path) : s.timing_path,
    karaoke_path: s.karaoke_path ? toRelPath(s.karaoke_path) : s.karaoke_path,
  }));
  // Hook paths also need rewriting so HookSequence's staticFile() resolves.
  const renderHookAudioPath = manifest.hook_audio_path ? toRelPath(manifest.hook_audio_path) : manifest.hook_audio_path;
  const renderHookKaraokePath = manifest.hook_karaoke_path ? toRelPath(manifest.hook_karaoke_path) : manifest.hook_karaoke_path;
  const renderManifest: Manifest = {
    ...manifest,
    scenes: rewrittenScenes,
    hook_audio_path: renderHookAudioPath,
    hook_karaoke_path: renderHookKaraokePath,
  };

  const fps = 30;
  const hookEnabled = brand.hook.enabled && !!manifest.hook_audio_path;
  const hookDur = hookEnabled ? (manifest.hook_duration_sec ?? brand.hook.duration) : 0;
  const introDur = brand.intro.enabled ? brand.intro.duration : 0;
  const outroDur = brand.outro.enabled ? brand.outro.duration : 0;
  const sceneDur = manifest.scenes.reduce((s, sc) => s + sc.duration_sec, 0);
  const fullDuration = hookDur + introDur + sceneDur + outroDur;
  const totalDuration = opts.preview ? Math.min(10, fullDuration) : fullDuration;
  const durationInFrames = Math.round(totalDuration * fps);

  const outDir = join(
    outputDir,
    "long",
    "youtube",
    manifest.language,
  );
  await mkdir(outDir, { recursive: true });
  const outPath = join(outDir, opts.preview ? "preview.mp4" : "final.mp4");

  console.log(
    `[render] ${opts.preview ? "Preview (10s)" : "Full"}: ${totalDuration.toFixed(1)}s → ${outPath}`,
  );

  // Disk precheck: bundle is ~2GB, output mp4 can be a few hundred MB, plus
  // Remotion's intermediate frames. Below 5GB free we refuse to start — a
  // mid-render ENOSPC silently renders later frames as black with no error.
  const MIN_FREE_BYTES = 5 * 1024 * 1024 * 1024;
  try {
    const fs = await statfs(outDir);
    const freeBytes = Number(fs.bavail) * Number(fs.bsize);
    const freeGB = freeBytes / 1024 / 1024 / 1024;
    console.log(`[render] Disk free: ${freeGB.toFixed(1)} GB`);
    if (freeBytes < MIN_FREE_BYTES) {
      throw new Error(
        `Refusing to render: only ${freeGB.toFixed(1)} GB free at ${outDir}, need ≥${(MIN_FREE_BYTES / 1024 / 1024 / 1024).toFixed(0)} GB. ` +
        `Free disk space then retry — past experience: ENOSPC mid-render = silently black final frames.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Refusing to render")) throw err;
    console.warn(`[render] Disk precheck skipped: ${(err as Error).message}`);
  }

  const crf = opts.preview
    ? 28
    : opts.encoding === "fast"
    ? 23
    : 18;

  let bundled: string | undefined;
  try {
    console.log("[render] Bundling Remotion...");
    bundled = await bundle({
      entryPoint: join(__dirname, "editor", "Root.tsx"),
      publicDir: ".",
    });

    const composition = await selectComposition({
      serveUrl: bundled,
      id: "LongVideo",
      inputProps: {
        manifest: renderManifest,
        brand,
        karaokeData: karaoke,
        includeHook: !opts.preview && hookEnabled,
        hookData: hookEnabled && renderHookAudioPath && renderHookKaraokePath ? {
          audioPath: renderHookAudioPath,
          karaokePath: renderHookKaraokePath,
          durationSec: hookDur,
          headlines: manifest.hook_headlines ?? undefined,
        } : undefined,
        includeIntro: !opts.preview && brand.intro.enabled,
        includeOutro: !opts.preview && brand.outro.enabled,
        transitions: "fade",
        kenBurns: true,
        subtitlePosition: "bottom",
        subtitleSize: 46,
      },
    });

    await renderMedia({
      composition: {
        ...composition,
        width: 1920,
        height: 1080,
        durationInFrames,
      },
      serveUrl: bundled,
      codec: "h264",
      outputLocation: outPath,
      inputProps: {
        manifest: renderManifest,
        brand,
        karaokeData: karaoke,
        includeHook: !opts.preview && hookEnabled,
        hookData: hookEnabled && renderHookAudioPath && renderHookKaraokePath ? {
          audioPath: renderHookAudioPath,
          karaokePath: renderHookKaraokePath,
          durationSec: hookDur,
          headlines: manifest.hook_headlines ?? undefined,
        } : undefined,
        includeIntro: !opts.preview && brand.intro.enabled,
        includeOutro: !opts.preview && brand.outro.enabled,
        transitions: "fade",
        kenBurns: true,
        subtitlePosition: "bottom",
        subtitleSize: 46,
      },
      crf,
    });
  } finally {
    await unlink(linkPath).catch(() => {});
    // Remotion's bundle() writes ~2GB of webpack output into the OS temp dir
    // per invocation and never cleans up. Left unchecked it fills the disk and
    // silently corrupts later frames (they render as black). Cleanup must run
    // even when bundle() or selectComposition() throws, otherwise failed renders
    // leak ~2GB each.
    if (bundled) {
      try {
        const { rm } = await import("node:fs/promises");
        const bundledPath = bundled.startsWith("file://") ? bundled.slice(7) : bundled;
        if (bundledPath.includes("remotion-webpack-bundle")) {
          await rm(bundledPath, { recursive: true, force: true });
        }
      } catch { /* best-effort cleanup */ }
    }
  }

  const { stat, copyFile } = await import("node:fs/promises");
  const info = await stat(outPath);
  console.log(
    `[render] Done. Size: ${(info.size / 1024 / 1024).toFixed(1)} MB`,
  );

  // ── Version archival: keep every render in history/ ──
  if (!opts.preview) {
    const histDir = join(outDir, "history");
    await mkdir(histDir, { recursive: true });
    const ts = new Date()
      .toISOString()
      .replace(/[:.]/g, "-")    // 2026-04-16T01-28-00-000Z
      .replace(/Z$/, "");       // drop trailing Z
    const archiveMp4 = join(histDir, `${ts}.mp4`);
    await copyFile(outPath, archiveMp4);

    // Also snapshot the script so each version has its narration record
    const scriptSrc = join(outputDir, "script.json");
    try {
      await copyFile(scriptSrc, join(histDir, `${ts}.script.json`));
    } catch { /* script might not exist */ }

    console.log(`[render] Archived → history/${ts}.mp4`);
  }

  return outPath;
}

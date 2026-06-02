/**
 * Tesseract OCR wrapper — extract text + bounding boxes from slide images.
 *
 * Dependencies:
 *   brew install tesseract tesseract-lang
 *
 * Uses TSV output mode for structured word-level data:
 *   level, page_num, block_num, par_num, line_num, word_num, left, top, width, height, conf, text
 */
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import type { DiagramRegion, SceneRegions } from "../types.js";

/** Raw tesseract TSV row (per word). Corresponds to level=5 rows only. */
interface TsvRow {
  level: number;   // 1=page, 2=block, 3=par, 4=line, 5=word
  block: number;
  par: number;
  line: number;
  word: number;
  left: number;    // pixels
  top: number;
  width: number;
  height: number;
  conf: number;
  text: string;
}

/** Read image width/height via `file` or ImageMagick-style tooling. Use Node-friendly approach. */
async function getImageSize(imagePath: string): Promise<{ w: number; h: number }> {
  // Use `sips` (macOS) to query image dimensions — standard on every Mac
  return new Promise((resolve, reject) => {
    const proc = spawn("sips", ["-g", "pixelWidth", "-g", "pixelHeight", imagePath]);
    let out = "";
    proc.stdout.on("data", (d: Buffer) => (out += d.toString()));
    proc.on("close", () => {
      const w = parseInt((out.match(/pixelWidth:\s+(\d+)/) ?? [])[1] ?? "0", 10);
      const h = parseInt((out.match(/pixelHeight:\s+(\d+)/) ?? [])[1] ?? "0", 10);
      if (w > 0 && h > 0) resolve({ w, h });
      else reject(new Error(`Failed to read image size for ${imagePath}`));
    });
    proc.on("error", reject);
  });
}

/**
 * Run tesseract on an image and parse word-level TSV output.
 * Uses `chi_tra+eng` by default (Traditional Chinese + English).
 */
async function runTesseract(imagePath: string, lang = "chi_tra+eng"): Promise<TsvRow[]> {
  return new Promise((resolve, reject) => {
    // --psm 11: sparse text (good for diagrams with scattered labels)
    // --oem 1: LSTM engine
    // stdout output: "tsv" format
    const args = [imagePath, "stdout", "-l", lang, "--psm", "11", "--oem", "1", "tsv"];
    const proc = spawn("tesseract", args);

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`tesseract failed (code ${code}): ${stderr}`));
        return;
      }
      // TSV columns: level, page_num, block_num, par_num, line_num, word_num, left, top, width, height, conf, text
      //              0      1         2          3        4         5         6     7    8      9       10    11
      const lines = stdout.trim().split("\n").slice(1); // skip header
      const rows: TsvRow[] = [];
      for (const line of lines) {
        const parts = line.split("\t");
        if (parts.length < 12) continue;
        const level = parseInt(parts[0], 10);
        if (level !== 5) continue;  // only word-level rows (block/par/line summaries have no text)
        const text = parts[11]?.trim() ?? "";
        if (!text) continue;
        const conf = parseFloat(parts[10]);
        if (!Number.isFinite(conf) || conf < 30) continue;
        rows.push({
          level,
          block: parseInt(parts[2], 10),
          par: parseInt(parts[3], 10),
          line: parseInt(parts[4], 10),
          word: parseInt(parts[5], 10),
          left: parseInt(parts[6], 10),
          top: parseInt(parts[7], 10),
          width: parseInt(parts[8], 10),
          height: parseInt(parts[9], 10),
          conf,
          text,
        });
      }
      resolve(rows);
    });

    proc.on("error", reject);
  });
}

/**
 * Merge adjacent TSV rows (same block+par+line) into multi-word regions.
 * Each merged row is a semantically-grouped label like "成效追蹤" or "AI KOL".
 */
function mergeIntoRegions(rows: TsvRow[]): Array<{
  text: string;
  bbox: { x: number; y: number; w: number; h: number };
  conf: number;
}> {
  const groups = new Map<string, TsvRow[]>();
  for (const r of rows) {
    const key = `${r.block}-${r.par}-${r.line}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  const merged: Array<{
    text: string;
    bbox: { x: number; y: number; w: number; h: number };
    conf: number;
  }> = [];

  for (const words of groups.values()) {
    words.sort((a, b) => a.word - b.word);
    const text = words.map((w) => w.text).join("");
    const left = Math.min(...words.map((w) => w.left));
    const top = Math.min(...words.map((w) => w.top));
    const right = Math.max(...words.map((w) => w.left + w.width));
    const bottom = Math.max(...words.map((w) => w.top + w.height));
    const conf = words.reduce((s, w) => s + w.conf, 0) / words.length;
    merged.push({
      text,
      bbox: { x: left, y: top, w: right - left, h: bottom - top },
      conf,
    });
  }

  return merged;
}

/**
 * Detect labeled regions in a slide image.
 * Returns a SceneRegions with normalized bbox (0-1 coordinates).
 */
export async function detectRegions(
  imagePath: string,
  sceneNumber: number,
  opts: { minTextLength?: number; lang?: string } = {},
): Promise<SceneRegions> {
  // Sanity: file exists
  await stat(imagePath);

  const { w: imgW, h: imgH } = await getImageSize(imagePath);
  const rows = await runTesseract(imagePath, opts.lang);
  const merged = mergeIntoRegions(rows);

  const minLen = opts.minTextLength ?? 2;
  const imageFilename = imagePath.split("/").pop() ?? imagePath;

  const regions: DiagramRegion[] = merged
    .filter((m) => m.text.length >= minLen)
    .map((m, i) => ({
      id: `r${i + 1}_${m.text.slice(0, 8).replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, "")}`,
      label: m.text,
      bbox: [
        +(m.bbox.x / imgW).toFixed(4),
        +(m.bbox.y / imgH).toFixed(4),
        +(m.bbox.w / imgW).toFixed(4),
        +(m.bbox.h / imgH).toFixed(4),
      ],
      confidence: Math.round(m.conf),
    }));

  return {
    scene_number: sceneNumber,
    image: imageFilename,
    image_size: { w: imgW, h: imgH },
    regions,
  };
}

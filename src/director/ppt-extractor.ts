/**
 * Extract slides + speaker notes from a .pptx file.
 *
 * Strategy:
 *   1. Convert PPTX → PDF via LibreOffice (`soffice --headless --convert-to pdf`)
 *   2. Convert PDF → PNG per page via `pdftoppm` (poppler)
 *   3. Read PPTX as a zip and extract notes from XML
 *
 * Requires:
 *   - LibreOffice (`brew install --cask libreoffice` on macOS)
 *   - poppler (`brew install poppler` on macOS, provides pdftoppm)
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, rename } from "node:fs/promises";
import { join, basename, extname } from "node:path";
import { existsSync } from "node:fs";
import JSZip from "jszip";

export interface PptExtractionResult {
  slideCount: number;
  imagePaths: string[];
  notes: string[];
  /** Visible text extracted from each slide (titles, bullets, etc.) */
  slideTexts: string[];
  title: string;
}

const SOFFICE_PATHS = [
  "soffice",
  "libreoffice",
  "/Applications/LibreOffice.app/Contents/MacOS/soffice",
];

function findSoffice(): string {
  for (const p of SOFFICE_PATHS) {
    if (existsSync(p)) return p;
    // PATH lookup happens via spawn anyway
  }
  return SOFFICE_PATHS[0]; // fall through, spawn will error if not found
}

async function runCommand(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("error", (err) =>
      reject(new Error(`Failed to spawn ${cmd}: ${err.message}`)),
    );
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`${cmd} exited with ${code}: ${stderr}`));
      } else {
        resolve();
      }
    });
  });
}

async function convertPptxToPdf(pptxPath: string, outDir: string): Promise<string> {
  const soffice = findSoffice();
  await runCommand(soffice, [
    "--headless",
    "--convert-to",
    "pdf",
    "--outdir",
    outDir,
    pptxPath,
  ]);
  // soffice writes <basename>.pdf alongside
  const pdfPath = join(outDir, basename(pptxPath, extname(pptxPath)) + ".pdf");
  if (!existsSync(pdfPath)) {
    throw new Error(`PDF conversion failed: expected ${pdfPath}`);
  }
  return pdfPath;
}

async function convertPdfToPngs(pdfPath: string, scenesDir: string): Promise<string[]> {
  // pdftoppm produces files named scene-1.png, scene-2.png, ...
  const prefix = join(scenesDir, "scene");
  await runCommand("pdftoppm", [
    "-png",
    "-r",
    "144", // 144 DPI ≈ 1920×1080 for standard 16:9
    pdfPath,
    prefix,
  ]);

  // pdftoppm naming depends on page count: 1-9 → scene-1.png; 10+ → scene-01.png, scene-10.png
  // Normalize: rename all to scene-<N>.png (no zero pad)
  const files = (await readdir(scenesDir))
    .filter((f) => f.startsWith("scene-") && f.endsWith(".png"))
    .sort();

  const result: string[] = [];
  for (const f of files) {
    const m = f.match(/scene-0*(\d+)\.png/);
    if (!m) continue;
    const num = parseInt(m[1], 10);
    const targetName = `scene-${num}.png`;
    const oldPath = join(scenesDir, f);
    const newPath = join(scenesDir, targetName);
    if (oldPath !== newPath) {
      await rename(oldPath, newPath);
    }
    result.push(newPath);
  }
  return result;
}

/** Strip pptx XML tags, return plain text content. */
function xmlToText(xml: string): string {
  return xml
    .replace(/<a:rPr[^>]*\/>/g, "")
    .replace(/<a:rPr[^>]*>.*?<\/a:rPr>/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract speaker notes AND visible slide text from a PPTX file.
 * Notes live in ppt/notesSlides/notesSlide<N>.xml.
 * Slide content lives in ppt/slides/slide<N>.xml.
 */
async function extractTextAndNotes(
  pptxPath: string,
): Promise<{ slideTexts: string[]; notes: string[] }> {
  const buf = await readFile(pptxPath);
  const zip = await JSZip.loadAsync(buf);

  const notesByNum = new Map<number, string>();
  const slideTextsByNum = new Map<number, string>();

  for (const path of Object.keys(zip.files)) {
    let m = path.match(/^ppt\/notesSlides\/notesSlide(\d+)\.xml$/);
    if (m) {
      const num = parseInt(m[1], 10);
      const xml = await zip.files[path].async("string");
      notesByNum.set(num, xmlToText(xml));
      continue;
    }
    m = path.match(/^ppt\/slides\/slide(\d+)\.xml$/);
    if (m) {
      const num = parseInt(m[1], 10);
      const xml = await zip.files[path].async("string");
      slideTextsByNum.set(num, xmlToText(xml));
    }
  }

  // Get slide count from presentation.xml
  let slideCount = 0;
  const presFile = zip.files["ppt/presentation.xml"];
  if (presFile) {
    const xml = await presFile.async("string");
    const matches = xml.match(/<p:sldId[^>]*\/>/g);
    slideCount = matches ? matches.length : 0;
  }
  // Fallback: use largest slide number found
  if (slideCount === 0) {
    slideCount = Math.max(0, ...slideTextsByNum.keys());
  }

  const notes: string[] = [];
  const slideTexts: string[] = [];
  for (let i = 1; i <= slideCount; i++) {
    notes.push(notesByNum.get(i) ?? "");
    slideTexts.push(slideTextsByNum.get(i) ?? "");
  }
  return { slideTexts, notes };
}

async function extractTitle(pptxPath: string): Promise<string> {
  // Try docProps/core.xml for the title
  try {
    const buf = await readFile(pptxPath);
    const zip = await JSZip.loadAsync(buf);
    const coreFile = zip.files["docProps/core.xml"];
    if (coreFile) {
      const xml = await coreFile.async("string");
      const m = xml.match(/<dc:title>([^<]*)<\/dc:title>/);
      if (m && m[1]) return m[1].trim();
    }
  } catch { /* fall through */ }
  // Fallback: filename
  return basename(pptxPath, extname(pptxPath));
}

export async function extractPptx(
  pptxPath: string,
  outputDir: string,
  maxPages?: number,
): Promise<PptExtractionResult> {
  if (!existsSync(pptxPath)) {
    throw new Error(`PPTX file not found: ${pptxPath}`);
  }

  const scenesDir = join(outputDir, "scenes");
  await mkdir(scenesDir, { recursive: true });

  console.log(`[ppt] Converting ${basename(pptxPath)} via LibreOffice...`);
  const pdfPath = await convertPptxToPdf(pptxPath, outputDir);

  console.log(`[ppt] Splitting PDF pages into PNG (144 DPI)...`);
  let imagePaths = await convertPdfToPngs(pdfPath, scenesDir);

  console.log(`[ppt] Reading slide text + speaker notes from PPTX zip...`);
  let { slideTexts, notes } = await extractTextAndNotes(pptxPath);

  // Apply maxPages limit
  if (maxPages !== undefined) {
    imagePaths = imagePaths.slice(0, maxPages);
    notes = notes.slice(0, maxPages);
    slideTexts = slideTexts.slice(0, maxPages);
  }

  const title = await extractTitle(pptxPath);

  return {
    slideCount: imagePaths.length,
    imagePaths,
    notes,
    slideTexts,
    title,
  };
}

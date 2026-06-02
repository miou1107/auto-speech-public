import type { FocusRegion, TimingEvent } from "../types.js";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_TRANSITION_SEC } from "../editor/region-transform.js";
import { GoogleGenerativeAI } from "@google/generative-ai";

export const MIN_BBOX_W = 0.15;
export const MIN_BBOX_H = 0.10;
export const MIN_REGION_DUR = 0.5;
export const MIN_TRANSITION_SEC = 0.05;
export const MAX_TRANSITION_SEC = 2.0;

export interface ValidationContext {
  sceneDurationSec: number;
}

export interface ValidationResult {
  valid: FocusRegion[];
  warnings: string[];
}

/** Strict finite check: rejects NaN, Infinity, -Infinity. */
function allFinite(...nums: (number | undefined)[]): boolean {
  for (const n of nums) {
    if (n === undefined) continue; // optional fields handled by caller
    if (!Number.isFinite(n)) return false;
  }
  return true;
}

export function validateFocusRegions(
  regions: FocusRegion[],
  ctx: ValidationContext,
): ValidationResult {
  const valid: FocusRegion[] = [];
  const warnings: string[] = [];

  for (const r of regions) {
    const { x, y, w, h } = r.bbox;

    // Round 4 finding #1: reject non-finite numbers BEFORE range checks
    // (NaN < 0 is false, NaN > 1 is false — comparisons silently let it through).
    if (!allFinite(x, y, w, h, r.start_sec, r.end_sec, r.padding, r.transition_sec)) {
      warnings.push(`region contains non-finite numeric value: ${JSON.stringify(r)}`);
      continue;
    }

    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) {
      warnings.push(`bbox out of bounds: ${JSON.stringify(r.bbox)}`);
      continue;
    }

    if (w < MIN_BBOX_W || h < MIN_BBOX_H) {
      warnings.push(`bbox too small: w=${w}, h=${h}`);
      continue;
    }

    if (r.start_sec < 0 || r.end_sec > ctx.sceneDurationSec) {
      warnings.push(
        `region time [${r.start_sec}, ${r.end_sec}] outside scene duration ${ctx.sceneDurationSec}`,
      );
      continue;
    }

    if (r.end_sec - r.start_sec < MIN_REGION_DUR) {
      warnings.push(`region too short: ${r.end_sec - r.start_sec}s`);
      continue;
    }

    // Round 7: validate the EFFECTIVE transition (default if omitted), not just explicit field.
    // Prevents short regions from accepting the 0.6s default that would exceed the region duration.
    const effectiveTransition = r.transition_sec ?? DEFAULT_TRANSITION_SEC;
    const regionDur = r.end_sec - r.start_sec;
    const upper = Math.min(MAX_TRANSITION_SEC, regionDur, ctx.sceneDurationSec);

    if (effectiveTransition < MIN_TRANSITION_SEC) {
      warnings.push(
        `effective transition_sec ${effectiveTransition} below minimum ${MIN_TRANSITION_SEC}s`,
      );
      continue;
    }

    if (effectiveTransition > upper) {
      warnings.push(
        `effective transition_sec ${effectiveTransition} exceeds upper bound ${upper}s (region too short for default transition)`,
      );
      continue;
    }

    valid.push(r);
  }

  // Sort by start, then drop overlaps
  valid.sort((a, b) => a.start_sec - b.start_sec);
  const deduped: FocusRegion[] = [];
  for (const r of valid) {
    const last = deduped[deduped.length - 1];
    // Adjacent regions (end_sec === next.start_sec) are NOT overlap
    if (last && r.start_sec < last.end_sec) {
      warnings.push(`region [${r.start_sec}, ${r.end_sec}] overlaps previous, dropping`);
      continue;
    }
    deduped.push(r);
  }

  return { valid: deduped, warnings };
}

// ─── Override loader ───────────────────────────────────────────────────────────

const BBoxSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite(),
  h: z.number().finite(),
});

const FocusRegionSchema = z.object({
  start_sec: z.number().finite(),
  end_sec: z.number().finite(),
  bbox: BBoxSchema,
  padding: z.number().finite().optional(),
  transition_sec: z.number().finite().optional(),
  label: z.string().optional(),
});

const OverrideSchema = z.object({
  scene_number: z.number(),
  regions: z.array(FocusRegionSchema),
});

/**
 * Discriminated result — caller distinguishes "file missing" (OK to try AI) from
 * "file present but invalid" (fail-closed, NO AI fallback).
 */
export type OverrideLoadResult =
  | { kind: "loaded"; regions: FocusRegion[] }
  | { kind: "missing" }
  | { kind: "invalid"; reason: string };

/**
 * Round 5 finding: override loader must enforce SEMANTIC validation, not just JSON/Zod.
 * A typo that produces parseable but bogus regions (out-of-range bbox, overlap, region
 * past scene duration) must be fail-closed — caller should not fall back to AI.
 *
 * @param overrideDir directory containing scene_NN.json files
 * @param sceneNumber scene number to look up
 * @param sceneDurationSec scene duration; required for semantic validation
 */
export function loadFocusOverride(
  overrideDir: string,
  sceneNumber: number,
  sceneDurationSec: number,
): OverrideLoadResult {
  const padded = String(sceneNumber).padStart(2, "0");
  const file = join(overrideDir, `scene_${padded}.json`);

  if (!existsSync(file)) return { kind: "missing" };

  try {
    const raw = JSON.parse(readFileSync(file, "utf-8"));
    const parsed = OverrideSchema.parse(raw);

    if (parsed.scene_number !== sceneNumber) {
      return {
        kind: "invalid",
        reason: `scene_number mismatch: file declares ${parsed.scene_number}, but path is scene_${padded}.json`,
      };
    }

    // Semantic validation — any warning counts as invalid for overrides (strict mode).
    const semantic = validateFocusRegions(parsed.regions, { sceneDurationSec });
    if (semantic.warnings.length > 0 || semantic.valid.length !== parsed.regions.length) {
      return {
        kind: "invalid",
        reason: `semantic validation failed: ${semantic.warnings.join("; ")}`,
      };
    }

    return { kind: "loaded", regions: semantic.valid };
  } catch (e) {
    return { kind: "invalid", reason: (e as Error).message };
  }
}

// ─── Gemini Vision Auto-Detection ─────────────────────────────────────────────

export const MAX_TIMING_WORDS = 200;
export const MAX_PROMPT_BYTES = 60_000;

/**
 * v2.8.1: Gemini Flash often returns bbox as [x1,y1,x2,y2] corner array
 * instead of {x,y,w,h} object. Normalize to {x,y,w,h} before schema validation.
 * Returns null when the array isn't a valid xyxy quad (wrong length, x2<=x1, y2<=y1, non-finite).
 */
function normalizeBbox(raw: unknown): { x: number; y: number; w: number; h: number } | null {
  if (Array.isArray(raw)) {
    if (raw.length !== 4) return null;
    const [x1, y1, x2, y2] = raw;
    if (![x1, y1, x2, y2].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    const { x, y, w, h } = r;
    if ([x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) {
      return { x: x as number, y: y as number, w: w as number, h: h as number };
    }
  }
  return null;
}

export function parseGeminiFocusResponse(text: string): FocusRegion[] | null {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return null;
    // Normalize each region's bbox shape before schema validation.
    const normalized: unknown[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const bbox = normalizeBbox(obj.bbox);
      if (!bbox) return null;
      normalized.push({ ...obj, bbox });
    }
    return z.array(FocusRegionSchema).parse(normalized);
  } catch {
    return null;
  }
}

/** Uniform-stride downsample to at most MAX_TIMING_WORDS, always keeping first and last. */
export function compactTimings(timings: TimingEvent[]): TimingEvent[] {
  if (timings.length <= MAX_TIMING_WORDS) return timings;
  const result: TimingEvent[] = [];
  const stride = (timings.length - 1) / (MAX_TIMING_WORDS - 1);
  for (let i = 0; i < MAX_TIMING_WORDS; i++) {
    const idx = Math.min(timings.length - 1, Math.round(i * stride));
    result.push(timings[idx]);
  }
  return result;
}

export interface BuildPromptInput {
  narration: string;
  durationSec: number;
  timings: TimingEvent[];
  /** When true, return null instead of returning oversized prompt. Default false (return oversized). */
  strict?: boolean;
}

const PROMPT_TEMPLATE = `You are a video editor. Given this slide image, the narration text, and word-level timing JSON below, identify 1-4 visual regions on the slide that the narrator references in temporal order.

CRITICAL: each region's start_sec and end_sec MUST be derived from the timing JSON. Find the words in the narration that reference the visual region, then use those words' offset_sec and offset_sec+duration_sec to set start_sec/end_sec. Do not estimate timing from slide content alone.

The narration is the AUTHORITATIVE spoken text. The slide image's text labels are display content and may differ from what was spoken.

For each region return an object with these fields:
- bbox: an OBJECT { "x": number, "y": number, "w": number, "h": number } where (x, y) is the top-left corner and (w, h) is the width/height — all normalized to 0..1 of the slide image. Do NOT use a [x1, y1, x2, y2] array.
- start_sec and end_sec (derived from timing JSON as described)
- label (short descriptive string)

Example of one valid region:
{"start_sec": 2.5, "end_sec": 5.5, "bbox": {"x": 0.42, "y": 0.18, "w": 0.16, "h": 0.55}, "label": "Claude Pro column"}

Rules:
- Only emit a region when the narrator clearly references a specific visual element (table cell, diagram node, image area, list section).
- If narration is general or slide is plain text with no spatial structure, return [].
- bbox.w >= 0.15 and bbox.h >= 0.10 (don't zoom too tight).
- Regions must not overlap in time.
- Return ONLY a JSON array, no prose.

Scene duration: {DURATION}s

Narration:
{NARRATION}

Word-level timing JSON:
{TIMINGS}`;

/** Build prompt, returning null when strict and prompt would exceed MAX_PROMPT_BYTES even after compaction. */
export function buildFocusPrompt(input: BuildPromptInput): string | null {
  if (!input.timings || input.timings.length === 0) {
    throw new Error("buildFocusPrompt requires non-empty word-level timing array");
  }
  if (!input.narration || input.narration.trim().length === 0) {
    throw new Error("buildFocusPrompt requires non-empty spoken narration");
  }
  const compactedTimings = compactTimings(input.timings);
  const prompt = PROMPT_TEMPLATE
    .replace("{DURATION}", input.durationSec.toString())
    .replace("{NARRATION}", input.narration)
    .replace("{TIMINGS}", JSON.stringify(compactedTimings, null, 2));
  if (input.strict === true && Buffer.byteLength(prompt, "utf8") > MAX_PROMPT_BYTES) {
    return null;
  }
  return prompt;
}

export interface DetectFocusOptions {
  apiKey: string;
  imagePath: string;
  /** Authoritative spoken narration — REQUIRED. NOT slide bullets. */
  narration: string;
  durationSec: number;
  /** Word-level timing — REQUIRED. Pipeline must short-circuit before calling if missing. */
  timings: TimingEvent[];
  /** Gemini model name. Default "gemini-2.5-flash". */
  model?: string;
}

export async function detectFocusRegions(opts: DetectFocusOptions): Promise<FocusRegion[]> {
  const { apiKey, imagePath, narration, durationSec, timings, model: modelName } = opts;
  if (!timings || timings.length === 0) {
    throw new Error("detectFocusRegions requires word-level timing data");
  }
  if (!narration || narration.trim().length === 0) {
    throw new Error("detectFocusRegions requires non-empty spoken narration");
  }
  const prompt = buildFocusPrompt({ narration, durationSec, timings, strict: true });
  if (prompt === null) {
    console.warn(`[focus-regions] prompt exceeds ${MAX_PROMPT_BYTES} bytes after compaction; skipping AI for this scene`);
    return [];
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: modelName ?? "gemini-2.5-flash" });

  const imageBytes = readFileSync(imagePath);
  const base64 = imageBytes.toString("base64");
  const mimeType = imagePath.endsWith(".png") ? "image/png" : "image/jpeg";

  try {
    const result = await model.generateContent([
      { inlineData: { data: base64, mimeType } },
      { text: prompt },
    ]);
    const text = result.response.text();
    const parsed = parseGeminiFocusResponse(text);
    return parsed ?? [];
  } catch (e) {
    console.warn(`[focus-regions] Gemini call failed:`, (e as Error).message);
    return [];
  }
}

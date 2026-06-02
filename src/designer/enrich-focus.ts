import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Manifest, FocusRegion, TimingEvent, KaraokeSegment } from "../types.js";
import {
  loadFocusOverride,
  detectFocusRegions,
  validateFocusRegions,
} from "./focus-regions.js";

export interface FocusEnrichConfig {
  enabled: boolean;
  mode: "manual" | "ai_draft" | "ai_auto";
  model: string;
  min_scene_sec: number;
}

/**
 * Load and flatten word-level timing from a karaoke JSON file.
 * Returns [] on any failure (file missing, parse error, wrong shape).
 */
export function loadSceneTimings(karaokePath: string | null): TimingEvent[] {
  if (!karaokePath || !existsSync(karaokePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(karaokePath, "utf-8")) as
      | KaraokeSegment[]
      | { words: TimingEvent[] };

    // Karaoke files may be an array of segments OR a single object with a words[] field.
    if (Array.isArray(raw)) {
      return raw.flatMap((seg) => seg.words ?? []);
    }
    if (
      raw &&
      typeof raw === "object" &&
      Array.isArray((raw as { words?: TimingEvent[] }).words)
    ) {
      return (raw as { words: TimingEvent[] }).words;
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Enrich manifest scenes with AI-detected focus regions.
 *
 * Key behaviors:
 * - Skip when cfg.enabled === false
 * - For each slide scene with duration >= min_scene_sec that has content:
 *   1. Try manual override first (fail-closed if invalid)
 *   2. Fall back to Gemini AI only if narration + timings + image dims all present
 * - Run validateFocusRegions on candidate; assign result.valid when non-empty
 */
export async function enrichWithFocusRegions(
  manifest: Manifest,
  outputDir: string,
  apiKey: string | undefined,
  cfg: FocusEnrichConfig,
): Promise<void> {
  if (!cfg.enabled) return;

  const overrideDir = join(outputDir, "override", "focus_regions");

  for (const scene of manifest.scenes) {
    if (scene.image_source !== "slide") continue;
    if (scene.duration_sec < cfg.min_scene_sec) continue;
    if (!scene.content) continue;

    // 1. Try manual override first (semantic validation runs inside loader).
    const overrideResult = loadFocusOverride(overrideDir, scene.scene_number, scene.duration_sec);

    let candidateRegions: FocusRegion[] | null = null;

    if (overrideResult.kind === "loaded") {
      candidateRegions = overrideResult.regions;
    } else if (overrideResult.kind === "invalid") {
      // FAIL-CLOSED: do NOT fall back to AI. Log loud and skip.
      console.error(
        `[focus-regions] OVERRIDE INVALID for scene ${scene.scene_number}: ${overrideResult.reason}. ` +
          `Scene will play without focus regions. Fix the file and re-run.`,
      );
      continue;
    } else if (overrideResult.kind === "missing") {
      // 2. Mode-gated AI path.
      if (cfg.mode === "manual") {
        // manual mode: never call AI, rely solely on hand-written override files.
        continue;
      }

      if (!apiKey) continue;

      // ai_draft or ai_auto: call AI — but ONLY if we have authoritative narration AND timing AND image dims.
      const narration = scene.narration?.trim();
      if (!narration) {
        console.warn(
          `[focus-regions] scene ${scene.scene_number}: scene.narration missing or empty. ` +
            `Skipping AI focus detection (slide bullets are NOT a substitute for spoken text).`,
        );
        continue;
      }

      const timings = loadSceneTimings(scene.karaoke_path);
      if (timings.length === 0) {
        console.warn(
          `[focus-regions] scene ${scene.scene_number}: no word-level timing in ` +
            `${scene.karaoke_path ?? "(missing karaoke_path)"}. Skipping AI focus detection.`,
        );
        continue;
      }

      if (!scene.image_width || !scene.image_height) {
        console.warn(
          `[focus-regions] scene ${scene.scene_number}: image_width/height missing. ` +
            `Skipping AI focus detection (renderer math requires it).`,
        );
        continue;
      }

      candidateRegions = await detectFocusRegions({
        apiKey,
        imagePath: scene.image_path,
        narration,
        durationSec: scene.duration_sec,
        timings,
        model: cfg.model,
      });

      if (!candidateRegions || candidateRegions.length === 0) continue;

      // Renderer math requires image dimensions. Block if missing.
      if (!scene.image_width || !scene.image_height) {
        console.error(
          `[focus-regions] scene ${scene.scene_number}: image_width/height not populated. ` +
            `Skipping focus regions.`,
        );
        continue;
      }

      const aiResult = validateFocusRegions(candidateRegions, {
        sceneDurationSec: scene.duration_sec,
      });
      if (aiResult.warnings.length > 0) {
        console.warn(`[focus-regions] scene ${scene.scene_number} warnings:`, aiResult.warnings);
      }
      if (aiResult.valid.length === 0) continue;

      if (cfg.mode === "ai_draft") {
        // Write draft file for human review; do NOT modify the manifest.
        const nn = String(scene.scene_number).padStart(2, "0");
        mkdirSync(overrideDir, { recursive: true });
        const draftPath = join(overrideDir, `scene_${nn}.draft.json`);
        writeFileSync(
          draftPath,
          JSON.stringify({ scene_number: scene.scene_number, regions: aiResult.valid }, null, 2),
          "utf-8",
        );
        console.log(
          `[focus-regions] scene ${scene.scene_number}: AI draft written to ${draftPath}. ` +
            `Review and rename to .json to activate.`,
        );
        continue;
      }

      // ai_auto: apply directly to manifest (current behavior).
      scene.content.focus_regions = aiResult.valid;
      continue;
    }

    // Override was loaded — apply the validated regions from the override file.
    if (!candidateRegions || candidateRegions.length === 0) continue;

    // Renderer math requires image dimensions. Block if missing.
    if (!scene.image_width || !scene.image_height) {
      console.error(
        `[focus-regions] scene ${scene.scene_number}: image_width/height not populated. ` +
          `Skipping focus regions.`,
      );
      continue;
    }

    const result = validateFocusRegions(candidateRegions, {
      sceneDurationSec: scene.duration_sec,
    });
    if (result.warnings.length > 0) {
      console.warn(`[focus-regions] scene ${scene.scene_number} warnings:`, result.warnings);
    }
    if (result.valid.length > 0) {
      scene.content.focus_regions = result.valid;
    }
  }
}

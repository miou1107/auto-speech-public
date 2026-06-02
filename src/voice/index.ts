import { mkdir, writeFile } from "fs/promises";
import { isAbsolute, join, resolve } from "path";
import type { Script } from "../types.js";
import { synthesizeWithMarkers } from "./marker-synthesis.js";
import { synthesizeWithGoogleTts, rateStringToSpeakingRate } from "./google-tts.js";
import { synthesizeWithVoxCPMMarkers } from "./voxcpm.js";
import { segmentKaraoke, subdivideLongSegments } from "./timing.js";
import { splitPlainToKaraoke } from "./plain-text-karaoke.js";
import { findOverride } from "../override.js";

export type VoiceProvider = "edge-tts" | "google-tts" | "voxcpm";

export interface VoxCPMRuntimeOptions {
  service_url?: string;
  reference_audio_path?: string;
  cfg_value?: number;
  inference_timesteps?: number;
  denoise?: boolean;
}

/**
 * Normalize narration text that should apply to BOTH TTS and subtitles.
 * Currently: business shorthand → spoken form (H1 → 上半年, H2 → 下半年)
 */
export function normalizeNarration(text: string): string {
  return text
    .replace(/\bH1\b/g, "上半年")
    .replace(/\bH2\b/g, "下半年");
}

/**
 * Additional TTS-only preprocessing: insert spaces in English acronyms
 * so Edge TTS reads them letter-by-letter (SEO → S E O), which sounds
 * natural in Chinese narration. Subtitles keep the original "SEO".
 */
function preprocessForTTS(text: string): string {
  let out = text;
  const ACRONYMS = [
    "SEO", "KOL", "KPI", "ROI", "CTA", "UGC", "API", "SaaS",
    "CRM", "B2B", "B2C", "SDR", "PM", "UI", "UX", "AI",
  ];
  for (const a of ACRONYMS) {
    const spaced = a.split("").join(" ");
    out = out.replace(new RegExp(`\\b${a}\\b`, "g"), spaced);
  }
  return out;
}

export interface SceneVoiceOutput {
  scene_number: number;
  audio_path: string | null;
  timing_path: string | null;
  karaoke_path: string | null;
  duration_sec: number;
}

export interface HookVoiceOutput {
  audio_path: string;
  timing_path: string;
  karaoke_path: string;
  duration_sec: number;
}

export interface VoiceOutput {
  scenes: SceneVoiceOutput[];
  hook?: HookVoiceOutput | null;
}

export interface SynthOneArgs {
  narration: string;
  audioPath: string;
  timingPath: string;
  karaokePath: string;
  provider: VoiceProvider;
  voice: string;
  rate: string;
  voxcpmOptions?: VoxCPMRuntimeOptions;
  durationHintSec: number;
  force: boolean;
}

export interface SynthOneResult {
  audio_path: string;
  timing_path: string;
  karaoke_path: string;
  duration_sec: number;
}

/**
 * Single-narration TTS + karaoke generation. Reused by per-scene loop and by
 * the hook step. Honors skip-existing (audio + karaoke both present → reuse).
 */
export async function synthOneNarration(args: SynthOneArgs): Promise<SynthOneResult> {
  const { narration, audioPath, timingPath, karaokePath, provider, voice, rate, voxcpmOptions, durationHintSec, force } = args;

  // Skip-existing: if audio + karaoke already exist, reuse them (saves tokens + time)
  if (!force) {
    try {
      const { stat } = await import("node:fs/promises");
      const [audioStat, karaokeStat] = await Promise.all([
        stat(audioPath).catch(() => null),
        stat(karaokePath).catch(() => null),
      ]);
      if (audioStat && karaokeStat) {
        const { readFile: rf } = await import("node:fs/promises");
        const segs = JSON.parse(await rf(karaokePath, "utf-8"));
        const duration = segs.length > 0 ? segs[segs.length - 1].end_sec : durationHintSec;
        return { audio_path: audioPath, timing_path: timingPath, karaoke_path: karaokePath, duration_sec: duration };
      }
    } catch { /* fall through to re-synth */ }
  }

  // 1. Normalize narration (H1→上半年 etc) — applies to both TTS and subtitles
  const normalized = normalizeNarration(narration);
  // 2. Edge TTS reads acronyms letter-by-letter when spaced; Google WaveNet + VoxCPM handle them natively
  const ttsText = provider === "edge-tts" ? preprocessForTTS(normalized) : normalized;

  let result;
  if (provider === "google-tts") {
    result = await synthesizeWithGoogleTts(ttsText, audioPath, {
      voiceName: voice,
      languageCode: voice.split("-").slice(0, 2).join("-"),
      speakingRate: rateStringToSpeakingRate(rate),
    });
  } else if (provider === "voxcpm") {
    // VoxCPM service is a separate process (127.0.0.1:8765) and needs an
    // absolute path to read the reference audio. Relative paths in brand.yaml
    // are resolved from the CLI cwd (repo root).
    const refRaw = voxcpmOptions?.reference_audio_path;
    const refAbs = refRaw && !isAbsolute(refRaw) ? resolve(process.cwd(), refRaw) : refRaw;
    result = await synthesizeWithVoxCPMMarkers(ttsText, voice, audioPath, {
      serviceUrl: voxcpmOptions?.service_url,
      referenceWavPath: refAbs,
      cfgValue: voxcpmOptions?.cfg_value,
      inferenceTimesteps: voxcpmOptions?.inference_timesteps,
      denoise: voxcpmOptions?.denoise,
    });
  } else {
    result = await synthesizeWithMarkers(ttsText, voice, audioPath, { rate });
  }

  // Save timing JSON
  await writeFile(timingPath, JSON.stringify(result.timingEvents, null, 2), "utf-8");

  // If markers were used (timing events empty), generate karaoke from plain text.
  // Use `normalized` (not raw narration) so subtitles show "上半年" not "H1".
  // splitPlainToKaraoke honors [pause] markers as real silences and breaks
  // segments on both hard and soft punctuation with a maxChars cap — keeping
  // every displayed line on one row.
  let karaokeSegments;
  if (result.timingEvents.length > 0) {
    karaokeSegments = segmentKaraoke(result.timingEvents);
  } else {
    karaokeSegments = splitPlainToKaraoke(normalized, result.duration_sec);
  }
  // Safety net: Edge TTS often returns sentence-level VTT cues for zh-TW so
  // segmentKaraoke can't subdivide a sentence into shorter chunks. Strict
  // 18-char cap so subtitle stays on 1 line even with mixed Latin + CJK +
  // keyword highlight font-size boost.
  karaokeSegments = subdivideLongSegments(karaokeSegments, 18);
  await writeFile(karaokePath, JSON.stringify(karaokeSegments, null, 2), "utf-8");

  return { audio_path: audioPath, timing_path: timingPath, karaoke_path: karaokePath, duration_sec: result.duration_sec };
}

/**
 * Run voice synthesis for all scenes in the script.
 * Creates audio/{lang}, timing/{lang}, subs/{lang} directories under outputDir.
 */
export async function runVoice(
  script: Script,
  voice: string,
  language: string,
  outputDir: string,
  overrideDir?: string,
  /** Optional per-scene-type rates (from brand config). Falls back to defaults. */
  rates?: Record<string, string>,
  /** If false (default), skip scenes whose audio already exists. If true, re-synth everything. */
  force = false,
  /** TTS provider: "edge-tts" (default) / "google-tts" (Google Cloud) / "voxcpm" (local voice cloning). */
  provider: VoiceProvider = "edge-tts",
  /** VoxCPM-specific runtime options (service URL, reference audio, cfg, timesteps, denoise). */
  voxcpmOptions?: VoxCPMRuntimeOptions,
): Promise<VoiceOutput> {
  const audioDir = join(outputDir, "audio", language);
  const timingDir = join(outputDir, "timing", language);
  const subsDir = join(outputDir, "subs", language);

  await mkdir(audioDir, { recursive: true });
  await mkdir(timingDir, { recursive: true });
  await mkdir(subsDir, { recursive: true });

  const scenes: SceneVoiceOutput[] = [];

  for (const scene of script.scenes) {
    const { scene_number, narration, duration_hint } = scene;

    // Silent scene: no narration text
    if (!narration || narration.trim() === "") {
      scenes.push({
        scene_number,
        audio_path: null,
        timing_path: null,
        karaoke_path: null,
        duration_sec: duration_hint,
      });
      continue;
    }

    const audioPath = join(audioDir, `scene-${scene_number}.mp3`);
    const timingPath = join(timingDir, `scene-${scene_number}.json`);
    const karaokePathFile = join(subsDir, `scene-${scene_number}.json`);

    // Check for manual override audio first
    if (overrideDir) {
      const overridePath = await findOverride(overrideDir, scene_number, ".mp3");
      if (overridePath) {
        scenes.push({
          scene_number,
          audio_path: overridePath,
          timing_path: null,
          karaoke_path: null,
          duration_sec: duration_hint,
        });
        continue;
      }
    }

    // Per-scene rate from brand config (falls back to sensible defaults)
    const ratesMap = rates ?? {
      title:   "+15%", // welcoming
      content: "+25%", // informational
      summary: "+12%", // reflective
      cta:     "+20%", // energetic
    };
    const rate = ratesMap[scene.scene_type] ?? ratesMap.content;

    // Voice module reports raw audio duration; manifest builder adds
    // transition lead + breathing tail padding.
    const result = await synthOneNarration({
      narration,
      audioPath,
      timingPath,
      karaokePath: karaokePathFile,
      provider,
      voice,
      rate,
      voxcpmOptions,
      durationHintSec: duration_hint,
      force,
    });

    scenes.push({
      scene_number,
      audio_path: result.audio_path,
      timing_path: result.timing_path,
      karaoke_path: result.karaoke_path,
      duration_sec: result.duration_sec,
    });
  }

  // Hook narration — script.hook is optional, only present when brand.hook.enabled
  // and director's writeHook succeeded. TTS failure here is non-fatal: hook is
  // skipped silently and the rest of the pipeline produces a video without hook.
  let hook: HookVoiceOutput | null = null;
  if (script.hook && script.hook.narration.trim()) {
    const hookAudio = join(audioDir, "hook.mp3");
    const hookTiming = join(timingDir, "hook.json");
    const hookKaraoke = join(subsDir, "hook.json");
    try {
      const result = await synthOneNarration({
        narration: script.hook.narration,
        audioPath: hookAudio,
        timingPath: hookTiming,
        karaokePath: hookKaraoke,
        provider,
        voice,
        // Hook 走較慢速率 (+0%) 製造戲劇感 + 讓 [pause] 更明顯。
        // 不沿用 content 的 +25%（過快會把 fierce 衝擊感壓垮）。
        rate: "+0%",
        voxcpmOptions,
        durationHintSec: script.hook.target_duration_sec,
        force,
      });
      hook = result;
    } catch (err) {
      console.warn(`[voice] hook synthesis failed; skipping hook: ${(err as Error).message}`);
    }
  }

  return { scenes, hook };
}

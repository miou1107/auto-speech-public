/**
 * Google Cloud Text-to-Speech adapter.
 *
 * Free tier: 4M chars/month (standard) + 1M chars/month (WaveNet).
 * Credentials via GOOGLE_APPLICATION_CREDENTIALS env var (service-account JSON).
 *
 * Handles narration markers:
 *   [pause]          → SSML <break time="200ms"/>
 *   [pause:long]     → SSML <break time="400ms"/>
 *   [slow]/[fast]/[warm]/[soft]/[bright]/[awe]/[emphasis] → stripped (no good Google SSML equivalent)
 *
 * Per-scene rate is set via audioConfig.speakingRate (numeric, 1.0 = default).
 */
import { TextToSpeechClient } from "@google-cloud/text-to-speech";
import { writeFile } from "node:fs/promises";
import { getAudioDuration } from "./edge-tts.js";
import type { TimingEvent } from "../types.js";

export interface GoogleTtsOptions {
  voiceName: string;              // e.g. "cmn-TW-Wavenet-A"
  languageCode?: string;           // e.g. "cmn-TW"
  speakingRate?: number;           // 0.25-4.0, default 1.0
  pitch?: number;                  // -20 to 20 semitones, default 0
}

/** Result shape compatible with synthesizeWithMarkers contract. */
export interface GoogleTtsResult {
  audioPath: string;
  timingEvents: TimingEvent[];    // always empty; downstream does proportional split
  duration_sec: number;
}

/** Escape SSML special chars (& < >). */
export function escapeSsml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Convert our inline-marker text into Google SSML.
 * Pause markers become <break>; emotional markers are stripped.
 */
export function markersToSsml(text: string): string {
  let s = escapeSsml(text);
  // Pauses → breaks (do these BEFORE stripping, so they don't get consumed)
  s = s
    .replace(/\[pause:long\]/gi, '<break time="400ms"/>')
    .replace(/\[pause\]/gi, '<break time="200ms"/>');
  // Strip emotional markers (no direct SSML analog for "warm" etc.)
  s = s.replace(/\[\/?(slow|fast|soft|warm|bright|awe|emphasis)\]/gi, "");
  // Collapse whitespace
  s = s.replace(/\s+/g, " ").trim();
  return `<speak>${s}</speak>`;
}

let _client: TextToSpeechClient | null = null;
function getClient(): TextToSpeechClient {
  if (!_client) _client = new TextToSpeechClient();
  return _client;
}

/**
 * Synthesize narration with Google Cloud TTS.
 * Contract matches synthesizeWithMarkers so runVoice() can dispatch on provider.
 */
export async function synthesizeWithGoogleTts(
  text: string,
  outputPath: string,
  opts: GoogleTtsOptions,
): Promise<GoogleTtsResult> {
  const ssml = markersToSsml(text);
  const client = getClient();

  const [response] = await client.synthesizeSpeech({
    input: { ssml },
    voice: {
      name: opts.voiceName,
      languageCode: opts.languageCode ?? "cmn-TW",
    },
    audioConfig: {
      audioEncoding: "MP3",
      speakingRate: opts.speakingRate ?? 1.0,
      pitch: opts.pitch ?? 0,
      sampleRateHertz: 24000,
    },
  });

  if (!response.audioContent) {
    throw new Error("Google TTS returned no audio content");
  }

  const buf =
    typeof response.audioContent === "string"
      ? Buffer.from(response.audioContent, "base64")
      : Buffer.from(response.audioContent);
  await writeFile(outputPath, buf);

  const duration_sec = await getAudioDuration(outputPath);
  return { audioPath: outputPath, timingEvents: [], duration_sec };
}

/**
 * Convert Edge-TTS-style rate string ("+25%") to Google speakingRate numeric.
 * "+25%" → 1.25, "-10%" → 0.90, "0%" or "+0%" → 1.0.
 */
export function rateStringToSpeakingRate(rate: string | undefined): number {
  if (!rate) return 1.0;
  const m = rate.match(/^([+-]?)(\d+(?:\.\d+)?)%$/);
  if (!m) return 1.0;
  const sign = m[1] === "-" ? -1 : 1;
  const pct = parseFloat(m[2]) / 100;
  const val = 1 + sign * pct;
  return Math.max(0.25, Math.min(4.0, val));
}

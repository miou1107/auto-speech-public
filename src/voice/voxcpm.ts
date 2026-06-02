/**
 * VoxCPM TTS provider — HTTP client to the local Python service.
 *
 * Architecture:
 *   Local FastAPI daemon (voxcpm-service/serve.py) holds the model warm.
 *   This module POSTs text, receives WAV bytes, transcodes to MP3 via ffmpeg,
 *   returns a TTSResult matching edge-tts.ts.
 *
 * Speed: RTF ~4 on M-series Mac MPS with denoise=False.
 * Quality: tuned for paragraph-level synthesis (see openspec/changes/add-voxcpm-tts-provider/).
 */
import { spawn } from "child_process";
import { mkdir, writeFile, unlink, rename, rm } from "fs/promises";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { Agent, fetch as undiciFetch } from "undici";
import type { TimingEvent } from "../types.js";
import { getAudioDuration } from "./edge-tts.js";

// VoxCPM synthesis is server-side blocking (FastAPI doesn't stream the response
// until the model finishes generating). With `inference_timesteps=30` +
// `denoise=True`, a single chunk can take 8-10 minutes of compute — well beyond
// Node's default undici headersTimeout of 300s.
//
// This Agent keeps the TCP connection open for up to 30 min before giving up.
// bodyTimeout is also bumped in case a large WAV takes a while to transfer.
const voxcpmAgent = new Agent({
  headersTimeout: 30 * 60 * 1000,
  bodyTimeout: 5 * 60 * 1000,
  keepAliveTimeout: 60 * 1000,
});

export const DEFAULT_SERVICE_URL = "http://127.0.0.1:8765";

export interface VoxCPMCallOptions {
  serviceUrl?: string;
  referenceWavPath?: string;
  cfgValue?: number;
  inferenceTimesteps?: number;
  normalize?: boolean;
  denoise?: boolean;
}

export interface VoxCPMServiceResponse {
  wavBuffer: Buffer;
  durationSec: number;
}

/**
 * POST text to the VoxCPM service and receive WAV bytes.
 * Low-level: does not write files or transcode — see synthesize() for that.
 */
export async function callVoxCPMService(
  text: string,
  opts: VoxCPMCallOptions = {},
): Promise<VoxCPMServiceResponse> {
  const serviceUrl = opts.serviceUrl ?? DEFAULT_SERVICE_URL;
  const url = `${serviceUrl.replace(/\/+$/, "")}/synthesize`;

  const body: Record<string, unknown> = {
    text,
    // denoise=False is deliberate: the ZipEnhancer denoiser runs on CPU and
    // accounts for ~95% of per-call time. Off by default matches the
    // benchmarked fast path.
    denoise: opts.denoise ?? false,
    normalize: opts.normalize ?? true,
    cfg_value: opts.cfgValue ?? 2.0,
    inference_timesteps: opts.inferenceTimesteps ?? 10,
  };
  if (opts.referenceWavPath) body.reference_wav_path = opts.referenceWavPath;

  // undici Agent overrides the default 300s headersTimeout (see module header).
  // AbortSignal is a belt-and-suspenders fallback in case the agent somehow
  // doesn't apply — 30 min is the absolute ceiling either way.
  const resp = await undiciFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30 * 60 * 1000),
    dispatcher: voxcpmAgent,
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => "");
    throw new Error(
      `VoxCPM service ${resp.status} ${resp.statusText}: ${errBody}`,
    );
  }

  const arrBuf = await resp.arrayBuffer();
  const wavBuffer = Buffer.from(arrBuf);

  const durationHeader = resp.headers.get("x-audio-duration-sec");
  const durationSec = durationHeader ? parseFloat(durationHeader) : 0;

  return { wavBuffer, durationSec };
}

/**
 * Convert a WAV buffer to an MP3 file via ffmpeg.
 * Matches the Edge TTS output contract: stereo 44.1kHz 128kbps.
 *
 * When `applyLoudnorm=true`, runs EBU R128 loudness normalization
 * (-16 LUFS target, YouTube standard) to lift VoxCPM's quieter baseline
 * to broadcast level. In chunked synthesis we pass `false` here and
 * apply loudnorm ONCE at the end on the concat'd scene — applying it
 * per chunk produces inconsistent gain between chunks and amplifies
 * noise floor differently, causing audible seams.
 */
async function wavBufferToMp3(
  wavBuffer: Buffer,
  outputPath: string,
  applyLoudnorm: boolean = true,
): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const args = ["-y", "-f", "wav", "-i", "pipe:0"];
    if (applyLoudnorm) {
      args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    }
    args.push(
      "-ar", "44100",
      "-ac", "2",
      "-codec:a", "libmp3lame",
      "-b:a", "128k",
      outputPath,
    );
    const proc = spawn("ffmpeg", args);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) => {
      code === 0
        ? resolve()
        : reject(new Error(`ffmpeg wav→mp3 failed (${code}): ${stderr}`));
    });
    proc.on("error", reject);
    proc.stdin.write(wavBuffer);
    proc.stdin.end();
  });
}

/**
 * Apply EBU R128 loudnorm to an existing MP3 in-place. TWO-PASS:
 *   pass 1: measure integrated loudness / LRA / true peak / threshold
 *   pass 2: re-encode with those measurements as inputs so the normalization
 *           targets the actual content's loudness, not a single-frame estimate
 *
 * Single-pass loudnorm drifts when the input contains silence (it dilutes
 * the integrated loudness measurement and caps the gain to avoid true-peak
 * overshoot). Two-pass produces consistent output regardless of silence
 * content, so every scene MP3 ends at the same perceived loudness — matching
 * what scripts/post-process-voice.ts would produce.
 *
 * Uses a temp file because ffmpeg cannot read and write the same path.
 */
async function loudnormMp3InPlace(mp3Path: string): Promise<void> {
  // Pass 1: measure.
  const measureStderr = await runFfmpegCapture([
    "-i", mp3Path,
    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
    "-f", "null",
    "-",
  ]);
  const m = parseLoudnormJson(measureStderr);

  // Pass 2: apply measured params with linear=true (clean, no dynamics).
  const tmpOut = mp3Path + ".loudnorm.tmp.mp3";
  const applyFilter =
    `loudnorm=I=-16:TP=-1.5:LRA=11` +
    `:measured_I=${m.input_i}` +
    `:measured_LRA=${m.input_lra}` +
    `:measured_TP=${m.input_tp}` +
    `:measured_thresh=${m.input_thresh}` +
    `:offset=${m.target_offset}` +
    `:linear=true:print_format=summary`;
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-i", mp3Path,
      "-af", applyFilter,
      "-codec:a", "libmp3lame",
      "-b:a", "128k",
      tmpOut,
    ]);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`loudnorm pass-2 failed (${code}): ${stderr.slice(-500)}`)),
    );
    proc.on("error", reject);
  });
  await rename(tmpOut, mp3Path);
}

/** Spawn ffmpeg and return captured stderr once it exits successfully. */
function runFfmpegCapture(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) =>
      code === 0
        ? resolve(stderr)
        : reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-500)}`)),
    );
    proc.on("error", reject);
  });
}

interface LoudnormMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/**
 * Extract the loudnorm JSON block from ffmpeg stderr.
 * We anchor on the "[Parsed_loudnorm_*]" prefix so a future ffmpeg that adds
 * any unrelated trailing `{...}` chatter doesn't poison the parse. The JSON
 * block is always on the lines immediately after this marker.
 */
function parseLoudnormJson(stderr: string): LoudnormMeasurement {
  const markerIdx = stderr.indexOf("[Parsed_loudnorm_");
  const searchFrom = markerIdx === -1 ? 0 : markerIdx;
  const jsonStart = stderr.indexOf("{", searchFrom);
  if (jsonStart === -1) {
    throw new Error("loudnorm measurement missing — no '{' in ffmpeg output");
  }
  // Balanced-brace scan so `}` inside a string literal (shouldn't happen in
  // loudnorm output but defensively) doesn't close the block early.
  let depth = 0;
  let jsonEnd = -1;
  for (let i = jsonStart; i < stderr.length; i++) {
    const ch = stderr[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        jsonEnd = i;
        break;
      }
    }
  }
  if (jsonEnd === -1) {
    throw new Error("loudnorm measurement JSON not balanced");
  }
  return JSON.parse(stderr.slice(jsonStart, jsonEnd + 1));
}

export interface VoxCPMSynthesizeOptions extends VoxCPMCallOptions {
  /** Accepted for signature compat with edge-tts; VoxCPM ignores it. */
  rate?: string;
  /** Accepted for signature compat; VoxCPM ignores it. */
  pitch?: string;
}

export interface TTSResult {
  audioPath: string;
  timingEvents: TimingEvent[];
  duration_sec: number;
}

/**
 * Synthesize one text span to an MP3 via VoxCPM.
 * No pause-marker handling — see synthesizeWithVoxCPMMarkers() for that.
 *
 * Returns timingEvents: [] (VoxCPM has no word-level timing). The upstream
 * pipeline (src/voice/index.ts) falls back to proportional char distribution
 * for karaoke, same as Edge TTS in marker mode.
 */
export async function synthesize(
  text: string,
  _voice: string,
  outputPath: string,
  opts: VoxCPMSynthesizeOptions = {},
): Promise<TTSResult> {
  const plain = stripAllMarkers(text);
  const { wavBuffer } = await callVoxCPMService(plain, opts);
  await wavBufferToMp3(wavBuffer, outputPath);
  const duration_sec = await getAudioDuration(outputPath);
  return { audioPath: outputPath, timingEvents: [], duration_sec };
}

function stripAllMarkers(text: string): string {
  return text
    .replace(/\[\/?(slow|fast|soft|warm|bright|awe|emphasis)\]/gi, "")
    .replace(/\[pause(:long)?\]/gi, "");
}

/**
 * Pause-marker splitter — keeps chunks paragraph-sized for 05_long quality.
 *
 * Three chunk kinds, emitted in document order:
 *   - "speech": text to synthesize via VoxCPM
 *   - "silence": hard silent gap (for author-intended dramatic pauses)
 *       * [pause]       → 0.2s
 *       * [pause:long]  → 0.4s
 *   - "softbreak": metadata-only join marker (no audio) for technical chunk
 *       boundaries — concat step crossfades adjacent speech so the join is
 *       seamless. Used by scripts/split-long-narrations.ts to break up text
 *       that would exceed VoxCPM's single-call budget without introducing an
 *       audible pause.
 *       * [pause:soft]  → softbreak
 *
 * Historical bug fixed (2026-04-19): auto-splitter used the same [pause]
 * marker as dramatic pauses, so every technical chunk boundary inherited
 * 0.2s silence. Multi-chunk scenes audibly fade out → silence → fade in
 * at every internal join. Separating the markers fixes this at the source.
 */
export type VoxCPMChunk =
  | { kind: "speech"; text: string }
  | { kind: "silence"; silence_sec: number }
  | { kind: "softbreak" };

export function parseToChunks(text: string): VoxCPMChunk[] {
  const stripped = text.replace(
    /\[\/?(slow|fast|soft|warm|bright|awe|emphasis)\]/gi,
    "",
  );
  const chunks: VoxCPMChunk[] = [];
  const PAUSE = /\[pause(?::(long|soft))?\]/gi;
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = PAUSE.exec(stripped)) !== null) {
    const before = stripped.slice(cursor, m.index).trim();
    if (before) chunks.push({ kind: "speech", text: before });
    const mode = m[1]?.toLowerCase();
    if (mode === "soft") {
      chunks.push({ kind: "softbreak" });
    } else {
      const silence_sec = mode === "long" ? 0.4 : 0.2;
      chunks.push({ kind: "silence", silence_sec });
    }
    cursor = m.index + m[0].length;
  }
  const tail = stripped.slice(cursor).trim();
  if (tail) chunks.push({ kind: "speech", text: tail });
  return chunks;
}

async function generateSilenceMp3(sec: number, outPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-f", "lavfi",
      "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-t", String(sec),
      "-codec:a", "libmp3lame",
      "-b:a", "128k",
      outPath,
    ]);
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`silence ffmpeg failed (${code})`)),
    );
    proc.on("error", reject);
  });
}

async function concatMp3s(inputs: string[], outPath: string): Promise<void> {
  const listPath = join(tmpdir(), `voxcpm-concat-${Date.now()}.txt`);
  const listContent = inputs
    .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
    .join("\n");
  await writeFile(listPath, listContent, "utf-8");
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-f", "concat", "-safe", "0",
      "-i", listPath,
      "-c", "copy",
      outPath,
    ]);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) => {
      unlink(listPath).catch(() => {});
      code === 0 ? resolve() : reject(new Error(`concat failed: ${stderr}`));
    });
  });
}

/**
 * Concat MP3 segments with per-join behavior:
 *   "hard" join → raw concat (preserves input audio byte-for-byte when
 *                 used alone; falls back to re-encode in mixed mode)
 *   "soft" join → acrossfade(0.05s) — smooth crossfade, used between
 *                 speech chunks separated only by [pause:soft] so there's
 *                 no audible silent gap
 *
 * When every join is hard, falls through to concatMp3s (copy, no re-encode).
 * When any join is soft, uses filter_complex (re-encodes to 44.1k/stereo/128k).
 */
async function concatMp3sSmart(
  segments: string[],
  joins: ("hard" | "soft")[],
  outPath: string,
): Promise<void> {
  if (segments.length === 0) {
    throw new Error("concatMp3sSmart: no segments");
  }
  if (segments.length === 1) {
    await rename(segments[0], outPath);
    return;
  }
  if (joins.length !== segments.length - 1) {
    throw new Error(
      `concatMp3sSmart: joins.length (${joins.length}) must be segments.length - 1 (${segments.length - 1})`,
    );
  }
  if (joins.every((j) => j === "hard")) {
    await concatMp3s(segments, outPath);
    return;
  }

  // Mixed or all-soft: filter_complex chain.
  const inputArgs = segments.flatMap((s) => ["-i", s]);
  const filterParts: string[] = [];
  let prev = "[0:a]";
  for (let i = 0; i < joins.length; i++) {
    const nextIn = `[${i + 1}:a]`;
    const outLabel = i === joins.length - 1 ? "[out]" : `[j${i}]`;
    if (joins[i] === "soft") {
      filterParts.push(`${prev}${nextIn}acrossfade=d=0.05:c1=tri:c2=tri${outLabel}`);
    } else {
      filterParts.push(`${prev}${nextIn}concat=n=2:v=0:a=1${outLabel}`);
    }
    prev = outLabel;
  }

  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      ...inputArgs,
      "-filter_complex", filterParts.join(";"),
      "-map", "[out]",
      "-ar", "44100",
      "-ac", "2",
      "-codec:a", "libmp3lame",
      "-b:a", "128k",
      outPath,
    ]);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`smart concat failed (${code}): ${stderr}`)),
    );
    proc.on("error", reject);
  });
}

export interface VoxCPMMarkerResult {
  audioPath: string;
  timingEvents: TimingEvent[];
  duration_sec: number;
}

/**
 * Pause-aware synthesis: splits text at [pause] / [pause:long] markers,
 * synthesizes each span as its own VoxCPM call (paragraph-sized = 05_long
 * quality), inserts silence MP3s, concats the result.
 *
 * If no [pause] markers exist, falls through to single-call synthesize().
 */
export async function synthesizeWithVoxCPMMarkers(
  text: string,
  voice: string,
  outputPath: string,
  opts: VoxCPMSynthesizeOptions = {},
): Promise<VoxCPMMarkerResult> {
  if (!/\[pause/i.test(text)) {
    return synthesize(text, voice, outputPath, opts);
  }

  const chunks = parseToChunks(text);
  await mkdir(dirname(outputPath), { recursive: true });
  const tempDir = join(tmpdir(), `voxcpm-${Date.now()}`);
  await mkdir(tempDir, { recursive: true });

  // Walk chunks, synthesizing speech/silence to files and tracking how each
  // adjacent pair should be joined:
  //   - softbreak chunks emit NO file — they flag the next join as "soft"
  //     (acrossfade, no silent gap) so technical auto-splits sound seamless
  //   - silence/speech chunks emit files; default join is "hard"
  const partPaths: string[] = [];
  const joins: ("hard" | "soft")[] = [];
  let pendingSoftJoin = false;

  try {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (c.kind === "softbreak") {
        pendingSoftJoin = true;
        continue;
      }
      const p = join(tempDir, `${String(i).padStart(3, "0")}.mp3`);
      if (c.kind === "speech") {
        const { wavBuffer } = await callVoxCPMService(c.text, opts);
        // Skip per-chunk loudnorm — applied once on the concat'd output so all
        // chunks share a single gain decision (otherwise seams are audible).
        await wavBufferToMp3(wavBuffer, p, /* applyLoudnorm */ false);
      } else {
        await generateSilenceMp3(c.silence_sec, p);
      }
      if (partPaths.length > 0) {
        joins.push(pendingSoftJoin ? "soft" : "hard");
      }
      pendingSoftJoin = false;
      partPaths.push(p);
    }

    if (partPaths.length === 0) {
      throw new Error("No audio produced");
    }

    if (partPaths.length === 1) {
      await rename(partPaths[0], outputPath);
      // The file is no longer inside tempDir — don't try to unlink it in finally.
      partPaths.length = 0;
    } else {
      await concatMp3sSmart(partPaths, joins, outputPath);
    }

    // Apply loudnorm to the final scene MP3 (whole scene = one gain decision).
    await loudnormMp3InPlace(outputPath);

    const duration_sec = await getAudioDuration(outputPath);
    return { audioPath: outputPath, timingEvents: [], duration_sec };
  } finally {
    for (const p of partPaths) await unlink(p).catch(() => {});
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

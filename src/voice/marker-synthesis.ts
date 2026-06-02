/**
 * Simplified marker-aware TTS synthesis.
 *
 * Strategy (perf-optimized):
 *   1. Only [pause] / [pause:long] markers affect audio timing
 *      → split text at these, synthesize each chunk with ONE edge-tts call,
 *         insert silence mp3 between chunks, concat with ffmpeg
 *   2. All other markers ([slow], [warm], [soft], etc) are STRIPPED
 *      before synthesis — they exist only for documentation/subtitle purposes
 *   3. Emotional variation comes from per-scene rate/pitch based on scene_type
 *
 * Why: per-segment marker synthesis was too slow
 *   (10-20 edge-tts spawns per scene × 5 scenes = 5+ minutes).
 */
import { spawn } from "child_process";
import { mkdir, writeFile, unlink, rename } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import type { TimingEvent } from "../types.js";
import { getAudioDuration } from "./edge-tts.js";

const DEFAULT_RATE = "+18%";

interface Chunk {
  kind: "speech" | "silence";
  text?: string;
  silence_sec?: number;
}

/** Strip all markers except pause markers — returns sequence of speech/silence chunks. */
function parseToChunks(text: string): Chunk[] {
  // Remove paired markers but keep their content (e.g. [slow]foo[/slow] → foo)
  const stripped = text.replace(
    /\[\/?(slow|fast|soft|warm|bright|awe|emphasis)\]/gi,
    "",
  );

  const chunks: Chunk[] = [];
  const PAUSE = /\[pause(:long)?\]/gi;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = PAUSE.exec(stripped)) !== null) {
    const textBefore = stripped.slice(cursor, match.index).trim();
    if (textBefore) chunks.push({ kind: "speech", text: textBefore });
    const isLong = match[0].toLowerCase() === "[pause:long]";
    chunks.push({ kind: "silence", silence_sec: isLong ? 0.4 : 0.2 });
    cursor = match.index + match[0].length;
  }
  const tail = stripped.slice(cursor).trim();
  if (tail) chunks.push({ kind: "speech", text: tail });

  return chunks;
}

async function synthesizeChunk(
  text: string,
  voice: string,
  rate: string,
  pitch: string | undefined,
  outPath: string,
): Promise<void> {
  const args = ["--voice", voice, "--rate", rate];
  if (pitch) args.push("--pitch", pitch);
  args.push("--text", text, "--write-media", outPath);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn("edge-tts", args);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`edge-tts failed: ${stderr}`)),
    );
    proc.on("error", (err) => reject(err));
  });
}

async function generateSilence(durationSec: number, outPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-f", "lavfi",
      "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-t", String(durationSec),
      "-codec:a", "libmp3lame",
      "-b:a", "128k",
      outPath,
    ]);
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`silence ffmpeg failed (${code})`)),
    );
  });
}

async function concatMp3s(inputs: string[], outPath: string): Promise<void> {
  const listPath = join(tmpdir(), `concat-${Date.now()}.txt`);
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

export interface MarkerSynthResult {
  audioPath: string;
  timingEvents: TimingEvent[];
  duration_sec: number;
}

/**
 * Synthesize narration with inline pause markers.
 * Per-scene emotional variation comes via the rate/pitch parameters.
 */
export async function synthesizeWithMarkers(
  text: string,
  voice: string,
  outputPath: string,
  opts: { rate?: string; pitch?: string } = {},
): Promise<MarkerSynthResult> {
  const rate = opts.rate ?? DEFAULT_RATE;
  const pitch = opts.pitch;

  // If no pause markers, fall through to single edge-tts call
  if (!/\[pause/i.test(text)) {
    const plain = text.replace(
      /\[\/?(slow|fast|soft|warm|bright|awe|emphasis)\]/gi,
      "",
    );
    const { synthesize } = await import("./edge-tts.js");
    return synthesize(plain, voice, outputPath, rate);
  }

  const chunks = parseToChunks(text);

  await mkdir(dirname(outputPath), { recursive: true });
  const tempDir = join(tmpdir(), `tts-${Date.now()}`);
  await mkdir(tempDir, { recursive: true });

  const partPaths: string[] = [];
  try {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const p = join(tempDir, `${String(i).padStart(3, "0")}.mp3`);
      if (c.kind === "speech") {
        await synthesizeChunk(c.text!, voice, rate, pitch, p);
      } else {
        await generateSilence(c.silence_sec ?? 0.3, p);
      }
      if (existsSync(p)) partPaths.push(p);
    }

    if (partPaths.length === 1) {
      await rename(partPaths[0], outputPath);
    } else if (partPaths.length > 1) {
      await concatMp3s(partPaths, outputPath);
    } else {
      throw new Error("No audio produced");
    }

    const duration_sec = await getAudioDuration(outputPath);
    return {
      audioPath: outputPath,
      timingEvents: [],
      duration_sec,
    };
  } finally {
    for (const p of partPaths) await unlink(p).catch(() => {});
  }
}

import { spawn } from "child_process";
import { readFile, unlink } from "fs/promises";
import { existsSync } from "fs";
import type { TimingEvent } from "../types.js";

export interface TTSResult {
  audioPath: string;
  timingEvents: TimingEvent[];
  duration_sec: number;
}

/**
 * Parse WebVTT subtitle file into timing events.
 * VTT cue format: HH:MM:SS.mmm --> HH:MM:SS.mmm
 */
function parseVtt(vttContent: string): TimingEvent[] {
  const events: TimingEvent[] = [];
  const lines = vttContent.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    // Look for timestamp lines
    const tsMatch = line.match(
      /^(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s+-->\s+(\d{2}):(\d{2}):(\d{2})[.,](\d{3})/
    );
    if (tsMatch) {
      const startSec =
        parseInt(tsMatch[1]) * 3600 +
        parseInt(tsMatch[2]) * 60 +
        parseInt(tsMatch[3]) +
        parseInt(tsMatch[4]) / 1000;
      const endSec =
        parseInt(tsMatch[5]) * 3600 +
        parseInt(tsMatch[6]) * 60 +
        parseInt(tsMatch[7]) +
        parseInt(tsMatch[8]) / 1000;

      i++;
      // Collect text lines for this cue
      const textLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== "") {
        textLines.push(lines[i].trim());
        i++;
      }
      const word = textLines.join(" ").trim();
      if (word) {
        events.push({
          word,
          offset_sec: startSec,
          duration_sec: endSec - startSec,
        });
      }
    } else {
      i++;
    }
  }

  return events;
}

/**
 * Get audio duration in seconds using ffprobe.
 */
export async function getAudioDuration(audioPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioPath,
    ]);

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (data: Buffer) => (stdout += data.toString()));
    proc.stderr.on("data", (data: Buffer) => (stderr += data.toString()));

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffprobe failed (code ${code}): ${stderr}`));
        return;
      }
      const duration = parseFloat(stdout.trim());
      if (isNaN(duration)) {
        reject(new Error(`ffprobe returned non-numeric duration: "${stdout.trim()}"`));
        return;
      }
      resolve(duration);
    });
  });
}

/**
 * Synthesize text to audio using the edge-tts CLI.
 * Produces an MP3 file at outputPath and parses timing from VTT subtitles.
 */
export async function synthesize(
  text: string,
  voice: string,
  outputPath: string,
  rate: string = "+18%"
): Promise<TTSResult> {
  const vttPath = outputPath.replace(/\.mp3$/, ".vtt");

  await new Promise<void>((resolve, reject) => {
    const args = [
      "--voice",
      voice,
      "--rate",
      rate,
      "--text",
      text,
      "--write-media",
      outputPath,
      "--write-subtitles",
      vttPath,
    ];

    const proc = spawn("edge-tts", args);
    let stderr = "";
    proc.stderr.on("data", (data: Buffer) => (stderr += data.toString()));

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`edge-tts failed (code ${code}): ${stderr}`));
      } else {
        resolve();
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to spawn edge-tts: ${err.message}`));
    });
  });

  // Parse VTT for timing events
  let timingEvents: TimingEvent[] = [];
  if (existsSync(vttPath)) {
    const vttContent = await readFile(vttPath, "utf-8");
    timingEvents = parseVtt(vttContent);
    // Clean up temporary VTT file
    await unlink(vttPath).catch(() => {});
  }

  const duration_sec = await getAudioDuration(outputPath);

  return {
    audioPath: outputPath,
    timingEvents,
    duration_sec,
  };
}

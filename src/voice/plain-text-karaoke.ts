/**
 * Split raw narration text (with optional `[pause]` / `[pause:long]` / `[pause:soft]`
 * markers) into karaoke segments whose displayed lines don't overflow. Used when the
 * TTS provider (VoxCPM, Google TTS, marker-mode Edge) returns no word-level timing.
 *
 * Timing is proportional to character count, with pause markers contributing known
 * silence durations between segments — NOT by char-proportional share.
 */
import type { KaraokeSegment } from "../types.js";

const HARD_PUNCT = /[。！？!?.]/;
const SOFT_PUNCT = /[，、；：,;]/;

const PAUSE_SEC: Record<string, number> = {
  "[pause]": 0.2,
  "[pause:long]": 0.4,
  "[pause:soft]": 0.05,
};

export interface PlainKaraokeOptions {
  maxChars?: number;
  softLimit?: number;
}

type Token =
  | { kind: "text"; value: string }
  | { kind: "pause"; durationSec: number };

// Matches pause markers (become gaps) or any other bracketed tone-direction
// marker like [warm], [/warm], [emphasis], [slow] (stripped, not displayed).
const MARKER_RE = /\[\/?[a-zA-Z][a-zA-Z0-9:_-]*\]/g;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(MARKER_RE)) {
    const marker = m[0];
    if (m.index! > last) {
      tokens.push({ kind: "text", value: text.slice(last, m.index) });
    }
    if (marker in PAUSE_SEC) {
      tokens.push({ kind: "pause", durationSec: PAUSE_SEC[marker] });
    }
    // Non-pause markers (tone direction) are silently dropped.
    last = m.index! + marker.length;
  }
  if (last < text.length) {
    tokens.push({ kind: "text", value: text.slice(last) });
  }
  return tokens;
}

/**
 * Split a plain text run into chunks respecting punctuation + length.
 * No timing — caller assigns proportional time.
 */
export function splitTextToChunks(
  text: string,
  opts: PlainKaraokeOptions = {},
): string[] {
  const maxChars = opts.maxChars ?? 28;
  const softLimit = opts.softLimit ?? 16;

  const chunks: string[] = [];
  let current = "";

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = "";
  };

  for (const ch of Array.from(text)) {
    current += ch;
    const isHard = HARD_PUNCT.test(ch);
    const isSoft = SOFT_PUNCT.test(ch);
    const trimLen = current.trim().length;

    if (isHard) {
      flush();
    } else if (isSoft && trimLen >= softLimit) {
      flush();
    } else if (trimLen >= maxChars) {
      flush();
    }
  }
  flush();
  return chunks;
}

/**
 * Turn raw narration (with optional pause markers) into karaoke segments
 * whose timings sum to `totalDurationSec`. Pause markers contribute known
 * silence between segments; remaining time is proportional to char count.
 */
export function splitPlainToKaraoke(
  narration: string,
  totalDurationSec: number,
  opts: PlainKaraokeOptions = {},
): KaraokeSegment[] {
  const tokens = tokenize(narration);

  // First pass — all chunks from text tokens, with pauses accounted for
  type Item =
    | { kind: "chunk"; text: string }
    | { kind: "gap"; durationSec: number };
  const items: Item[] = [];
  let fixedPauseSec = 0;
  let totalChars = 0;

  for (const t of tokens) {
    if (t.kind === "pause") {
      items.push({ kind: "gap", durationSec: t.durationSec });
      fixedPauseSec += t.durationSec;
    } else {
      for (const chunk of splitTextToChunks(t.value, opts)) {
        items.push({ kind: "chunk", text: chunk });
        totalChars += chunk.length;
      }
    }
  }

  if (totalChars === 0) return [];

  const speechSec = Math.max(totalDurationSec - fixedPauseSec, 0);
  const segments: KaraokeSegment[] = [];
  let cursor = 0;

  for (const item of items) {
    if (item.kind === "gap") {
      cursor += item.durationSec;
    } else {
      const dur = (item.text.length / totalChars) * speechSec;
      const start = cursor;
      const end = cursor + dur;
      segments.push({
        text: item.text,
        words: [],
        start_sec: parseFloat(start.toFixed(3)),
        end_sec: parseFloat(end.toFixed(3)),
      });
      cursor = end;
    }
  }

  return segments;
}

import type { TimingEvent, KaraokeSegment } from "../types.js";

const BREAK_CHARS = /[。！？!?.]/;

export interface SegmentOptions {
  /** Hard cap on segment length. Default 28 (fits one 1920-px line at subtitle_size 48). */
  maxChars?: number;
  /** Soft threshold: past this, a breath-pause (≥ breathGapSec) will break. Default 16. */
  softLimit?: number;
  /** Gap between words counted as a breath pause. Default 0.25s. */
  breathGapSec?: number;
  /** Gap between words counted as a deliberate pause — always breaks. Default 0.5s. */
  longPauseSec?: number;
}

/**
 * Segment word-level timing events into karaoke lines that follow the narrator's
 * actual breathing rhythm. Breaks happen at (priority order):
 *   1. Hard limit (maxChars) — always break, even mid-phrase
 *   2. Long pause (gap ≥ longPauseSec) — deliberate silence or [pause] marker
 *   3. Punctuation (。！？!?.) — written sentence boundary
 *   4. Breath pause (gap ≥ breathGapSec) — but only past softLimit chars
 *
 * Accepts a number for maxChars (legacy) or an options object.
 */
export function segmentKaraoke(
  events: TimingEvent[],
  options: SegmentOptions | number = {},
): KaraokeSegment[] {
  if (events.length === 0) return [];
  const opts: Required<SegmentOptions> =
    typeof options === "number"
      ? { maxChars: options, softLimit: 16, breathGapSec: 0.25, longPauseSec: 0.5 }
      : {
          maxChars: options.maxChars ?? 28,
          softLimit: options.softLimit ?? 16,
          breathGapSec: options.breathGapSec ?? 0.25,
          longPauseSec: options.longPauseSec ?? 0.5,
        };

  const segments: KaraokeSegment[] = [];
  let current: TimingEvent[] = [];
  let charCount = 0;

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    current.push(event);
    charCount += event.word.length;

    const next = events[i + 1];
    const gapToNext = next
      ? next.offset_sec - (event.offset_sec + event.duration_sec)
      : 0;

    const isBreakPoint = BREAK_CHARS.test(event.word);
    const isOverLimit = charCount >= opts.maxChars;
    const isLongPause = next !== undefined && gapToNext >= opts.longPauseSec;
    const isBreathPause =
      next !== undefined &&
      gapToNext >= opts.breathGapSec &&
      charCount >= opts.softLimit;

    if (isOverLimit || isLongPause || isBreakPoint || isBreathPause) {
      segments.push(buildSegment(current));
      current = [];
      charCount = 0;
    }
  }
  if (current.length > 0) {
    segments.push(buildSegment(current));
  }
  return segments;
}

function buildSegment(words: TimingEvent[]): KaraokeSegment {
  const first = words[0];
  const last = words[words.length - 1];
  return {
    text: words.map((w) => w.word).join(""),
    words: [...words],
    start_sec: first.offset_sec,
    end_sec: last.offset_sec + last.duration_sec,
  };
}

/**
 * Sentence-end punctuation. Preferred break points — natural "換句" boundaries.
 */
const HARD_BREAKS_STR = "。！？!?.";
/**
 * Mid-sentence punctuation. Used as fallback ONLY when a clause is too long
 * to fit in maxChars without one of these. Prefer never to break here.
 */
const SOFT_BREAKS = "、，；：,;:";
/**
 * Whitespace — always safe as fallback break point, doesn't visually fragment text.
 */
const WS_BREAKS = " \t";

/**
 * Post-process karaoke segments so no single segment is wider than `maxChars`.
 * Necessary because Edge TTS often returns ONE VTT cue per sentence for
 * Chinese, so `segmentKaraoke` only sees one giant "word" event and can't
 * subdivide. Without this, long sentences render as 3–5-line walls of text.
 *
 * Strategy:
 *   1. Try splitting on soft punctuation (、，；,;) as natural breath points.
 *   2. If a sub-part is still too long (no soft breaks), hard-split by chars.
 *   3. Distribute timing proportionally across sub-segments. Sub-segments
 *      drop per-word timing (words=[]) since we can't split the timing further
 *      without word-level info from TTS.
 */
export function subdivideLongSegments(
  segments: KaraokeSegment[],
  maxChars = 26,
): KaraokeSegment[] {
  const result: KaraokeSegment[] = [];
  for (const seg of segments) {
    const text = seg.text;
    if (text.length <= maxChars) {
      result.push(seg);
      continue;
    }

    // Subdivide algorithm — Chinese reading-friendly:
    //   1. Sentence-end (。！？) → ALWAYS break here (natural 換句)
    //   2. Buffer exceeds maxChars without sentence break →
    //      a. back up to a comma / semicolon (mid-sentence pause)
    //      b. else back up to a space (Latin word boundary)
    //      c. else hard split (very rare — long Latin word at end)
    //   Goal: prefer breaking at natural reading pauses; never split inside
    //   an English word; cap each part at ~maxChars so it fits one line.
    const isLatin = (c: string) => /[A-Za-z0-9]/.test(c);
    const minChars = Math.max(6, Math.floor(maxChars / 3));
    const finalParts: string[] = [];
    let buffer = "";

    /** Look back from buffer.length for the latest acceptable break point.
     *  Priority: comma/semicolon > whitespace > start of last Latin run. */
    const findFallbackBreak = (): number => {
      // 1. Try last soft punctuation (comma, semicolon, colon)
      for (let i = buffer.length - 1; i >= minChars; i--) {
        if (SOFT_BREAKS.includes(buffer[i])) return i + 1;
      }
      // 2. Try last whitespace
      for (let i = buffer.length - 1; i >= minChars; i--) {
        if (WS_BREAKS.includes(buffer[i])) return i + 1;
      }
      // 3. Back up before current Latin run if we're inside one
      if (isLatin(buffer[buffer.length - 1])) {
        let i = buffer.length - 1;
        while (i > 0 && isLatin(buffer[i - 1])) i--;
        if (i >= minChars) return i;
      }
      // 4. Last resort — accept hard cut at buffer end
      return buffer.length;
    };

    for (const ch of text) {
      buffer += ch;

      // Sentence end → always break (even short — natural 換句)
      if (HARD_BREAKS_STR.includes(ch) && buffer.trim().length >= 2) {
        finalParts.push(buffer.trim());
        buffer = "";
        continue;
      }

      // Buffer too long → fall back to mid-sentence break point
      if (buffer.length >= maxChars) {
        const breakAt = findFallbackBreak();
        const head = buffer.slice(0, breakAt).trim();
        const tail = buffer.slice(breakAt);
        if (head) finalParts.push(head);
        buffer = tail;
      }
    }
    if (buffer.trim()) finalParts.push(buffer.trim());

    if (finalParts.length <= 1) {
      result.push(seg);
      continue;
    }

    // Distribute timing proportionally.
    const totalDur = seg.end_sec - seg.start_sec;
    const totalChars = finalParts.reduce((s, p) => s + p.length, 0) || 1;
    let cursorChars = 0;
    for (const part of finalParts) {
      const ratio = cursorChars / totalChars;
      const partRatio = part.length / totalChars;
      const start = seg.start_sec + ratio * totalDur;
      const end = seg.start_sec + (ratio + partRatio) * totalDur;
      result.push({
        text: part,
        words: [],
        start_sec: parseFloat(start.toFixed(3)),
        end_sec: parseFloat(end.toFixed(3)),
      });
      cursorChars += part.length;
    }
  }
  return result;
}

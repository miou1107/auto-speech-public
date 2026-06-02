/**
 * Estimate per-character timing from sentence-level VTT cues.
 * Edge TTS Chinese only provides SentenceBoundary, so we proportionally
 * distribute time across characters for karaoke effect.
 */
import type { TimingEvent, KaraokeSegment } from "../types.js";

interface VttCue {
  start_sec: number;
  end_sec: number;
  text: string;
}

export function parseVtt(vtt: string): VttCue[] {
  const cues: VttCue[] = [];
  const lines = vtt.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(
      /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/,
    );
    if (match) {
      const start = toSec(match[1], match[2], match[3], match[4]);
      const end = toSec(match[5], match[6], match[7], match[8]);
      const text = lines[i + 1]?.trim() ?? "";
      if (text) {
        cues.push({ start_sec: start, end_sec: end, text });
      }
    }
  }
  return cues;
}

function toSec(h: string, m: string, s: string, ms: string): number {
  return parseInt(h) * 3600 + parseInt(m) * 60 + parseInt(s) + parseInt(ms) / 1000;
}

/**
 * Split a sentence into ~maxChars groups, breaking at punctuation.
 * Then estimate per-word timing proportionally within each group.
 */
export function estimateKaraokeFromVtt(
  vtt: string,
  maxCharsPerSegment: number = 20,
): KaraokeSegment[] {
  const cues = parseVtt(vtt);
  const segments: KaraokeSegment[] = [];

  for (const cue of cues) {
    // Split text into words/chunks (Chinese: ~2-4 char groups)
    const chunks = splitChineseText(cue.text);
    const totalChars = chunks.reduce((s, c) => s + c.length, 0);
    const duration = cue.end_sec - cue.start_sec;

    // Proportionally assign timing
    let offset = cue.start_sec;
    let currentSegmentWords: TimingEvent[] = [];
    let currentSegmentChars = 0;

    for (const chunk of chunks) {
      const chunkDuration = (chunk.length / totalChars) * duration;
      currentSegmentWords.push({
        word: chunk,
        offset_sec: parseFloat(offset.toFixed(3)),
        duration_sec: parseFloat(chunkDuration.toFixed(3)),
      });
      currentSegmentChars += chunk.length;
      offset += chunkDuration;

      // Break segment at punctuation or max chars
      const isPunctuation = /[。！？!?,，;；]$/.test(chunk);
      if (isPunctuation || currentSegmentChars >= maxCharsPerSegment) {
        const first = currentSegmentWords[0];
        const last = currentSegmentWords[currentSegmentWords.length - 1];
        segments.push({
          text: currentSegmentWords.map((w) => w.word).join(""),
          words: currentSegmentWords,
          start_sec: first.offset_sec,
          end_sec: parseFloat((last.offset_sec + last.duration_sec).toFixed(3)),
        });
        currentSegmentWords = [];
        currentSegmentChars = 0;
      }
    }

    // Flush remaining
    if (currentSegmentWords.length > 0) {
      const first = currentSegmentWords[0];
      const last = currentSegmentWords[currentSegmentWords.length - 1];
      segments.push({
        text: currentSegmentWords.map((w) => w.word).join(""),
        words: currentSegmentWords,
        start_sec: first.offset_sec,
        end_sec: parseFloat((last.offset_sec + last.duration_sec).toFixed(3)),
      });
    }
  }

  return segments;
}

/**
 * Split Chinese text into 2-4 character groups,
 * keeping punctuation attached to the preceding group,
 * and keeping English words intact.
 */
function splitChineseText(text: string): string[] {
  const chunks: string[] = [];
  let current = "";

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const isEnglish = /[a-zA-Z0-9]/.test(char);
    const isPunctuation = /[。！？!?,，;；、：:「」『』（）()\s]/.test(char);

    if (isEnglish) {
      // Collect entire English word
      let word = char;
      while (i + 1 < text.length && /[a-zA-Z0-9]/.test(text[i + 1])) {
        word += text[++i];
      }
      // Attach trailing space
      if (i + 1 < text.length && text[i + 1] === " ") {
        word += text[++i];
      }
      if (current.length > 0) {
        chunks.push(current);
        current = "";
      }
      chunks.push(word);
    } else if (isPunctuation) {
      current += char;
      // Punctuation ends the current chunk
      if (current.length > 0) {
        chunks.push(current);
        current = "";
      }
    } else {
      // Chinese character
      current += char;
      if (current.length >= 2) {
        chunks.push(current);
        current = "";
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

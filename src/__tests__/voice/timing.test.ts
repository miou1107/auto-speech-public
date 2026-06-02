// src/__tests__/voice/timing.test.ts
import { describe, it, expect } from "vitest";
import { segmentKaraoke, subdivideLongSegments } from "../../voice/timing.js";
import type { TimingEvent, KaraokeSegment } from "../../types.js";

describe("segmentKaraoke", () => {
  it("segments words into karaoke groups (punctuation break)", () => {
    const events: TimingEvent[] = [
      { word: "歡迎", offset_sec: 0.0, duration_sec: 0.5 },
      { word: "來到", offset_sec: 0.5, duration_sec: 0.4 },
      { word: "Docker", offset_sec: 1.0, duration_sec: 0.6 },
      { word: "基礎", offset_sec: 1.7, duration_sec: 0.4 },
      { word: "教學。", offset_sec: 2.2, duration_sec: 0.5 },
      { word: "今天", offset_sec: 3.0, duration_sec: 0.4 },
      { word: "我們", offset_sec: 3.5, duration_sec: 0.3 },
      { word: "來", offset_sec: 3.9, duration_sec: 0.2 },
      { word: "學習", offset_sec: 4.2, duration_sec: 0.5 },
    ];
    const segments = segmentKaraoke(events);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    expect(segments[0].text).toContain("教學。");
    expect(segments[0].start_sec).toBe(0.0);
    expect(segments[1].words[0].word).toBe("今天");
  });

  it("handles empty events", () => {
    expect(segmentKaraoke([])).toHaveLength(0);
  });

  it("respects max character limit (hard cap)", () => {
    const events: TimingEvent[] = Array.from({ length: 20 }, (_, i) => ({
      word: "測試",
      offset_sec: i * 0.5,
      duration_sec: 0.4,
    }));
    const segments = segmentKaraoke(events, { maxChars: 15 });
    for (const seg of segments) {
      expect(seg.text.length).toBeLessThanOrEqual(20);
    }
  });

  it("breaks on long pause even when under char limit", () => {
    // Short utterance with a long pause in the middle — two natural segments
    const events: TimingEvent[] = [
      { word: "今天", offset_sec: 0.0, duration_sec: 0.4 },
      { word: "天氣", offset_sec: 0.4, duration_sec: 0.4 },
      // long pause (0.6s gap) — dramatic beat
      { word: "真好", offset_sec: 1.4, duration_sec: 0.4 },
    ];
    const segments = segmentKaraoke(events);
    expect(segments).toHaveLength(2);
    expect(segments[0].text).toBe("今天天氣");
    expect(segments[1].text).toBe("真好");
  });

  it("breaks on breath pause when past soft limit", () => {
    const events: TimingEvent[] = [
      { word: "這是", offset_sec: 0.0, duration_sec: 0.3 },
      { word: "一段", offset_sec: 0.3, duration_sec: 0.3 },
      { word: "中等", offset_sec: 0.6, duration_sec: 0.3 },
      { word: "長度", offset_sec: 0.9, duration_sec: 0.3 },
      { word: "的話", offset_sec: 1.2, duration_sec: 0.3 },
      { word: "語", offset_sec: 1.5, duration_sec: 0.2 },
      { word: "最後", offset_sec: 1.7, duration_sec: 0.3 },
      // 0.3s breath after 13 chars — breaks only when softLimit<=13
      { word: "結尾", offset_sec: 2.3, duration_sec: 0.3 },
    ];
    const segments = segmentKaraoke(events, { softLimit: 12 });
    expect(segments.length).toBeGreaterThanOrEqual(2);
    expect(segments[0].text).toBe("這是一段中等長度的話語最後");
  });

  it("does NOT break on breath pause when still under soft limit", () => {
    const events: TimingEvent[] = [
      { word: "你好", offset_sec: 0.0, duration_sec: 0.3 },
      // 0.3s breath at only 4 chars — too short to split
      { word: "世界", offset_sec: 0.6, duration_sec: 0.3 },
      { word: "再見", offset_sec: 0.9, duration_sec: 0.3 },
    ];
    const segments = segmentKaraoke(events);
    expect(segments).toHaveLength(1);
    expect(segments[0].text).toBe("你好世界再見");
  });

  it("does NOT break when gap is small (continuous speech)", () => {
    const events: TimingEvent[] = Array.from({ length: 10 }, (_, i) => ({
      word: "字",
      offset_sec: i * 0.2,
      duration_sec: 0.2, // zero gap
    }));
    const segments = segmentKaraoke(events);
    expect(segments).toHaveLength(1);
  });
});

describe("subdivideLongSegments", () => {
  it("leaves short segments untouched", () => {
    const segs: KaraokeSegment[] = [
      { text: "短句子。", words: [], start_sec: 0, end_sec: 2 },
    ];
    const out = subdivideLongSegments(segs, 26);
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe("短句子。");
  });

  it("splits a long segment on soft punctuation", () => {
    // 60 chars, breaks available at 、 and ，
    const segs: KaraokeSegment[] = [
      {
        text: "中價位派是 BuildSOM、價格大概是 Ahrefs 的三分之一，但功能對中小企業夠用，含繁體中文 NLP 監測 LLM",
        words: [],
        start_sec: 0,
        end_sec: 10,
      },
    ];
    const out = subdivideLongSegments(segs, 26);
    expect(out.length).toBeGreaterThan(1);
    for (const s of out) {
      expect(s.text.length).toBeLessThanOrEqual(34); // ≤ 1.3 × 26 soft cap
    }
    // Timing covers the full original window without gaps
    expect(out[0].start_sec).toBe(0);
    expect(out[out.length - 1].end_sec).toBeCloseTo(10, 1);
  });

  it("hard-splits when there are no soft punctuation breaks", () => {
    const text = "一".repeat(100); // 100 chars, no breaks at all
    const segs: KaraokeSegment[] = [
      { text, words: [], start_sec: 0, end_sec: 10 },
    ];
    const out = subdivideLongSegments(segs, 20);
    expect(out.length).toBeGreaterThanOrEqual(4);
    for (const s of out) {
      expect(s.text.length).toBeLessThanOrEqual(20);
    }
  });

  it("prefers sentence-end (。！？) over commas — short clauses joined by commas stay together", () => {
    // Short comma-separated clauses (each clause < maxChars) should NOT
    // be aggressively split at every comma. They should stay together as
    // one segment up to the sentence end (。).
    const segs: KaraokeSegment[] = [
      {
        text: "AI 改寫一切，搜尋失效。",  // 12 chars, well under maxChars=18
        words: [],
        start_sec: 0,
        end_sec: 3,
      },
    ];
    const out = subdivideLongSegments(segs, 18);
    // Should stay as ONE segment (sentence-end break only, comma ignored)
    expect(out).toHaveLength(1);
    expect(out[0].text).toContain("AI 改寫一切，搜尋失效");
  });

  it("falls back to comma break only when a single clause exceeds maxChars", () => {
    // 25-char run with comma at pos 14. maxChars=18 → buffer overflows
    // before sentence end, comma fallback kicks in to break at pos 14.
    const segs: KaraokeSegment[] = [
      {
        text: "中價位的選項是 BuildSOM，價格大概只要三分之一",
        words: [],
        start_sec: 0,
        end_sec: 4,
      },
    ];
    const out = subdivideLongSegments(segs, 18);
    expect(out.length).toBeGreaterThan(1);
    // First part ends with comma (the natural fallback break)
    expect(out[0].text.endsWith("，") || out[0].text.endsWith(",")).toBe(true);
  });

  it("backs up to Latin word boundary instead of splitting mid-word", () => {
    // 25 chars CJK+Latin, no soft punctuation. With maxChars=18 a naive
    // hard-split at pos 18 would land inside "Google" → "Goog|le".
    // The smart back-up should split before "Google" so word stays whole.
    const segs: KaraokeSegment[] = [
      {
        text: "前面講了很多 但是 Google 的策略",
        words: [],
        start_sec: 0,
        end_sec: 5,
      },
    ];
    const out = subdivideLongSegments(segs, 18);
    for (const s of out) {
      // No part should contain a Latin fragment like "Goo" or "gle" — both
      // would mean "Google" was sliced.
      expect(s.text).not.toMatch(/\bGoo\b|\bgle\b|\bgl\b/);
    }
  });

  it("strict cap: no part exceeds maxChars even with sparse punctuation", () => {
    // 22-char segment with punctuation early (、 at pos 8) and late (，at pos 21).
    // Real-world example from Edge TTS Chinese narration.
    const segs: KaraokeSegment[] = [
      {
        text: "以前做 SEO、拚命衝 Google 排名，",
        words: [],
        start_sec: 0,
        end_sec: 5,
      },
    ];
    const out = subdivideLongSegments(segs, 18);
    expect(out.length).toBeGreaterThan(1);
    for (const s of out) {
      expect(s.text.length).toBeLessThanOrEqual(18);
    }
  });
});

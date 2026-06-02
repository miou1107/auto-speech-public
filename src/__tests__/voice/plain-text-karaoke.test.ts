import { describe, it, expect } from "vitest";
import {
  splitTextToChunks,
  splitPlainToKaraoke,
} from "../../voice/plain-text-karaoke.js";

describe("splitTextToChunks", () => {
  it("splits on hard punctuation always", () => {
    const chunks = splitTextToChunks("你好。世界。");
    expect(chunks).toEqual(["你好。", "世界。"]);
  });

  it("splits on soft punctuation only past soft limit", () => {
    // Below softLimit(12) the comma is ignored; past it, next comma breaks
    const chunks = splitTextToChunks(
      "短句，沒事。這句比較長一點，到這裡就該斷了，好。",
      { softLimit: 12, maxChars: 30 },
    );
    expect(chunks[0]).toBe("短句，沒事。");
    // "這句比較長一點，" is 8 chars, then "到這裡就該斷了，" makes 16 → break
    expect(chunks.some((c) => c.length <= 22)).toBe(true);
    expect(chunks.every((c) => c.length <= 22)).toBe(true);
  });

  it("hard-caps at maxChars even without punctuation", () => {
    const text = "甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥";
    const chunks = splitTextToChunks(text, { maxChars: 10, softLimit: 5 });
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(10);
    }
  });

  it("no empty chunks", () => {
    const chunks = splitTextToChunks("。。。你好。");
    for (const c of chunks) {
      expect(c.length).toBeGreaterThan(0);
    }
  });
});

describe("splitPlainToKaraoke", () => {
  it("produces segments that each fit the max-char cap", () => {
    const narration =
      "從 2026 行銷藍圖的四層架構，到 DaaS 資料平台的雙層 ETL 管線；從行銷管理平台的九個模組，到那個最後主動給你行動建議的 AI 助理。這是一套完整的系統，不是幾個零散工具的拼湊。";
    const segs = splitPlainToKaraoke(narration, 20, { maxChars: 22, softLimit: 12 });
    expect(segs.length).toBeGreaterThan(3);
    for (const s of segs) {
      expect(s.text.length).toBeLessThanOrEqual(22);
    }
  });

  it("pause markers create gaps between segments", () => {
    // Two chunks separated by a [pause:long] (0.4s)
    const segs = splitPlainToKaraoke("今天真好。[pause:long]明天更好。", 10);
    expect(segs).toHaveLength(2);
    // Gap between seg1.end and seg2.start should be approximately 0.4s
    const gap = segs[1].start_sec - segs[0].end_sec;
    expect(gap).toBeCloseTo(0.4, 2);
  });

  it("soft pause markers create tiny gaps", () => {
    const segs = splitPlainToKaraoke("句一。[pause:soft]句二。", 5);
    expect(segs).toHaveLength(2);
    const gap = segs[1].start_sec - segs[0].end_sec;
    expect(gap).toBeCloseTo(0.05, 2);
  });

  it("preserves total duration", () => {
    const segs = splitPlainToKaraoke(
      "前段。[pause]中段，比較長一點。[pause:long]後段結束。",
      10,
    );
    const lastEnd = segs[segs.length - 1].end_sec;
    expect(lastEnd).toBeCloseTo(10, 1);
  });

  it("handles empty/whitespace narration", () => {
    expect(splitPlainToKaraoke("", 5)).toEqual([]);
    expect(splitPlainToKaraoke("   ", 5)).toEqual([]);
  });

  it("strips tone-direction markers from subtitle text", () => {
    const segs = splitPlainToKaraoke(
      "[warm]你好，世界。[/warm][emphasis]再見。[/emphasis]",
      5,
    );
    for (const s of segs) {
      expect(s.text).not.toMatch(/\[/);
      expect(s.text).not.toMatch(/\]/);
    }
    const joined = segs.map((s) => s.text).join("");
    expect(joined).toBe("你好，世界。再見。");
  });

  it("still honors pause markers while stripping tone markers", () => {
    const segs = splitPlainToKaraoke(
      "[bright]前段。[/bright][pause:long]後段。",
      10,
    );
    expect(segs).toHaveLength(2);
    expect(segs[0].text).toBe("前段。");
    expect(segs[1].text).toBe("後段。");
    const gap = segs[1].start_sec - segs[0].end_sec;
    expect(gap).toBeCloseTo(0.4, 2);
  });
});

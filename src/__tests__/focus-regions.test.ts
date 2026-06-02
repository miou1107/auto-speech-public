import { describe, it, expect } from "vitest";
import {
  validateFocusRegions,
  loadFocusOverride,
  parseGeminiFocusResponse,
  buildFocusPrompt,
  compactTimings,
  MAX_TIMING_WORDS,
  MAX_PROMPT_BYTES,
} from "../designer/focus-regions.js";
import type { FocusRegion } from "../types.js";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("validateFocusRegions", () => {
  it("accepts valid regions", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1.0, end_sec: 3.0, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toEqual(regions);
    expect(result.warnings).toEqual([]);
  });

  it("drops region with bbox out of [0,1]", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.8, y: 0.1, w: 0.5, h: 0.3 } }, // x+w > 1
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
    expect(result.warnings[0]).toMatch(/bbox/);
  });

  it("drops region with bbox too small", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.05, h: 0.05 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
  });

  it("drops region extending past scene duration", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 12, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
  });

  it("drops second of two overlapping regions", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 5, bbox: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } },
      { start_sec: 4, end_sec: 7, bbox: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0].start_sec).toBe(1);
    expect(result.warnings.some((w) => w.includes("overlap"))).toBe(true);
  });

  it("ALLOWS adjacent regions (end_sec === next.start_sec is not overlap)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 5, bbox: { x: 0.05, y: 0.1, w: 0.3, h: 0.3 } },
      { start_sec: 5, end_sec: 9, bbox: { x: 0.55, y: 0.1, w: 0.3, h: 0.3 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(2);
    expect(result.warnings.some((w) => w.includes("overlap"))).toBe(false);
  });

  it("drops region with NaN in bbox (Round 4 finding #1)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: NaN, y: 0.1, w: 0.5, h: 0.3 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
    expect(result.warnings[0]).toMatch(/non-finite/i);
  });

  it("drops region with Infinity in start_sec", () => {
    const regions: FocusRegion[] = [
      { start_sec: Infinity, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 } },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
  });

  it("drops region with -Infinity padding", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, padding: -Infinity },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
  });

  // Round 6 finding #1: transition_sec must be positive and bounded
  it("drops region with transition_sec === 0 (would divide by zero)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, transition_sec: 0 },
    ];
    const result = validateFocusRegions(regions, { sceneDurationSec: 10 });
    expect(result.valid).toHaveLength(0);
    expect(result.warnings[0]).toMatch(/transition/);
  });

  it("drops region with negative transition_sec", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, transition_sec: -0.5 },
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(0);
  });

  it("drops region with transition_sec > MAX_TRANSITION_SEC (2.0)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 8, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, transition_sec: 5.0 },
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(0);
  });

  it("drops region with transition_sec longer than the region itself", () => {
    const regions: FocusRegion[] = [
      // Region is 1s long; transition can't exceed that
      { start_sec: 2, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, transition_sec: 1.5 },
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(0);
  });

  it("accepts region with transition_sec at the lower bound (0.05s)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, transition_sec: 0.05 },
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(1);
  });

  // Round 7 finding #1: default transition must also be validated against region duration
  it("drops short region (0.55s) where the DEFAULT 0.6s transition would exceed it", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 1.55, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 } }, // no transition_sec → default 0.6s > 0.55s
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(0);
  });

  it("accepts region of 1.0s with default transition (0.6s)", () => {
    const regions: FocusRegion[] = [
      { start_sec: 1, end_sec: 2, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 } },
    ];
    expect(validateFocusRegions(regions, { sceneDurationSec: 10 }).valid).toHaveLength(1);
  });
});

describe("loadFocusOverride — fail-closed semantics", () => {
  it("returns kind=loaded for valid override file", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_05.json"), JSON.stringify({
      scene_number: 5,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
    }));
    const result = loadFocusOverride(dir, 5, 10);
    expect(result.kind).toBe("loaded");
    if (result.kind === "loaded") {
      expect(result.regions).toHaveLength(1);
    }
    rmSync(dir, { recursive: true });
  });

  it("returns kind=missing when file does not exist (caller may fall back to AI)", () => {
    const result = loadFocusOverride("/nonexistent/path", 99, 10);
    expect(result.kind).toBe("missing");
  });

  it("returns kind=invalid when JSON malformed (caller MUST NOT fall back to AI)", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_06.json"), "{ not valid json");
    const result = loadFocusOverride(dir, 6, 10);
    expect(result.kind).toBe("invalid");
    if (result.kind === "invalid") {
      expect(result.reason).toBeTruthy();
    }
    rmSync(dir, { recursive: true });
  });

  it("returns kind=invalid when schema validation fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_07.json"), JSON.stringify({
      scene_number: 7,
      regions: [{ start_sec: "not a number", end_sec: 3, bbox: {} }],
    }));
    const result = loadFocusOverride(dir, 7, 10);
    expect(result.kind).toBe("invalid");
    rmSync(dir, { recursive: true });
  });

  // Round 5 finding #1: override must run semantic validation, not just schema parse.
  it("returns kind=invalid when bbox is out of range (semantic check)", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_08.json"), JSON.stringify({
      scene_number: 8,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.9, y: 0.1, w: 0.5, h: 0.5 } }],
    }));
    const result = loadFocusOverride(dir, 8, 10);
    expect(result.kind).toBe("invalid");
    rmSync(dir, { recursive: true });
  });

  it("returns kind=invalid when bbox too small", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_09.json"), JSON.stringify({
      scene_number: 9,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.4, y: 0.4, w: 0.05, h: 0.05 } }],
    }));
    const result = loadFocusOverride(dir, 9, 10);
    expect(result.kind).toBe("invalid");
    rmSync(dir, { recursive: true });
  });

  it("returns kind=invalid when region extends past scene duration", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_10.json"), JSON.stringify({
      scene_number: 10,
      regions: [{ start_sec: 1, end_sec: 12, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
    }));
    const result = loadFocusOverride(dir, 10, 10);
    expect(result.kind).toBe("invalid");
    rmSync(dir, { recursive: true });
  });

  it("returns kind=invalid when regions overlap", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_11.json"), JSON.stringify({
      scene_number: 11,
      regions: [
        { start_sec: 1, end_sec: 5, bbox: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } },
        { start_sec: 4, end_sec: 7, bbox: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 } },
      ],
    }));
    const result = loadFocusOverride(dir, 11, 10);
    expect(result.kind).toBe("invalid");
    rmSync(dir, { recursive: true });
  });

  it("returns kind=invalid when scene_number mismatches the file path", () => {
    const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
    writeFileSync(join(dir, "scene_12.json"), JSON.stringify({
      scene_number: 999,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
    }));
    const result = loadFocusOverride(dir, 12, 10);
    expect(result.kind).toBe("invalid");
    if (result.kind === "invalid") {
      expect(result.reason).toMatch(/scene_number/);
    }
    rmSync(dir, { recursive: true });
  });
});

describe("parseGeminiFocusResponse", () => {
  it("parses valid JSON array with markdown fence (object bbox)", () => {
    const text = '```json\n[{"start_sec":1.0,"end_sec":3.0,"bbox":{"x":0.1,"y":0.1,"w":0.5,"h":0.5},"label":"test"}]\n```';
    const result = parseGeminiFocusResponse(text);
    expect(result).toHaveLength(1);
    expect(result![0].label).toBe("test");
  });

  it("returns empty array for empty response", () => {
    expect(parseGeminiFocusResponse("[]")).toEqual([]);
  });

  it("returns null for malformed", () => {
    expect(parseGeminiFocusResponse("hello world not json")).toBeNull();
  });

  // v2.8.1 finding: Gemini Flash often returns bbox as [x1,y1,x2,y2] corner array
  // instead of {x,y,w,h} object. Parser must accept both and normalize to {x,y,w,h}.
  it("parses bbox array form [x1, y1, x2, y2] as xyxy and converts to xywh", () => {
    const text = '[{"start_sec":1.0,"end_sec":3.0,"bbox":[0.1, 0.2, 0.6, 0.7],"label":"col"}]';
    const result = parseGeminiFocusResponse(text);
    expect(result).toHaveLength(1);
    expect(result![0].bbox.x).toBeCloseTo(0.1, 5);
    expect(result![0].bbox.y).toBeCloseTo(0.2, 5);
    expect(result![0].bbox.w).toBeCloseTo(0.5, 5);
    expect(result![0].bbox.h).toBeCloseTo(0.5, 5);
  });

  it("parses real Gemini Flash IDE-columns output (3 array bboxes)", () => {
    const text = `\`\`\`json
[
  {"start_sec":3.117,"end_sec":9.508,"bbox":[0.043, 0.334, 0.354, 0.781]},
  {"start_sec":12.625,"end_sec":28.679,"bbox":[0.345, 0.333, 0.655, 0.782]},
  {"start_sec":28.679,"end_sec":62.5,"bbox":[0.647, 0.333, 0.958, 0.783]}
]
\`\`\``;
    const result = parseGeminiFocusResponse(text);
    expect(result).toHaveLength(3);
    expect(result![0].bbox.w).toBeCloseTo(0.311, 3);
    expect(result![1].bbox.x).toBeCloseTo(0.345, 3);
    expect(result![2].bbox.x + result![2].bbox.w).toBeCloseTo(0.958, 3);
  });

  it("rejects array bbox where x2 <= x1 (negative width)", () => {
    const text = '[{"start_sec":1.0,"end_sec":3.0,"bbox":[0.5, 0.5, 0.3, 0.7]}]';
    const result = parseGeminiFocusResponse(text);
    // Either returns null OR returns the entry with the invalid bbox dropped/empty
    expect(result === null || result.length === 0).toBe(true);
  });

  it("rejects array bbox of wrong length", () => {
    const text = '[{"start_sec":1.0,"end_sec":3.0,"bbox":[0.1, 0.2, 0.3]}]';
    const result = parseGeminiFocusResponse(text);
    expect(result === null || result.length === 0).toBe(true);
  });
});

describe("compactTimings", () => {
  it("returns array unchanged when under MAX_TIMING_WORDS", () => {
    const t = Array.from({ length: 50 }, (_, i) => ({
      word: `w${i}`, offset_sec: i * 0.1, duration_sec: 0.1,
    }));
    expect(compactTimings(t)).toHaveLength(50);
  });

  it("samples down to MAX_TIMING_WORDS when over limit", () => {
    const t = Array.from({ length: 600 }, (_, i) => ({
      word: `w${i}`, offset_sec: i * 0.1, duration_sec: 0.1,
    }));
    const result = compactTimings(t);
    expect(result.length).toBeLessThanOrEqual(MAX_TIMING_WORDS);
    expect(result.length).toBeGreaterThan(0);
  });

  it("preserves first and last word boundaries when compacting", () => {
    const t = Array.from({ length: 600 }, (_, i) => ({
      word: `w${i}`, offset_sec: i * 0.1, duration_sec: 0.1,
    }));
    const result = compactTimings(t);
    expect(result[0].word).toBe("w0");
    expect(result[result.length - 1].word).toBe("w599");
  });
});

describe("buildFocusPrompt", () => {
  it("includes word-level timing JSON in the prompt body", () => {
    const prompt = buildFocusPrompt({
      narration: "Claude Pro 月費 17 鎂",
      durationSec: 12,
      timings: [
        { word: "Claude", offset_sec: 0.5, duration_sec: 0.4 },
        { word: "Pro", offset_sec: 0.9, duration_sec: 0.3 },
      ],
    });
    expect(prompt).toContain('"word": "Claude"');
    expect(prompt).toContain('"offset_sec": 0.5');
    expect(prompt).toContain("Scene duration: 12");
    expect(prompt).toContain("Claude Pro 月費 17 鎂");
  });

  it("throws if timings is empty", () => {
    expect(() =>
      buildFocusPrompt({ narration: "x", durationSec: 10, timings: [] }),
    ).toThrow(/timing/i);
  });

  it("throws if narration is empty", () => {
    expect(() =>
      buildFocusPrompt({
        narration: "", durationSec: 10,
        timings: [{ word: "x", offset_sec: 0, duration_sec: 1 }],
      }),
    ).toThrow(/narration/i);
  });

  it("compacts timings array when over MAX_TIMING_WORDS", () => {
    const longT = Array.from({ length: 600 }, (_, i) => ({
      word: `w${i}`, offset_sec: i * 0.1, duration_sec: 0.1,
    }));
    const prompt = buildFocusPrompt({ narration: "test", durationSec: 60, timings: longT });
    // Expect compacted JSON, not all 600 entries — stride sampling drops most
    expect(prompt!.split('"word"').length - 1).toBeLessThanOrEqual(MAX_TIMING_WORDS);
  });

  it("returns null when prompt would exceed MAX_PROMPT_BYTES even after compaction", () => {
    // Build a pathological narration that's massive
    const massiveNarration = "x".repeat(MAX_PROMPT_BYTES + 1000);
    const result = buildFocusPrompt({
      narration: massiveNarration,
      durationSec: 60,
      timings: [{ word: "x", offset_sec: 0, duration_sec: 1 }],
      strict: true,
    });
    expect(result).toBeNull();
  });
});

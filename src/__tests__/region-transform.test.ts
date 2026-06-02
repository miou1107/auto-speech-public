import { describe, it, expect } from "vitest";
import { computeFocusTransform, padBboxEdgeClamped, gateFocusRegions } from "../editor/region-transform.js";

const SQUARE_VIEWPORT = { width: 1920, height: 1080 };
const SQUARE_IMAGE = { width: 1920, height: 1080 };

describe("computeFocusTransform — overview state (no regions)", () => {
  it("at 10% of scene with kenBurnsScale 1.05, returns ~1.005 + center origin", () => {
    const result = computeFocusTransform({
      frame: 30,
      fps: 30,
      durationInFrames: 300,
      regions: [],
      kenBurnsScale: 1.05,
      viewport: SQUARE_VIEWPORT,
      image: SQUARE_IMAGE,
    });
    expect(result.scale).toBeCloseTo(1.005, 2);
    expect(result.originX).toBe(0.5);
    expect(result.originY).toBe(0.5);
  });

  it("at end of scene returns kenBurnsScale endpoint", () => {
    const result = computeFocusTransform({
      frame: 300,
      fps: 30,
      durationInFrames: 300,
      regions: [],
      kenBurnsScale: 1.08,
      viewport: SQUARE_VIEWPORT,
      image: SQUARE_IMAGE,
    });
    expect(result.scale).toBeCloseTo(1.08, 2);
  });
});

describe("padBboxEdgeClamped", () => {
  it("clamps right edge: bbox at x=0.9 w=0.1 padded by 0.08 stays inside", () => {
    const padded = padBboxEdgeClamped({ x: 0.9, y: 0.4, w: 0.1, h: 0.2 }, 0.08);
    expect(padded.x).toBeCloseTo(0.82, 3);
    expect(padded.x + padded.w).toBeLessThanOrEqual(1.0);
    expect(padded.x + padded.w).toBeCloseTo(1.0, 3);
  });

  it("clamps bottom edge: bbox at y=0.85 h=0.15 padded stays inside", () => {
    const padded = padBboxEdgeClamped({ x: 0.4, y: 0.85, w: 0.2, h: 0.15 }, 0.08);
    expect(padded.y + padded.h).toBeLessThanOrEqual(1.0);
    expect(padded.y + padded.h).toBeCloseTo(1.0, 3);
  });

  it("clamps left edge: bbox at x=0 padded does not go negative", () => {
    const padded = padBboxEdgeClamped({ x: 0.0, y: 0.3, w: 0.3, h: 0.3 }, 0.08);
    expect(padded.x).toBe(0);
    expect(padded.w).toBeCloseTo(0.38, 3);
  });

  it("clamps top edge: bbox at y=0 padded does not go negative", () => {
    const padded = padBboxEdgeClamped({ x: 0.3, y: 0.0, w: 0.3, h: 0.3 }, 0.08);
    expect(padded.y).toBe(0);
    expect(padded.h).toBeCloseTo(0.38, 3);
  });

  it("corner case: bbox in bottom-right corner stays inside", () => {
    const padded = padBboxEdgeClamped({ x: 0.85, y: 0.85, w: 0.15, h: 0.15 }, 0.08);
    expect(padded.x + padded.w).toBeLessThanOrEqual(1.0);
    expect(padded.y + padded.h).toBeLessThanOrEqual(1.0);
  });

  it("midspace bbox padded uniformly", () => {
    const padded = padBboxEdgeClamped({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, 0.08);
    expect(padded.x).toBeCloseTo(0.32, 3);
    expect(padded.y).toBeCloseTo(0.32, 3);
    expect(padded.w).toBeCloseTo(0.36, 3);
    expect(padded.h).toBeCloseTo(0.36, 3);
  });
});

describe("computeFocusTransform — aspect-aware region zoom", () => {
  const region = [{
    start_sec: 2.0, end_sec: 5.0,
    bbox: { x: 0.10, y: 0.20, w: 0.30, h: 0.40 },
  }];

  it("1920x1080 image in 1920x1080 viewport (no letterbox)", () => {
    const r = computeFocusTransform({
      frame: 105, fps: 30, durationInFrames: 300, regions: region,
      kenBurnsScale: 1.0,
      viewport: { width: 1920, height: 1080 },
      image: { width: 1920, height: 1080 },
    });
    // padded bbox: x=0.02, y=0.12, w=0.46, h=0.56
    // rendered = 1920x1080, no offset
    // padded center = (0.25, 0.40); originX/Y match (no offset)
    expect(r.originX).toBeCloseTo(0.25, 2);
    expect(r.originY).toBeCloseTo(0.40, 2);
    // scaleX = 1920/(0.46*1920) = 1/0.46 ≈ 2.174
    // scaleY = 1080/(0.56*1080) = 1/0.56 ≈ 1.786
    // min = 1.786, clamped within [1, 4]
    expect(r.scale).toBeCloseTo(1.786, 2);
  });

  it("1024x768 image (4:3) in 1920x1080 viewport (16:9) → vertical letterbox absent, horizontal letterbox present", () => {
    // imageAspect = 1.333, viewportAspect = 1.778 → image fits viewport HEIGHT, h-letterboxed
    // renderedH = 1080, renderedW = 1080 * 1.333 = 1440
    // offsetX = (1920 - 1440) / 2 = 240
    const r = computeFocusTransform({
      frame: 105, fps: 30, durationInFrames: 300, regions: region,
      kenBurnsScale: 1.0,
      viewport: { width: 1920, height: 1080 },
      image: { width: 1024, height: 768 },
    });
    // padded center cx=0.25 cy=0.40
    // elementCenterX = 240 + 0.25 * 1440 = 240 + 360 = 600
    // originX = 600/1920 = 0.3125
    expect(r.originX).toBeCloseTo(0.3125, 3);
    // elementCenterY = 0 + 0.40 * 1080 = 432; originY = 432/1080 = 0.4
    expect(r.originY).toBeCloseTo(0.4, 3);
    // scaleX = 1920 / (0.46 * 1440) = 1920 / 662.4 ≈ 2.899
    // scaleY = 1080 / (0.56 * 1080) ≈ 1.786
    // min = 1.786
    expect(r.scale).toBeCloseTo(1.786, 2);
  });

  it("1920x1080 image in 1080x1920 viewport (portrait) → vertical letterbox", () => {
    // imageAspect = 1.778, viewportAspect = 0.5625 → image wider, fits viewport WIDTH
    // renderedW = 1080, renderedH = 1080 / 1.778 = 607.5
    // offsetY = (1920 - 607.5) / 2 = 656.25
    const r = computeFocusTransform({
      frame: 105, fps: 30, durationInFrames: 300, regions: region,
      kenBurnsScale: 1.0,
      viewport: { width: 1080, height: 1920 },
      image: { width: 1920, height: 1080 },
    });
    // padded center cx=0.25 cy=0.40
    // elementCenterX = 0 + 0.25 * 1080 = 270; originX = 270/1080 = 0.25
    expect(r.originX).toBeCloseTo(0.25, 3);
    // elementCenterY = 656.25 + 0.40 * 607.5 = 656.25 + 243 = 899.25; originY = 899.25/1920 ≈ 0.468
    expect(r.originY).toBeCloseTo(0.468, 2);
  });
});

describe("computeFocusTransform — clamp + multi-region behavior", () => {
  const sq = { width: 1920, height: 1080 };

  it("clamps zoom to MAX_ZOOM (4x) for very small bbox", () => {
    const tiny = [{ start_sec: 1, end_sec: 4, bbox: { x: 0.45, y: 0.45, w: 0.05, h: 0.05 } }];
    const r = computeFocusTransform({
      frame: 75, fps: 30, durationInFrames: 300, regions: tiny,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.scale).toBeLessThanOrEqual(4.0);
    expect(r.scale).toBeGreaterThan(3.9);
  });

  it("two non-overlapping regions: at 2s zooms to first", () => {
    const regions = [
      { start_sec: 1.0, end_sec: 3.0, bbox: { x: 0.05, y: 0.1, w: 0.35, h: 0.35 } },
      { start_sec: 4.0, end_sec: 6.0, bbox: { x: 0.6, y: 0.6, w: 0.35, h: 0.35 } },
    ];
    const r = computeFocusTransform({
      frame: 60, fps: 30, durationInFrames: 240, regions,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.originX).toBeLessThan(0.4);
  });

  it("two non-overlapping regions: at 3.5s (between) is at overview", () => {
    const regions = [
      { start_sec: 1.0, end_sec: 3.0, bbox: { x: 0.05, y: 0.1, w: 0.35, h: 0.35 } },
      { start_sec: 4.0, end_sec: 6.0, bbox: { x: 0.6, y: 0.6, w: 0.35, h: 0.35 } },
    ];
    const r = computeFocusTransform({
      frame: 105, fps: 30, durationInFrames: 240, regions,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.scale).toBeCloseTo(1.0, 2);
    expect(r.originX).toBeCloseTo(0.5, 2);
  });
});

describe("computeFocusTransform — out-of-range frame is clamped (Round 4 finding #2)", () => {
  const sq = { width: 1920, height: 1080 };

  it("frame < 0 returns scale within [1, kenBurnsScale]", () => {
    const r = computeFocusTransform({
      frame: -30, fps: 30, durationInFrames: 300, regions: [],
      kenBurnsScale: 1.08, viewport: sq, image: sq,
    });
    expect(r.scale).toBeGreaterThanOrEqual(1.0);
    expect(r.scale).toBeLessThanOrEqual(1.08);
    expect(Number.isFinite(r.scale)).toBe(true);
  });

  it("frame > durationInFrames returns scale within [1, kenBurnsScale]", () => {
    const r = computeFocusTransform({
      frame: 9999, fps: 30, durationInFrames: 300, regions: [],
      kenBurnsScale: 1.08, viewport: sq, image: sq,
    });
    expect(r.scale).toBeGreaterThanOrEqual(1.0);
    expect(r.scale).toBeLessThanOrEqual(1.08);
    expect(Number.isFinite(r.scale)).toBe(true);
  });

  it("durationInFrames === 0 returns finite scale (no division by zero)", () => {
    const r = computeFocusTransform({
      frame: 5, fps: 30, durationInFrames: 0, regions: [],
      kenBurnsScale: 1.08, viewport: sq, image: sq,
    });
    expect(Number.isFinite(r.scale)).toBe(true);
    expect(r.scale).toBe(1.0);
  });

  it("with regions and frame < 0, returns finite values without crashing", () => {
    const r = computeFocusTransform({
      frame: -10, fps: 30, durationInFrames: 300,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(Number.isFinite(r.scale)).toBe(true);
    expect(Number.isFinite(r.originX)).toBe(true);
    expect(Number.isFinite(r.originY)).toBe(true);
  });

  // Round 7 finding #2: defense-in-depth — region path should never emit NaN even if gate is bypassed
  it("with regions and zero image dims, returns finite overview (defense-in-depth)", () => {
    const r = computeFocusTransform({
      frame: 60, fps: 30, durationInFrames: 300,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
      kenBurnsScale: 1.0,
      viewport: sq, image: { width: 0, height: 0 }, // bypassing gate
    });
    expect(Number.isFinite(r.scale)).toBe(true);
    expect(Number.isFinite(r.originX)).toBe(true);
    expect(Number.isFinite(r.originY)).toBe(true);
    // Should fall back to overview center
    expect(r.originX).toBe(0.5);
  });

  it("with regions and fps=0, returns finite overview", () => {
    const r = computeFocusTransform({
      frame: 0, fps: 0, durationInFrames: 0,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(Number.isFinite(r.scale)).toBe(true);
  });

  it("with regions and NaN viewport.width, returns finite overview", () => {
    const r = computeFocusTransform({
      frame: 60, fps: 30, durationInFrames: 300,
      regions: [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }],
      kenBurnsScale: 1.0,
      viewport: { width: NaN, height: 1080 }, image: sq,
    });
    expect(Number.isFinite(r.scale)).toBe(true);
  });
});

describe("computeFocusTransform — adjacent regions transition directly A→B (Codex round 3)", () => {
  const sq = { width: 1920, height: 1080 };
  // Two regions sharing an exact boundary at t=5s. With default transition_sec=0.6,
  // half-transition = 0.3s. At t=5.0 (the boundary), naive math would zoom to overview;
  // segment-based math should be exactly midway between region A state and region B state.
  const adjacent = [
    { start_sec: 2.0, end_sec: 5.0, bbox: { x: 0.05, y: 0.20, w: 0.35, h: 0.55 } },
    { start_sec: 5.0, end_sec: 8.0, bbox: { x: 0.55, y: 0.20, w: 0.35, h: 0.55 } },
  ];

  it("at boundary t=5s, transitions DIRECTLY A→B (origin midway, NOT through overview)", () => {
    const r = computeFocusTransform({
      frame: 150, fps: 30, durationInFrames: 300, regions: adjacent,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    // Region A center ≈ 0.225, Region B center ≈ 0.725; midway = 0.475
    // Crucially, originX must NOT be 0.5 (which would mean we passed through overview)
    expect(r.originX).toBeGreaterThan(0.30);
    expect(r.originX).toBeLessThan(0.70);
    // Scale should remain zoomed in, not collapse to 1.0
    // (actual scale ≈1.408 for these bboxes with default 0.08 padding)
    expect(r.scale).toBeGreaterThan(1.3);
  });

  it("at midpoint of region A (t=3.5), is fully zoomed to A", () => {
    const r = computeFocusTransform({
      frame: 105, fps: 30, durationInFrames: 300, regions: adjacent,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.originX).toBeLessThan(0.40);
  });

  it("at midpoint of region B (t=6.5), is fully zoomed to B", () => {
    const r = computeFocusTransform({
      frame: 195, fps: 30, durationInFrames: 300, regions: adjacent,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.originX).toBeGreaterThan(0.60);
  });
});

describe("computeFocusTransform — gap smaller than transition_sec", () => {
  const sq = { width: 1920, height: 1080 };
  // Gap = 0.2s but default transition = 0.6s — handoff windows would overlap.
  const tightGap = [
    { start_sec: 2.0, end_sec: 5.0, bbox: { x: 0.05, y: 0.20, w: 0.35, h: 0.55 } },
    { start_sec: 5.2, end_sec: 8.0, bbox: { x: 0.55, y: 0.20, w: 0.35, h: 0.55 } },
  ];

  it("at t=5.1 (in 0.2s gap), is in transition (not abruptly snapping)", () => {
    const r = computeFocusTransform({
      frame: 153, fps: 30, durationInFrames: 300, regions: tightGap,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    expect(r.scale).toBeGreaterThan(1.0);
  });

  // Round 5 finding #2: continuity across small-gap boundary
  it("transform is continuous (no jump) across the small-gap boundary", () => {
    const sample = (frame: number) => computeFocusTransform({
      frame, fps: 30, durationInFrames: 300, regions: tightGap,
      kenBurnsScale: 1.0, viewport: sq, image: sq,
    });
    // Sample across the gap area at sub-frame increments (every 1 frame ≈ 33ms)
    const samples = Array.from({ length: 30 }, (_, i) => sample(140 + i)); // t = 4.67s..5.63s
    // No two consecutive samples should differ in originX by more than 0.10 (smooth transition)
    for (let i = 1; i < samples.length; i++) {
      expect(Math.abs(samples[i].originX - samples[i - 1].originX)).toBeLessThan(0.10);
      expect(Math.abs(samples[i].scale - samples[i - 1].scale)).toBeLessThan(0.5);
    }
  });
});

describe("gateFocusRegions — renderer fail-closed (Codex round 3)", () => {
  const r = [{ start_sec: 1, end_sec: 3, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }];

  it("passes regions through when dims valid", () => {
    const result = gateFocusRegions(r, 1920, 1080);
    expect(result.regions).toEqual(r);
    expect(result.failClosed).toBe(false);
  });

  it("returns empty + failClosed when dims undefined", () => {
    const result = gateFocusRegions(r, undefined, undefined);
    expect(result.regions).toEqual([]);
    expect(result.failClosed).toBe(true);
  });

  it("returns empty + failClosed when only height undefined", () => {
    const result = gateFocusRegions(r, 1920, undefined);
    expect(result.regions).toEqual([]);
    expect(result.failClosed).toBe(true);
  });

  it("returns empty + failClosed when dims are zero", () => {
    const result = gateFocusRegions(r, 0, 0);
    expect(result.regions).toEqual([]);
    expect(result.failClosed).toBe(true);
  });

  it("returns empty + failClosed when dims are negative or NaN", () => {
    expect(gateFocusRegions(r, -100, 1080).failClosed).toBe(true);
    expect(gateFocusRegions(r, NaN, 1080).failClosed).toBe(true);
    expect(gateFocusRegions(r, Infinity, 1080).failClosed).toBe(true);
  });

  it("does NOT fail-closed when regions empty (any dims OK)", () => {
    expect(gateFocusRegions([], undefined, undefined).failClosed).toBe(false);
    expect(gateFocusRegions([], 0, 0).failClosed).toBe(false);
  });
});

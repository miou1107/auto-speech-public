import { describe, it, expect } from "vitest";
import { buildDuckingEnvelope } from "../editor/components/ducking-envelope.js";

function isStrictlyMonotonic(xs: number[]): boolean {
  for (let i = 1; i < xs.length; i++) if (xs[i] <= xs[i - 1]) return false;
  return true;
}

const FULL_TIMELINE = {
  introEndFrame: 90,      // 3s intro at 30fps
  outroStart: 30683,      // (3s intro + 17:00 scenes - 0.5s breathing tail) * 30fps
  durationInFrames: 30879, // full 17:09
  halfRamp: 15,           // 1.0s duck_transition / 2
  vIdle: 0.32,
  vDucked: 0.05,
};

describe("buildDuckingEnvelope", () => {
  it("full-length render produces 6 monotonic keyframes", () => {
    const { keyframes, values } = buildDuckingEnvelope(FULL_TIMELINE);
    expect(keyframes).toHaveLength(6);
    expect(isStrictlyMonotonic(keyframes)).toBe(true);
    expect(keyframes[0]).toBe(0);
    expect(keyframes[keyframes.length - 1]).toBe(FULL_TIMELINE.durationInFrames);
    expect(values[0]).toBe(FULL_TIMELINE.vIdle);
    expect(values[values.length - 1]).toBe(FULL_TIMELINE.vIdle);
  });

  it("10-second preview stays ducked at the clip end (not ramping back to idle)", () => {
    // This is the reproduction for the crash:
    //   inputRange must be strictly monotonically increasing but got [0,1,15,30578,30608,300]
    const preview = { ...FULL_TIMELINE, durationInFrames: 300 };
    const { keyframes, values } = buildDuckingEnvelope(preview);

    expect(isStrictlyMonotonic(keyframes)).toBe(true);
    expect(keyframes.every((k) => k >= 0 && k <= 300)).toBe(true);
    expect(keyframes[keyframes.length - 1]).toBe(300);
    // Preview never reaches the outro, so BGM should be at the ducked (scene) level at the end
    expect(values[values.length - 1]).toBe(FULL_TIMELINE.vDucked);
  });

  it("clip shorter than intro end falls back to idle-only envelope", () => {
    const tiny = { ...FULL_TIMELINE, durationInFrames: 50 };
    const { keyframes, values } = buildDuckingEnvelope(tiny);
    expect(isStrictlyMonotonic(keyframes)).toBe(true);
    expect(keyframes.every((k) => k >= 0 && k <= 50)).toBe(true);
    // At frame 50 we've not yet crossed into ducked territory (introEnd+halfRamp=105)
    expect(values.every((v) => v === FULL_TIMELINE.vIdle)).toBe(true);
  });

  it("keyframes are always strictly monotonic for all plausible durations", () => {
    for (const dur of [1, 10, 50, 89, 90, 100, 200, 300, 1000, 30000, 30879, 60000]) {
      const { keyframes } = buildDuckingEnvelope({ ...FULL_TIMELINE, durationInFrames: dur });
      expect(isStrictlyMonotonic(keyframes), `dur=${dur}: ${keyframes.join(",")}`).toBe(true);
      expect(keyframes.length >= 2, `dur=${dur}: need ≥2 keyframes for interpolate()`).toBe(true);
    }
  });

  it("keyframes and values arrays stay the same length", () => {
    for (const dur of [10, 100, 300, 30879]) {
      const { keyframes, values } = buildDuckingEnvelope({ ...FULL_TIMELINE, durationInFrames: dur });
      expect(keyframes.length).toBe(values.length);
    }
  });

  it("no intro case (introEndFrame=0) still produces valid envelope", () => {
    const noIntro = { ...FULL_TIMELINE, introEndFrame: 0 };
    const { keyframes } = buildDuckingEnvelope(noIntro);
    expect(isStrictlyMonotonic(keyframes)).toBe(true);
  });
});

describe("with hook enabled", () => {
  it("starts ducked at frame 0, ramps to idle at hook end, then back to ducked through scenes, idle in outro", () => {
    // 10s hook + 3s intro + 30s scenes + 6s outro @ 30fps = 1470 frames
    const fps = 30;
    const env = buildDuckingEnvelope({
      hookEndFrame: 10 * fps,         // 300
      introEndFrame: 13 * fps,        // 390
      outroStart: 43 * fps,           // 1290
      durationInFrames: 49 * fps,     // 1470
      halfRamp: 15,                   // 0.5s
      vIdle: 0.32,
      vDucked: 0.02,
    });

    // frame 0 should be vDucked (hook narration immediately)
    expect(env.values[0]).toBe(0.02);
    // by frame 300+15 (hook end + halfRamp) → idle
    const i = env.keyframes.indexOf(10 * fps + 15);
    expect(env.values[i]).toBe(0.32);
    // by frame 390+15 (intro end + halfRamp) → ducked again
    const j = env.keyframes.indexOf(13 * fps + 15);
    expect(env.values[j]).toBe(0.02);
    // by frame 1290+15 (outro start + halfRamp) → idle
    const k = env.keyframes.indexOf(43 * fps + 15);
    expect(env.values[k]).toBe(0.32);
  });

  it("falls back to original idle-at-0 behavior when hookEndFrame=0", () => {
    const env = buildDuckingEnvelope({
      hookEndFrame: 0,
      introEndFrame: 90,
      outroStart: 900,
      durationInFrames: 1080,
      halfRamp: 15,
      vIdle: 0.3,
      vDucked: 0.05,
    });
    expect(env.values[0]).toBe(0.3); // idle at start (no hook)
  });
});

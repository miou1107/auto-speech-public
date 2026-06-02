export interface DuckingArgs {
  hookEndFrame?: number;       // 0 or undefined if hook disabled
  introEndFrame: number;
  outroStart: number;
  durationInFrames: number;
  halfRamp: number;
  vIdle: number;
  vDucked: number;
}

export interface DuckingEnvelope {
  keyframes: number[];
  values: number[];
}

/**
 * Build `interpolate()` keyframes for the BGM ducking envelope.
 *
 * The six "ideal" keyframes mark the idle/ducked transitions at intro end and
 * outro start. When `durationInFrames` is the full timeline they're naturally
 * monotonic and stay in-range. Preview mode clamps `durationInFrames` to ~300
 * frames while the caller still passes the full-timeline `outroStart`, so the
 * raw sequence becomes non-monotonic (`[..., 30668, 30698, 300]`) and
 * `interpolate()` throws.
 *
 * This helper:
 *   - keeps keyframes that fall inside `[0, durationInFrames]`
 *   - appends a synthetic endpoint at `durationInFrames` carrying the last
 *     in-range value (so a truncated clip stays ducked through the end instead
 *     of ramping back to idle)
 *   - dedupes ties into a strictly monotonic sequence
 */
export function buildDuckingEnvelope(args: DuckingArgs): DuckingEnvelope {
  const { hookEndFrame = 0, introEndFrame, outroStart, durationInFrames, halfRamp, vIdle, vDucked } = args;

  // Anchor keyframes. When hook is enabled (hookEndFrame > 0), the timeline starts
  // already-ducked because hook contains narration; we then ramp back to idle at
  // hook end (which is the start of intro), then ducked again at intro end, idle
  // at outro start. When hookEndFrame=0 the first two anchors collapse and the
  // envelope matches the pre-hook behavior (idle at 0).
  const hasHook = hookEndFrame > 0;
  const raw: Array<[number, number]> = hasHook
    ? [
        [0, vDucked],
        [Math.max(1, hookEndFrame - halfRamp), vDucked],
        [hookEndFrame + halfRamp, vIdle],
        [Math.max(hookEndFrame + halfRamp + 1, introEndFrame - halfRamp), vIdle],
        [introEndFrame + halfRamp, vDucked],
        [Math.max(introEndFrame + halfRamp + 1, outroStart - halfRamp), vDucked],
        [outroStart + halfRamp, vIdle],
      ]
    : [
        [0, vIdle],
        [Math.max(1, introEndFrame - halfRamp), vIdle],
        [introEndFrame + halfRamp, vDucked],
        [Math.max(introEndFrame + halfRamp + 1, outroStart - halfRamp), vDucked],
        [outroStart + halfRamp, vIdle],
      ];

  const withinRange = raw.filter(([k]) => k >= 0 && k <= durationInFrames);

  const last = withinRange[withinRange.length - 1];
  if (!last || last[0] < durationInFrames) {
    const endValue = last ? last[1] : vIdle;
    withinRange.push([durationInFrames, endValue]);
  }

  const keyframes: number[] = [];
  const values: number[] = [];
  for (const [k, v] of withinRange) {
    if (keyframes.length === 0 || k > keyframes[keyframes.length - 1]) {
      keyframes.push(k);
      values.push(v);
    } else {
      values[values.length - 1] = v;
    }
  }

  return { keyframes, values };
}

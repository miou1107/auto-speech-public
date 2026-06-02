import type { BBox, FocusRegion } from "../types";

const DEFAULT_PADDING = 0.08;
export const DEFAULT_TRANSITION_SEC = 0.6;
const MAX_ZOOM = 4.0;
const MIN_ZOOM = 1.0;

export interface ViewportDims {
  width: number;
  height: number;
}

export interface ImageDims {
  width: number;
  height: number;
}

export interface FocusTransformInput {
  frame: number;
  fps: number;
  durationInFrames: number;
  regions: FocusRegion[];
  /** Final scale at end of scene if no regions active (uniform Ken Burns endpoint). */
  kenBurnsScale: number;
  /** Viewport (composition) dimensions in pixels. */
  viewport: ViewportDims;
  /** Slide image intrinsic dimensions in pixels. */
  image: ImageDims;
}

export interface FocusTransformOutput {
  /** CSS scale to apply to the IMG. */
  scale: number;
  /** Transform origin X as fraction (0..1) of IMG element box (= viewport.width). */
  originX: number;
  /** Transform origin Y as fraction (0..1) of IMG element box (= viewport.height). */
  originY: number;
}

export interface GateResult {
  regions: FocusRegion[];
  failClosed: boolean;
}

interface ZoomState {
  scale: number;
  originX: number;
  originY: number;
}

const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function overviewState(
  frame: number,
  durationInFrames: number,
  kenBurnsScale: number,
): ZoomState {
  const progress =
    durationInFrames > 0 ? Math.max(0, Math.min(1, frame / durationInFrames)) : 0;
  return {
    scale: 1.0 + (kenBurnsScale - 1.0) * progress,
    originX: 0.5,
    originY: 0.5,
  };
}

/** Edge-clamped padding: clamp each side to [0,1] before deriving w/h. */
export function padBboxEdgeClamped(bbox: BBox, padding: number): BBox {
  const left = Math.max(0, bbox.x - padding);
  const top = Math.max(0, bbox.y - padding);
  const right = Math.min(1, bbox.x + bbox.w + padding);
  const bottom = Math.min(1, bbox.y + bbox.h + padding);
  return {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
}

interface RenderedRect {
  /** Width in viewport pixels. */
  width: number;
  /** Height in viewport pixels. */
  height: number;
  /** Horizontal letterbox offset (left margin) in viewport pixels. */
  offsetX: number;
  /** Vertical letterbox offset (top margin) in viewport pixels. */
  offsetY: number;
}

/** Compute rendered image content rect inside viewport, given objectFit:contain. */
export function computeRenderedRect(viewport: ViewportDims, image: ImageDims): RenderedRect {
  const imageAspect = image.width / image.height;
  const viewportAspect = viewport.width / viewport.height;
  if (imageAspect >= viewportAspect) {
    const renderedW = viewport.width;
    const renderedH = viewport.width / imageAspect;
    return {
      width: renderedW,
      height: renderedH,
      offsetX: 0,
      offsetY: (viewport.height - renderedH) / 2,
    };
  }
  const renderedH = viewport.height;
  const renderedW = viewport.height * imageAspect;
  return {
    width: renderedW,
    height: renderedH,
    offsetX: (viewport.width - renderedW) / 2,
    offsetY: 0,
  };
}

function regionState(
  region: FocusRegion,
  viewport: ViewportDims,
  image: ImageDims,
): ZoomState {
  const padding = region.padding ?? DEFAULT_PADDING;
  const padded = padBboxEdgeClamped(region.bbox, padding);
  const rendered = computeRenderedRect(viewport, image);

  // Padded bbox center in image-content normalized coords.
  const cx = padded.x + padded.w / 2;
  const cy = padded.y + padded.h / 2;

  // In IMG element pixel coords (account for letterbox offset).
  const elementCenterX = rendered.offsetX + cx * rendered.width;
  const elementCenterY = rendered.offsetY + cy * rendered.height;

  // In IMG element 0..1 fractions (what transformOrigin: X% Y% expects).
  const originX = elementCenterX / viewport.width;
  const originY = elementCenterY / viewport.height;

  // Scale to make padded bbox fit (CONTAIN-style) inside viewport.
  const paddedPxW = padded.w * rendered.width;
  const paddedPxH = padded.h * rendered.height;
  const scaleX = paddedPxW > 0 ? viewport.width / paddedPxW : MAX_ZOOM;
  const scaleY = paddedPxH > 0 ? viewport.height / paddedPxH : MAX_ZOOM;
  const ideal = Math.min(scaleX, scaleY);
  const scale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ideal));

  return { scale, originX, originY };
}

function blend(a: ZoomState, b: ZoomState, t: number): ZoomState {
  const eased = easeInOutCubic(Math.max(0, Math.min(1, t)));
  return {
    scale: lerp(a.scale, b.scale, eased),
    originX: lerp(a.originX, b.originX, eased),
    originY: lerp(a.originY, b.originY, eased),
  };
}

interface Segment {
  start: number;
  end: number;
  state: ZoomState;
  /** Transition duration for the boundary entering this segment. */
  transitionSec: number;
  /** True if this segment represents a focus region (not overview). */
  isRegion: boolean;
}

function buildSegments(
  regions: FocusRegion[],
  sceneDurationSec: number,
  overview: ZoomState,
  viewport: ViewportDims,
  image: ImageDims,
): Segment[] {
  const segs: Segment[] = [];
  if (regions.length === 0) {
    segs.push({ start: 0, end: sceneDurationSec, state: overview, transitionSec: DEFAULT_TRANSITION_SEC, isRegion: false });
    return segs;
  }
  // Pre-region overview
  if (regions[0].start_sec > 0) {
    segs.push({
      start: 0, end: regions[0].start_sec, state: overview,
      transitionSec: regions[0].transition_sec ?? DEFAULT_TRANSITION_SEC,
      isRegion: false,
    });
  }
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const next = i < regions.length - 1 ? regions[i + 1] : null;

    // Round 5 finding: when gap to next region is positive but < max transition,
    // overview blend windows would overlap and produce a visible pulse. Extend this
    // region's end to meet next.start_sec so the boundary blend goes directly A→B.
    let segEnd = r.end_sec;
    if (next) {
      const gap = next.start_sec - r.end_sec;
      const prevT = r.transition_sec ?? DEFAULT_TRANSITION_SEC;
      const nextT = next.transition_sec ?? DEFAULT_TRANSITION_SEC;
      const adjacencyThreshold = Math.max(prevT, nextT);
      if (gap > 0 && gap < adjacencyThreshold) {
        segEnd = next.start_sec; // absorb the small gap into this region
      }
    }

    segs.push({
      start: r.start_sec, end: segEnd, state: regionState(r, viewport, image),
      transitionSec: r.transition_sec ?? DEFAULT_TRANSITION_SEC,
      isRegion: true,
    });

    if (next) {
      const gap = next.start_sec - r.end_sec;
      const prevT = r.transition_sec ?? DEFAULT_TRANSITION_SEC;
      const nextT = next.transition_sec ?? DEFAULT_TRANSITION_SEC;
      const adjacencyThreshold = Math.max(prevT, nextT);
      // Only emit an intermediate overview segment when gap is large enough that blends won't collide.
      if (gap >= adjacencyThreshold) {
        segs.push({
          start: r.end_sec, end: next.start_sec, state: overview,
          transitionSec: nextT,
          isRegion: false,
        });
      }
      // else: this region's segment was extended above; boundary blend at next.start_sec is A→B direct
    }
  }
  // Post-region overview
  const last = regions[regions.length - 1];
  if (last.end_sec < sceneDurationSec) {
    segs.push({
      start: last.end_sec, end: sceneDurationSec, state: overview,
      transitionSec: last.transition_sec ?? DEFAULT_TRANSITION_SEC,
      isRegion: false,
    });
  }
  return segs;
}

/**
 * Renderer fail-closed gate: returns regions=[] when focus_regions are present but
 * image dimensions are missing or invalid. The renderer must NEVER substitute viewport
 * dimensions for image dimensions when regions exist — that produces wrong-aspect zooms.
 */
export function gateFocusRegions(
  regions: FocusRegion[],
  imageWidth: number | undefined,
  imageHeight: number | undefined,
): GateResult {
  const dimsValid =
    typeof imageWidth === "number" &&
    typeof imageHeight === "number" &&
    Number.isFinite(imageWidth) &&
    Number.isFinite(imageHeight) &&
    imageWidth > 0 &&
    imageHeight > 0;
  if (regions.length > 0 && !dimsValid) {
    return { regions: [], failClosed: true };
  }
  return { regions, failClosed: false };
}

export function computeFocusTransform(input: FocusTransformInput): FocusTransformOutput {
  const { frame, fps, durationInFrames, regions, kenBurnsScale, viewport, image } = input;

  // Round 7 finding #2: defense-in-depth. The renderer's gateFocusRegions should already strip
  // regions when image dims invalid, but if any caller bypasses the gate or fps/viewport are
  // bad, return overview rather than emit NaN/Infinity in CSS transforms.
  const inputsFinite =
    Number.isFinite(fps) && fps > 0 &&
    Number.isFinite(viewport.width) && viewport.width > 0 &&
    Number.isFinite(viewport.height) && viewport.height > 0 &&
    Number.isFinite(image.width) && image.width > 0 &&
    Number.isFinite(image.height) && image.height > 0;
  const overview = overviewState(frame, durationInFrames, kenBurnsScale);
  if (regions.length > 0 && !inputsFinite) {
    return overview;
  }

  const tSec = frame / fps;
  const sceneDurationSec = durationInFrames / fps;
  const segments = buildSegments(regions, sceneDurationSec, overview, viewport, image);

  // Find current segment.
  let currentIdx = -1;
  for (let i = 0; i < segments.length; i++) {
    if (tSec >= segments[i].start && tSec <= segments[i].end) {
      currentIdx = i;
      break;
    }
  }
  if (currentIdx === -1) {
    // tSec outside all segments (e.g. before t=0 or past scene end). Return overview.
    return overview;
  }

  const current = segments[currentIdx];
  const halfT = current.transitionSec / 2;
  const prev = currentIdx > 0 ? segments[currentIdx - 1] : null;
  const next = currentIdx < segments.length - 1 ? segments[currentIdx + 1] : null;

  // Within incoming-blend window?
  if (prev && tSec < current.start + halfT) {
    const t = (tSec - (current.start - halfT)) / current.transitionSec;
    return blend(prev.state, current.state, t);
  }
  // Within outgoing-blend window?
  if (next) {
    const outHalfT = next.transitionSec / 2;
    if (tSec > current.end - outHalfT) {
      const t = (tSec - (current.end - outHalfT)) / next.transitionSec;
      return blend(current.state, next.state, t);
    }
  }
  return current.state;
}

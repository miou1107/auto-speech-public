/**
 * Glow / pulse overlay on a rectangular region of the slide image.
 * Used by SlideFullLayout to highlight the part of the diagram the narrator is currently discussing.
 */
import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { DiagramRegion } from "../../types";

interface Props {
  region: DiagramRegion;
  /** The rendered image's displayed rect (where object-fit: contain put it in the viewport) */
  imageRect: { x: number; y: number; w: number; h: number };
  /** When (in frames within this region's active window) this highlight starts/ends */
  fadeInFrames?: number;
  fadeOutFrames?: number;
  /** Total frames the region is active */
  activeFrames: number;
  accentColor?: string;
}

export const RegionHighlight: React.FC<Props> = ({
  region,
  imageRect,
  fadeInFrames = 8,
  fadeOutFrames = 8,
  activeFrames,
  accentColor = "#E9B96E",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Convert normalized bbox → pixel coords within imageRect
  const [nx, ny, nw, nh] = region.bbox;
  const x = imageRect.x + nx * imageRect.w;
  const y = imageRect.y + ny * imageRect.h;
  const w = nw * imageRect.w;
  const h = nh * imageRect.h;

  // Expand a bit so the box surrounds the text (not tightly clipping)
  const pad = Math.max(6, Math.min(w, h) * 0.15);

  // Fade in + pulse
  const fadeIn = interpolate(frame, [0, fadeInFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const fadeOut = interpolate(
    frame,
    [activeFrames - fadeOutFrames, activeFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const opacity = Math.min(fadeIn, fadeOut);

  // Gentle pulse (breathing intensity) — period 0.8s
  const pulsePeriod = fps * 0.8;
  const pulse = 0.7 + 0.3 * Math.sin((frame / pulsePeriod) * Math.PI * 2);

  return (
    <div
      style={{
        position: "absolute",
        left: x - pad,
        top: y - pad,
        width: w + pad * 2,
        height: h + pad * 2,
        borderRadius: 12,
        border: `3px solid ${accentColor}`,
        boxShadow: `0 0 ${20 * pulse}px ${accentColor}, 0 0 ${50 * pulse}px ${accentColor}aa, inset 0 0 20px ${accentColor}44`,
        backgroundColor: `${accentColor}15`,
        opacity,
        pointerEvents: "none",
        zIndex: 10,
      }}
    />
  );
};

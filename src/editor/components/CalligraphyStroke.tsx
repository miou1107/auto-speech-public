import React from "react";
import {
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useBrand } from "../hooks/useBrand";

interface CalligraphyStrokeProps {
  /** Width in px. Stroke draws in over ~0.8s then holds. */
  width?: number;
  /** Optional seed of vertical offset and slight tilt for organic feel. */
  seed?: number;
  /** Delay in seconds before the stroke starts drawing. */
  delaySec?: number;
  /** Stroke thickness. */
  thickness?: number;
  /** Direction: horizontal (default) or vertical. */
  direction?: "horizontal" | "vertical";
}

/**
 * A hand-drawn brush stroke that "writes itself" over time — replaces
 * ruler-straight gold lines with an organic, ink-brush feel.
 *
 * Uses SVG path with stroke-dasharray animation.
 */
export const CalligraphyStroke: React.FC<CalligraphyStrokeProps> = ({
  width = 280,
  seed = 0,
  delaySec = 0,
  thickness = 3,
  direction = "horizontal",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  const startFrame = delaySec * fps;
  const durationFrames = fps * 0.8;

  // Progress 0 → 1 for draw animation
  const progress = interpolate(
    frame,
    [startFrame, startFrame + durationFrames],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  // Slight vertical wobble for organic feel, controlled by seed
  const wobble1 = Math.sin(seed * 1.3) * 2;
  const wobble2 = Math.sin(seed * 2.1) * 2;

  // Build a gentle curve path — not perfectly straight, like a brush stroke
  const length = width;
  const d = direction === "horizontal"
    ? `M 4 ${10 + wobble1} Q ${length * 0.5} ${10 + wobble2} ${length - 4} ${10 + wobble1}`
    : `M ${10 + wobble1} 4 Q ${10 + wobble2} ${length * 0.5} ${10 + wobble1} ${length - 4}`;

  const svgWidth = direction === "horizontal" ? length : 20;
  const svgHeight = direction === "horizontal" ? 20 : length;

  // Total path length (approximate from curve)
  const pathLen = length;

  return (
    <svg
      width={svgWidth}
      height={svgHeight}
      viewBox={`0 0 ${svgWidth} ${svgHeight}`}
      style={{ display: "block" }}
    >
      <path
        d={d}
        stroke={brand.colors.accent}
        strokeWidth={thickness}
        strokeLinecap="round"
        fill="none"
        strokeDasharray={pathLen}
        strokeDashoffset={pathLen * (1 - progress)}
        style={{
          filter: `drop-shadow(0 0 4px ${brand.colors.accent}80)`,
        }}
      />
    </svg>
  );
};

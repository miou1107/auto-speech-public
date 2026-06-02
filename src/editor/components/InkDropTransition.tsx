/**
 * Custom Remotion transition: ink drop expansion.
 * A circle of ink expands from a random point, revealing the next scene.
 */
import React from "react";
import type {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from "@remotion/transitions";

interface InkDropProps {
  /** 0-1 normalized position of the ink drop origin */
  originX?: number;
  originY?: number;
  /** Optional ink color for the drop */
  inkColor?: string;
  [key: string]: unknown;
}

const InkDropPresentation: React.FC<
  TransitionPresentationComponentProps<InkDropProps>
> = ({ children, presentationDirection, presentationProgress, passedProps }) => {
  const { originX = 0.5, originY = 0.5, inkColor = "#1a1a1a" } = passedProps;

  // Use SVG mask that expands from origin point
  // When entering: circle grows from 0 → diagonal length, revealing content
  // When exiting: circle fills entire frame then closes
  const maxRadius = 1500; // large enough to cover any 1920x1080 frame
  const progress =
    presentationDirection === "entering"
      ? presentationProgress
      : 1 - presentationProgress;

  const radius = progress * maxRadius;

  // Wobble radius edge slightly for organic ink feel
  const wobble = Math.sin(presentationProgress * Math.PI * 4) * 8;
  const effectiveRadius = Math.max(0, radius + wobble);

  const cx = originX * 1920;
  const cy = originY * 1080;

  const maskId = `inkdrop-mask-${presentationDirection}`;

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
      }}
    >
      <svg
        style={{ position: "absolute", width: 0, height: 0 }}
        aria-hidden
      >
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="black" />
            <circle
              cx={cx}
              cy={cy}
              r={effectiveRadius}
              fill="white"
            />
          </mask>
        </defs>
      </svg>

      {/* Optional ink color background visible during the transition */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: inkColor,
          opacity: presentationDirection === "entering" ? 0 : 1 - presentationProgress,
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          WebkitMaskImage: `radial-gradient(circle at ${cx}px ${cy}px, black ${effectiveRadius}px, transparent ${effectiveRadius + 20}px)`,
          maskImage: `radial-gradient(circle at ${cx}px ${cy}px, black ${effectiveRadius}px, transparent ${effectiveRadius + 20}px)`,
        }}
      >
        {children}
      </div>
    </div>
  );
};

/** Build an InkDrop transition usable with <TransitionSeries.Transition>. */
export function inkDrop(props?: InkDropProps): TransitionPresentation<InkDropProps> {
  return {
    component: InkDropPresentation,
    props: props ?? {},
  };
}

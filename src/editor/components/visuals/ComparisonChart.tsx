import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { ComparisonSide } from "../../../types";
import { useBrand } from "../../hooks/useBrand";

interface ComparisonChartProps {
  left: ComparisonSide;
  right: ComparisonSide;
  startDelay?: number;
}

/**
 * Two-column comparison layout. Left and right slide in from opposite sides.
 * A center divider line grows vertically, with "VS" symbol in middle.
 */
export const ComparisonChart: React.FC<ComparisonChartProps> = ({
  left,
  right,
  startDelay = 0.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  const ease = (p: number): number =>
    p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

  const startFrame = startDelay * fps;
  const sideProgress = ease(
    interpolate(frame, [startFrame, startFrame + fps * 0.8], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );
  const dividerProgress = ease(
    interpolate(frame, [startFrame + fps * 0.3, startFrame + fps * 1.0], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const leftX = (1 - sideProgress) * -40;
  const rightX = (1 - sideProgress) * 40;

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        alignItems: "stretch",
        justifyContent: "space-between",
        padding: "30px 40px",
        position: "relative",
        gap: 60,
      }}
    >
      {/* Left side */}
      <Side
        side={left}
        align="right"
        translate={leftX}
        opacity={sideProgress}
        brand={brand}
      />

      {/* Center divider */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          minWidth: 80,
        }}
      >
        <div
          style={{
            width: 2,
            flex: 1,
            maxHeight: `${dividerProgress * 100}%`,
            background: `linear-gradient(180deg, ${"#E9B96E"}00 0%, ${"#E9B96E"} 30%, ${"#E9B96E"} 70%, ${"#E9B96E"}00 100%)`,
          }}
        />
        <div
          style={{
            padding: "12px 20px",
            background: "#E9B96E",
            color: "#1a1410", // dark warm brown on gold — readable
            fontFamily: brand.typography.title,
            fontSize: 26,
            fontWeight: 900,
            letterSpacing: 3,
            borderRadius: 4,
            opacity: dividerProgress,
            transform: `scale(${dividerProgress})`,
            boxShadow: `0 4px 18px ${"#E9B96E"}80`,
            margin: "20px 0",
          }}
        >
          VS
        </div>
        <div
          style={{
            width: 2,
            flex: 1,
            maxHeight: `${dividerProgress * 100}%`,
            background: `linear-gradient(180deg, ${"#E9B96E"}00 0%, ${"#E9B96E"} 30%, ${"#E9B96E"} 70%, ${"#E9B96E"}00 100%)`,
          }}
        />
      </div>

      {/* Right side */}
      <Side
        side={right}
        align="left"
        translate={rightX}
        opacity={sideProgress}
        brand={brand}
      />
    </div>
  );
};

const Side: React.FC<{
  side: ComparisonSide;
  align: "left" | "right";
  translate: number;
  opacity: number;
  brand: ReturnType<typeof useBrand>;
}> = ({ side, align, translate, opacity, brand }) => {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: align === "right" ? "flex-end" : "flex-start",
        textAlign: align,
        gap: 22,
        opacity,
        transform: `translateX(${translate}px)`,
      }}
    >
      <div
        style={{
          fontFamily: brand.typography.title,
          fontSize: 64,
          fontWeight: 900,
          color: "#FAF7F2",
          borderBottom: `4px solid ${"#E9B96E"}`,
          paddingBottom: 16,
          marginBottom: 10,
          textShadow: "0 3px 14px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)",
          WebkitTextStroke: "1.5px rgba(0,0,0,0.6)",
          paintOrder: "stroke fill",
        }}
      >
        {side.heading}
      </div>
      {side.points.map((point, idx) => (
        <div
          key={idx}
          style={{
            fontFamily: brand.typography.subtitle,
            fontSize: 40,
            color: "#FAF7F2",
            lineHeight: 1.45,
            fontWeight: 500,
            textShadow: "0 2px 10px rgba(0,0,0,0.95), 0 1px 3px rgba(0,0,0,1)",
            WebkitTextStroke: "1px rgba(0,0,0,0.5)",
            paintOrder: "stroke fill",
          }}
        >
          {point}
        </div>
      ))}
    </div>
  );
};

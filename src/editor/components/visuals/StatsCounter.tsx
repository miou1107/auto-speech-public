import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { StatItem } from "../../../types";
import { useBrand } from "../../hooks/useBrand";

interface StatsCounterProps {
  stats: StatItem[];
  startDelay?: number;
}

/**
 * Large animated numbers with labels. Numbers count up from 0 to target.
 * Suffix (%, 倍, 小時) stays static beside the animating number.
 */
export const StatsCounter: React.FC<StatsCounterProps> = ({
  stats,
  startDelay = 0.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  if (!stats || stats.length === 0) return null;

  const startFrame = startDelay * fps;

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        justifyContent: "space-around",
        alignItems: "center",
        padding: "30px 40px",
        gap: 40,
      }}
    >
      {stats.map((stat, idx) => {
        const statDelay = startFrame + idx * fps * 0.35;
        const progress = interpolate(
          frame,
          [statDelay, statDelay + fps * 1.4],
          [0, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );
        // Ease out cubic for number counter
        const eased = 1 - Math.pow(1 - progress, 3);

        // Parse target number (may be integer or decimal)
        const target = parseFloat(stat.value.replace(/[^0-9.-]/g, ""));
        const displayed = isNaN(target)
          ? stat.value
          : (target * eased).toFixed(target % 1 === 0 ? 0 : 1);

        const entryProgress = interpolate(
          frame,
          [statDelay, statDelay + fps * 0.4],
          [0, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );
        const translateY = (1 - entryProgress) * 30;

        return (
          <div
            key={idx}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 18,
              opacity: entryProgress,
              transform: `translateY(${translateY}px)`,
              flex: 1,
            }}
          >
            {/* Large number with suffix — bright gold for dark bg */}
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 6,
                fontFamily: brand.typography.title,
                color: "#E9B96E",
                textShadow: `0 4px 28px #E9B96E80, 0 3px 12px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)`,
                WebkitTextStroke: "2px rgba(0,0,0,0.6)",
                paintOrder: "stroke fill",
              }}
            >
              <span
                style={{
                  fontSize: 180,
                  fontWeight: 900,
                  lineHeight: 1,
                  letterSpacing: -2,
                }}
              >
                {displayed}
              </span>
              {stat.suffix && (
                <span
                  style={{
                    fontSize: 96,
                    fontWeight: 700,
                    lineHeight: 1,
                  }}
                >
                  {stat.suffix}
                </span>
              )}
            </div>

            {/* Underline accent — static */}
            <div
              style={{
                width: 120,
                height: 4,
                background: brand.colors.accent,
                opacity: eased,
                boxShadow: `0 0 18px ${brand.colors.accent}`,
              }}
            />

            {/* Label */}
            <div
              style={{
                fontFamily: brand.typography.subtitle,
                fontSize: 42,
                color: "#FAF7F2",
                fontWeight: 600,
                textAlign: "center",
                maxWidth: 320,
                textShadow: "0 3px 12px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)",
                WebkitTextStroke: "1px rgba(0,0,0,0.5)",
                paintOrder: "stroke fill",
              }}
            >
              {stat.label}
            </div>
          </div>
        );
      })}
    </div>
  );
};

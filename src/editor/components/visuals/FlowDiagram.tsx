import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig, spring } from "remotion";
import type { FlowNode } from "../../../types";
import { useBrand } from "../../hooks/useBrand";

interface FlowDiagramProps {
  nodes: FlowNode[];
  startDelay?: number;
}

/**
 * Horizontal flow: A → B → C → D with boxes that pop in sequentially,
 * arrows that draw in, and a traveling shimmer light along the arrows.
 */
export const FlowDiagram: React.FC<FlowDiagramProps> = ({
  nodes,
  startDelay = 0.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  if (!nodes || nodes.length === 0) return null;

  const startFrame = startDelay * fps;

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "40px 30px",
        gap: 8,
        flexWrap: "wrap",
      }}
    >
      {nodes.map((node, idx) => {
        const nodeDelay = startFrame + idx * fps * 0.35;
        const nodeSpring = spring({
          frame: frame - nodeDelay,
          fps,
          config: { damping: 12, stiffness: 130 },
        });
        const opacity = interpolate(nodeSpring, [0, 1], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        const scale = interpolate(nodeSpring, [0, 1], [0.7, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });

        // Arrow draws AFTER this node settles, BEFORE next node appears
        const arrowDrawDelay = nodeDelay + fps * 0.2;
        const arrowDrawProgress = interpolate(
          frame,
          [arrowDrawDelay, arrowDrawDelay + fps * 0.3],
          [0, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );

        // Shimmer light travels from left to right, looping every 1.5s, after arrow drawn
        const shimmerDelay = arrowDrawDelay + fps * 0.3;
        const shimmerCyclePos =
          frame > shimmerDelay
            ? ((frame - shimmerDelay) % (fps * 1.5)) / (fps * 1.5)
            : -1;

        const isLast = idx === nodes.length - 1;

        return (
          <React.Fragment key={idx}>
            {/* Node box */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "32px 40px",
                minWidth: 220,
                minHeight: 160,
                background: `linear-gradient(135deg, rgba(20,20,25,0.85) 0%, rgba(20,20,25,0.7) 100%)`,
                border: `3px solid ${"#E9B96E"}`,
                borderRadius: 16,
                boxShadow: `0 6px 28px ${"#E9B96E"}60, 0 4px 12px rgba(0,0,0,0.7)`,
                opacity,
                transform: `scale(${scale})`,
                transformOrigin: "center center",
              }}
            >
              <div
                style={{
                  fontFamily: brand.typography.title,
                  fontSize: 44,
                  fontWeight: 900,
                  color: "#FAF7F2",
                  textAlign: "center",
                  marginBottom: node.description ? 10 : 0,
                  textShadow: "0 3px 12px rgba(0,0,0,0.95)",
                }}
              >
                {node.label}
              </div>
              {node.description && (
                <div
                  style={{
                    fontFamily: brand.typography.subtitle,
                    fontSize: 26,
                    color: "#FAF7F2",
                    textAlign: "center",
                    fontWeight: 500,
                    textShadow: "0 2px 10px rgba(0,0,0,0.95), 0 1px 3px rgba(0,0,0,1)",
                  }}
                >
                  {node.description}
                </div>
              )}
            </div>

            {/* Arrow to next (if not last) with traveling shimmer light */}
            {!isLast && (
              <ArrowWithShimmer
                drawProgress={arrowDrawProgress}
                shimmerPos={shimmerCyclePos}
                accentColor={"#E9B96E"}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};

/** Arrow from left to right with a bright shimmer light traveling along it. */
const ArrowWithShimmer: React.FC<{
  /** 0-1 — how much of the base arrow line is drawn (entry animation) */
  drawProgress: number;
  /** -1 means no shimmer yet; 0-1 means shimmer position along arrow */
  shimmerPos: number;
  accentColor: string;
}> = ({ drawProgress, shimmerPos, accentColor }) => {
  const BASE_LENGTH = 48;
  const SHIMMER_WIDTH = 18;

  const shimmerVisible = shimmerPos >= 0 && shimmerPos <= 1;
  const shimmerLeft = shimmerVisible
    ? shimmerPos * (BASE_LENGTH + SHIMMER_WIDTH) - SHIMMER_WIDTH
    : 0;

  return (
    <div
      style={{
        position: "relative",
        width: 72,
        height: 40,
        display: "flex",
        alignItems: "center",
      }}
    >
      {/* Base arrow line (drawing animation) */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: "50%",
          transform: "translateY(-50%)",
          width: `${drawProgress * BASE_LENGTH}px`,
          height: 4,
          background: accentColor,
          borderRadius: 2,
          boxShadow: `0 0 10px ${accentColor}80`,
          overflow: "hidden",
        }}
      >
        {/* Shimmer light inside the drawn line */}
        {shimmerVisible && (
          <div
            style={{
              position: "absolute",
              left: `${shimmerLeft}px`,
              top: 0,
              width: SHIMMER_WIDTH,
              height: 4,
              background: `linear-gradient(90deg, transparent 0%, #FAF7F2 50%, transparent 100%)`,
              boxShadow: `0 0 14px #FAF7F2`,
            }}
          />
        )}
      </div>

      {/* Arrowhead */}
      <div
        style={{
          position: "absolute",
          left: `${drawProgress * BASE_LENGTH}px`,
          top: "50%",
          transform: "translateY(-50%)",
          width: 0,
          height: 0,
          borderTop: "10px solid transparent",
          borderBottom: "10px solid transparent",
          borderLeft: `14px solid ${accentColor}`,
          opacity: drawProgress,
          filter: `drop-shadow(0 0 8px ${accentColor})`,
        }}
      />
    </div>
  );
};

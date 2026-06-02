import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig, spring } from "remotion";
import type { TimelineNode } from "../../../types";
import { useBrand } from "../../hooks/useBrand";

interface TimelineDiagramProps {
  nodes: TimelineNode[];
  /** Delay in seconds before first node animates in */
  startDelay?: number;
}

/**
 * Horizontal timeline with nodes that light up sequentially.
 * Line draws in from left to right, nodes pulse when they activate.
 */
export const TimelineDiagram: React.FC<TimelineDiagramProps> = ({
  nodes,
  startDelay = 0.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  if (!nodes || nodes.length === 0) return null;

  const startFrame = startDelay * fps;
  const lineProgress = interpolate(
    frame,
    [startFrame, startFrame + fps * 1.2],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <div
      style={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "40px 60px",
      }}
    >
      {/* Timeline line container */}
      <div
        style={{
          position: "relative",
          width: "100%",
          height: 200,
          display: "flex",
          alignItems: "center",
        }}
      >
        {/* The line itself (grows from 0 to full width) */}
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: 0,
            width: `${lineProgress * 100}%`,
            height: 3,
            background: `linear-gradient(90deg, ${"#E9B96E"}00 0%, ${"#E9B96E"} 10%, ${"#E9B96E"} 90%, ${"#E9B96E"}00 100%)`,
            boxShadow: `0 0 14px ${"#E9B96E"}80`,
            transform: "translateY(-50%)",
          }}
        />

        {/* Nodes */}
        <div
          style={{
            position: "relative",
            width: "100%",
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          {nodes.map((node, idx) => {
            const nodeDelay = startFrame + fps * 0.3 + idx * fps * 0.4;
            const nodeSpring = spring({
              frame: frame - nodeDelay,
              fps,
              config: { damping: 14, stiffness: 140 },
            });
            const opacity = interpolate(nodeSpring, [0, 1], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            const scale = interpolate(nodeSpring, [0, 0.6, 1], [0.3, 1.15, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });

            return (
              <div
                key={idx}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 20,
                  flex: 1,
                  opacity,
                }}
              >
                {/* Node dot — static glow, no pulse (avoids jank) */}
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: "50%",
                    background: "#E9B96E",
                    border: `5px solid rgba(20,20,25,0.9)`,
                    boxShadow: `0 0 24px ${"#E9B96E"}, 0 2px 10px rgba(0,0,0,0.8)`,
                    transform: `scale(${scale})`,
                    zIndex: 2,
                  }}
                />
                {/* Label + description */}
                <div
                  style={{
                    fontFamily: brand.typography.title,
                    fontSize: 48,
                    fontWeight: 900,
                    color: "#FAF7F2",
                    textAlign: "center",
                    textShadow: "0 3px 12px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)",
                    WebkitTextStroke: "1.5px rgba(0,0,0,0.6)",
                    paintOrder: "stroke fill",
                  }}
                >
                  {node.label}
                </div>
                <div
                  style={{
                    fontFamily: brand.typography.subtitle,
                    fontSize: 32,
                    color: "#FAF7F2",
                    textAlign: "center",
                    maxWidth: 280,
                    lineHeight: 1.4,
                    fontWeight: 500,
                    textShadow: "0 2px 10px rgba(0,0,0,0.95), 0 1px 3px rgba(0,0,0,1)",
                  }}
                >
                  {node.description}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

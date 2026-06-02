import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useBrand } from "../hooks/useBrand";

const THANK_YOU = "感謝觀看";
const CLOSING = "願知識陪你走過此程";
const TOP_TAG = "— Fin —";
const INK_GREEN = "#234E3D"; // deep forest green for title
const INK_GREEN_SOFT = "#6B7E70"; // softer sage for subtitle

/**
 * Elegant cream-background outro matching the literary intro.
 * Gentle fade, serif typography, thin gold ornaments.
 */
export const OutroSequence: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const brand = useBrand();

  const ease = (p: number): number =>
    p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

  // Entrance
  const fadeIn = ease(
    interpolate(frame, [0, fps * 0.8], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const thankChars = THANK_YOU.split("");

  const closingStart = fps * 1.8;
  const closingProgress = ease(
    interpolate(frame, [closingStart, closingStart + fps * 0.7], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const fadeOutStart = durationInFrames - fps * 0.6;
  const fadeOut = interpolate(frame, [fadeOutStart, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        background: brand.colors.secondary,
        opacity: fadeOut,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        backgroundImage: [
          "repeating-linear-gradient(45deg, rgba(139, 69, 19, 0.06) 0px, rgba(139, 69, 19, 0.06) 1px, transparent 1px, transparent 56px)",
          "repeating-linear-gradient(-45deg, rgba(139, 69, 19, 0.06) 0px, rgba(139, 69, 19, 0.06) 1px, transparent 1px, transparent 56px)",
        ].join(", "),
      }}
    >
      {/* Top tag: — Fin — */}
      <div
        style={{
          position: "absolute",
          top: 90,
          fontFamily: brand.typography.subtitle,
          fontSize: 22,
          color: INK_GREEN_SOFT,
          letterSpacing: 6,
          fontStyle: "italic",
          opacity: fadeIn,
        }}
      >
        {TOP_TAG}
      </div>
      {/* Top ornament */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 20,
          marginBottom: 70,
          opacity: fadeIn,
        }}
      >
        <div style={{ fontFamily: brand.typography.title, fontSize: 20, color: brand.colors.accent }}>◆</div>
        <div
          style={{
            width: `${fadeIn * 220}px`,
            height: 1,
            background: brand.colors.accent,
          }}
        />
        <div style={{ fontFamily: brand.typography.title, fontSize: 20, color: brand.colors.accent }}>◆</div>
      </div>

      {/* "感謝觀看" large serif, character-by-character */}
      <div style={{ display: "flex", gap: 24, marginBottom: 50 }}>
        {thankChars.map((ch, idx) => {
          const charStart = fps * 0.3 + idx * fps * 0.12;
          const charProgress = ease(
            interpolate(frame, [charStart, charStart + fps * 0.5], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
          );
          const translateY = (1 - charProgress) * 20;
          return (
            <div
              key={idx}
              style={{
                fontFamily: brand.typography.title,
                fontSize: 92,
                fontWeight: 600,
                color: INK_GREEN,
                opacity: charProgress,
                transform: `translateY(${translateY}px)`,
              }}
            >
              {ch}
            </div>
          );
        })}
      </div>

      {/* Small accent line */}
      <div
        style={{
          width: `${closingProgress * 160}px`,
          height: 1,
          background: brand.colors.accent,
          marginBottom: 28,
        }}
      />

      {/* Closing line in italic subtitle font */}
      <div
        style={{
          fontFamily: brand.typography.subtitle,
          fontSize: 28,
          color: INK_GREEN_SOFT,
          letterSpacing: 4,
          opacity: closingProgress,
          fontStyle: "italic",
          fontWeight: 400,
        }}
      >
        {CLOSING}
      </div>

      {/* Subtle footer brand line */}
      <div
        style={{
          position: "absolute",
          bottom: 60,
          fontFamily: brand.typography.subtitle,
          fontSize: 15,
          color: INK_GREEN_SOFT,
          letterSpacing: 8,
          opacity: closingProgress * 0.7,
          textTransform: "uppercase",
        }}
      >
        {brand.name}
      </div>

      {/* Music credit (only shown if BGM is set — credit text from brand.yaml) */}
      {brand.background_music?.path && brand.background_music?.credit && (
        <div
          style={{
            position: "absolute",
            bottom: 22,
            fontFamily: brand.typography.subtitle,
            fontSize: 12,
            color: INK_GREEN_SOFT,
            opacity: closingProgress * 0.5,
            letterSpacing: 1,
          }}
        >
          {brand.background_music.credit}
        </div>
      )}
    </AbsoluteFill>
  );
};

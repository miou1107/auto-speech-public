import React from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useBrand } from "../hooks/useBrand";

const CHANNEL_NAME = "My Channel";
const CHANNEL_SUBTITLE = "Your tagline here";
const TOP_TAG = "— Welcome —";
const BOTTOM_TAG = "NEW EPISODE";
const INK_GREEN = "#234E3D"; // deep forest green for title
const INK_GREEN_SOFT = "#6B7E70"; // softer sage for subtitle

/**
 * Elegant cream-background intro inspired by literary book covers.
 * Serif typography, thin ink line, minimal motion.
 */
export const IntroSequence: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const brand = useBrand();

  const ease = (progress: number): number =>
    progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;

  // Line expands from 0 → full width
  const lineStart = fps * 0.3;
  const lineEnd = fps * 1.4;
  const lineWidth = ease(
    interpolate(frame, [lineStart, lineEnd], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  // Title appears per character
  const characters = CHANNEL_NAME.split("");

  // Subtitle fades in last
  const subStart = fps * 2.0;
  const subProgress = ease(
    interpolate(frame, [subStart, subStart + fps * 0.7], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  // Final fade out
  const fadeOutStart = durationInFrames - fps * 0.5;
  const fadeOut = interpolate(frame, [fadeOutStart, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Top/bottom tags fade in gently before the main title
  const tagFade = ease(
    interpolate(frame, [0, fps * 0.6], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  return (
    <AbsoluteFill
      style={{
        background: brand.colors.secondary, // cream
        opacity: fadeOut,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        // Diamond lattice — two 45° line sets crossed, very faint
        backgroundImage: [
          "repeating-linear-gradient(45deg, rgba(139, 69, 19, 0.06) 0px, rgba(139, 69, 19, 0.06) 1px, transparent 1px, transparent 56px)",
          "repeating-linear-gradient(-45deg, rgba(139, 69, 19, 0.06) 0px, rgba(139, 69, 19, 0.06) 1px, transparent 1px, transparent 56px)",
        ].join(", "),
      }}
    >
      <Audio src={staticFile("brands/default/sfx/intro.mp3")} volume={0.4} />

      {/* Top tag: — Est. 2026 — */}
      <div
        style={{
          position: "absolute",
          top: 90,
          fontFamily: brand.typography.subtitle,
          fontSize: 22,
          color: INK_GREEN_SOFT,
          letterSpacing: 6,
          fontStyle: "italic",
          opacity: tagFade,
        }}
      >
        {TOP_TAG}
      </div>

      {/* Top ornament: ◆ — — ◆ pattern */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 20,
          marginBottom: 80,
          opacity: lineWidth,
        }}
      >
        <div
          style={{
            fontFamily: brand.typography.title,
            fontSize: 24,
            color: brand.colors.accent,
            fontWeight: 400,
          }}
        >
          ◆
        </div>
        <div
          style={{
            width: `${lineWidth * 280}px`,
            height: 1,
            background: brand.colors.accent,
          }}
        />
        <div
          style={{
            fontFamily: brand.typography.title,
            fontSize: 24,
            color: brand.colors.accent,
            fontWeight: 400,
          }}
        >
          ◆
        </div>
      </div>

      {/* Channel name — character-by-character */}
      <div style={{ display: "flex", gap: 18, marginBottom: 40 }}>
        {characters.map((char, idx) => {
          const charStart = fps * 0.6 + idx * fps * 0.1;
          const charProgress = ease(
            interpolate(frame, [charStart, charStart + fps * 0.5], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
          );
          const translateY = (1 - charProgress) * 15;

          return (
            <div
              key={idx}
              style={{
                fontFamily: brand.typography.title,
                fontSize: 82,
                fontWeight: 600,
                color: INK_GREEN,
                letterSpacing: 0,
                opacity: charProgress,
                transform: `translateY(${translateY}px)`,
              }}
            >
              {char}
            </div>
          );
        })}
      </div>

      {/* Small accent line */}
      <div
        style={{
          width: `${lineWidth * 120}px`,
          height: 1,
          background: brand.colors.accent,
          marginBottom: 24,
          opacity: subProgress,
        }}
      />

      {/* English subtitle */}
      <div
        style={{
          fontFamily: brand.typography.subtitle,
          fontSize: 17,
          color: INK_GREEN_SOFT,
          letterSpacing: 8,
          opacity: subProgress,
          fontWeight: 400,
          fontStyle: "italic",
        }}
      >
        {CHANNEL_SUBTITLE}
      </div>

      {/* Bottom tag: NEW EPISODE */}
      <div
        style={{
          position: "absolute",
          bottom: 90,
          fontFamily: brand.typography.subtitle,
          fontSize: 16,
          color: INK_GREEN_SOFT,
          letterSpacing: 10,
          fontStyle: "italic",
          opacity: tagFade * 0.85,
        }}
      >
        {BOTTOM_TAG}
      </div>
    </AbsoluteFill>
  );
};

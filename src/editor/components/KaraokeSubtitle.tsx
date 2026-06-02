import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { KaraokeSegment } from "../../types";
import { useBrand } from "../hooks/useBrand";

interface KaraokeSubtitleProps {
  segments: KaraokeSegment[];
  position: "bottom" | "center";
  fontSize: number;
  sceneOffsetSec: number;
}

const PUNCTUATION = /[，。！？、；：「」『』（）《》〈〉,.!?;:()\[\]]/g;
function cleanText(text: string): string {
  return text.replace(PUNCTUATION, " ").replace(/\s+/g, " ").trim();
}

function buildHighlightRegex(highlights: string[]): RegExp {
  const escaped = highlights.map((h) =>
    h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const patterns = [...escaped, "[A-Za-z][A-Za-z0-9.]+"];
  return new RegExp(`(${patterns.join("|")})`, "g");
}

/**
 * Build a strong multi-layer text shadow that creates a readable halo
 * around text regardless of background. Uses dark outline for light text
 * or light outline for dark text based on the `haloColor` parameter.
 */
function haloShadow(haloColor: string): string {
  return [
    `0 0 6px ${haloColor}`,
    `0 0 4px ${haloColor}`,
    `0 0 3px ${haloColor}`,
    `0 0 2px ${haloColor}`,
    `0 2px 4px rgba(0,0,0,0.7)`,
    `0 1px 2px rgba(0,0,0,0.9)`,
  ].join(", ");
}

/**
 * Extra-strong halo for highlighted text — same ivory color, just more pronounced.
 */
function strongHalo(): string {
  return [
    "0 0 10px rgba(0,0,0,1)",
    "0 0 6px rgba(0,0,0,1)",
    "0 0 4px rgba(0,0,0,1)",
    "0 0 2px rgba(0,0,0,1)",
    "0 3px 6px rgba(0,0,0,0.9)",
    "0 2px 4px rgba(0,0,0,1)",
  ].join(", ");
}

const HIGHLIGHT_YELLOW = "#FFD700";

function renderHighlightedText(
  text: string,
  highlights: string[],
  fontSize: number,
  textColor: string,
  fontFamily: string,
): React.ReactNode[] {
  const regex = buildHighlightRegex(highlights);
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  const normalHalo = haloShadow("rgba(0,0,0,0.95)");
  const hlHalo = strongHalo();

  for (const match of text.matchAll(regex)) {
    const before = text.slice(lastIndex, match.index);
    if (before) {
      parts.push(
        <span
          key={`t-${lastIndex}`}
          style={{
            color: textColor,
            fontFamily,
            fontSize,
            textShadow: normalHalo,
          }}
        >
          {before}
        </span>,
      );
    }
    parts.push(
      <span
        key={`h-${match.index}`}
        style={{
          color: HIGHLIGHT_YELLOW,
          fontFamily,
          fontSize,
          fontWeight: 900,
          textShadow: hlHalo,
          padding: "0 2px",
        }}
      >
        {match[0]}
      </span>,
    );
    lastIndex = match.index! + match[0].length;
  }

  const remaining = text.slice(lastIndex);
  if (remaining) {
    parts.push(
      <span
        key={`t-${lastIndex}`}
        style={{
          color: textColor,
          fontFamily,
          fontSize,
          textShadow: normalHalo,
        }}
      >
        {remaining}
      </span>,
    );
  }

  return parts;
}

export const KaraokeSubtitle: React.FC<KaraokeSubtitleProps> = ({
  segments,
  position,
  fontSize,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  const currentTimeSec = frame / fps;

  const activeSegment = segments.find(
    (seg) => currentTimeSec >= seg.start_sec && currentTimeSec <= seg.end_sec,
  );

  if (!activeSegment) return null;

  const allHighlights = segments.flatMap((seg) => (seg as any).highlights ?? []);

  const fadeIn = interpolate(
    currentTimeSec,
    [activeSegment.start_sec, activeSegment.start_sec + 0.15],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const fadeOut = interpolate(
    currentTimeSec,
    [activeSegment.end_sec - 0.15, activeSegment.end_sec],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const opacity = Math.min(fadeIn, fadeOut);

  const positionStyle: React.CSSProperties =
    position === "bottom"
      ? { bottom: 80, left: 0, right: 0 }
      : { top: "50%", left: 0, right: 0, transform: "translateY(-50%)" };

  // Light ivory for normal text, warm gold for highlights
  // Both with strong dark halo — readable on any background
  const normalColor = "#FAF7F2";

  return (
    <div
      style={{
        position: "absolute",
        ...positionStyle,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        padding: "0 100px",
        opacity,
      }}
    >
      <div
        style={{
          maxWidth: "90%",
          textAlign: "center",
          lineHeight: 1.5,
          WebkitTextStroke: "3px rgba(0,0,0,0.85)",
          paintOrder: "stroke fill",
          whiteSpace: "nowrap",  // guarantee single-line; segments are pre-capped at 18 chars
        }}
      >
        {renderHighlightedText(
          cleanText(activeSegment.text),
          allHighlights,
          fontSize,
          normalColor,
          brand.typography.subtitle,
        )}
      </div>
    </div>
  );
};

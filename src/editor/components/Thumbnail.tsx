import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { useBrand } from "../hooks/useBrand";

export interface ThumbnailProps {
  /** Big punch headline (yellow, top line, typically script.hook.headlines[0]). */
  headline: string;
  /** Secondary line (white, smaller, typically script.hook.headlines[1]). */
  subline?: string;
  /** Optional brand name displayed as small bottom-right badge. */
  brandLine?: string;
  /** Path (repo-relative) to the AI-generated scene image; rendered FULL-BLEED. */
  characterPath?: string;
  /** Optional floating callout labels rendered ON TOP of the scene image.
   *  Auto-positioned on LEFT half (character lives on right). Typically
   *  sourced from script.hook.headlines[2..]. */
  callouts?: string[];
  /** Visual style for callouts: "tag" yellow vintage, "badge" neon cyber,
   *  "minimal" clean white pill. */
  calloutStyle?: "tag" | "badge" | "minimal";
}

/**
 * Compute the largest font size that keeps headline single-line within
 * usable width. Heuristic widths per glyph at fontSize=1:
 *   CJK char ≈ 1.0, Latin char ≈ 0.55, space ≈ 0.3.
 * Multiply expected width by 0.9 safety margin.
 */
function pickFontSize(text: string, maxWidth: number, hardCap = 240): number {
  let units = 0;
  for (const ch of text) {
    if (/[一-鿿぀-ヿ]/.test(ch)) units += 1.0;
    else if (/\s/.test(ch)) units += 0.3;
    else units += 0.55;
  }
  if (units <= 0) return hardCap;
  return Math.min(hardCap, Math.floor((maxWidth * 0.9) / units));
}

/** Heavy stroke + drop shadow combo for thumbnail text — critical for legibility
 *  over busy backgrounds. paint-order stroke fill so Chinese strokes don't get
 *  eaten by the outline. */
function strokeStyle(strokePx: number): React.CSSProperties {
  return {
    WebkitTextStroke: `${strokePx}px #000`,
    paintOrder: "stroke fill",
    textShadow: [
      "0 6px 0 rgba(0,0,0,0.95)",
      "0 14px 28px rgba(0,0,0,0.9)",
      "0 0 28px rgba(0,0,0,0.85)",
    ].join(", "),
  } as React.CSSProperties;
}

/**
 * YouTube thumbnail layout — 1920×1080.
 *
 *   Full-bleed: AI-generated scene image (character + thematic backdrop)
 *   Top overlay: 2-line punch text — yellow headline + white subline,
 *                both with thick black stroke (variety-show style)
 *   Bottom-right: brand badge
 *
 * Goal: mimic high-CTR Chinese-language YouTube thumbnails (老高與小茉,
 * 啟點商學院 etc) — full-bleed image + chunky 2-line punch text.
 */
/**
 * Render a single floating callout label at the given position with the
 * configured visual style.
 */
function renderCallout(
  text: string,
  index: number,
  position: { x: number; y: number; rotate: number },
  style: "tag" | "badge" | "minimal",
): React.ReactElement {
  // Adaptive font size — shorter = bigger so it reads as a punch tag.
  const charCount = [...text].length;
  const fontSize = charCount <= 3 ? 64 : charCount <= 5 ? 52 : charCount <= 7 ? 42 : 36;

  const baseStyle: React.CSSProperties = {
    position: "absolute",
    left: `${position.x * 100}%`,
    top: `${position.y * 100}%`,
    transform: `translate(-50%, -50%) rotate(${position.rotate}deg)`,
    fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
    fontSize,
    fontWeight: 900,
    whiteSpace: "nowrap",
    pointerEvents: "none",
  };

  const styleStyles: Record<typeof style, React.CSSProperties> = {
    tag: {
      // Vintage yellow paper tag, like a glued sticker
      color: "#1a1a1a",
      background: "linear-gradient(180deg, #FFE066 0%, #FFCB2B 100%)",
      padding: "12px 22px",
      border: "3px solid #1a1a1a",
      borderRadius: 6,
      boxShadow: "0 6px 12px rgba(0,0,0,0.55), inset 0 2px 0 rgba(255,255,255,0.4)",
    },
    badge: {
      // Neon cyber badge with glow
      color: "#0a0a0a",
      background: "rgba(80,220,255,0.92)",
      padding: "10px 20px",
      borderRadius: 28,
      border: "2px solid rgba(255,255,255,0.9)",
      boxShadow: "0 0 24px rgba(80,220,255,0.85), 0 6px 12px rgba(0,0,0,0.6)",
    },
    minimal: {
      // Clean white pill
      color: "#0a0a0a",
      background: "rgba(255,255,255,0.95)",
      padding: "10px 18px",
      borderRadius: 24,
      boxShadow: "0 4px 10px rgba(0,0,0,0.5)",
    },
  };

  return (
    <div key={`co-${index}`} style={{ ...baseStyle, ...styleStyles[style] }}>
      {text}
    </div>
  );
}

/**
 * Pre-set positions for up to 5 callouts. Constrained to LEFT-MIDDLE region
 * (character lives on right 35-40%, top reserved for headline/subline).
 * Slight rotation gives each a hand-pasted look.
 */
const CALLOUT_POSITIONS: Array<{ x: number; y: number; rotate: number }> = [
  { x: 0.18, y: 0.50, rotate: -6 },
  { x: 0.40, y: 0.65, rotate: 4 },
  { x: 0.22, y: 0.80, rotate: -3 },
  { x: 0.46, y: 0.40, rotate: 5 },
  { x: 0.32, y: 0.55, rotate: -2 },
];

export const Thumbnail: React.FC<ThumbnailProps> = ({
  headline,
  subline,
  brandLine,
  characterPath,
  callouts,
  calloutStyle = "tag",
}) => {
  useBrand(); // currently unused but reserved for future palette overrides
  // Text occupies LEFT 70% only (character lives in right 30%). Usable width
  // ≈ 1920 × 0.70 - 100 = 1244px. Larger font cap (240 / 150) to dominate.
  const headlineFontSize = pickFontSize(headline, 1244, 240);
  const sublineFontSize = subline ? pickFontSize(subline, 1244, 150) : 0;

  return (
    <AbsoluteFill style={{ background: "#0a0a0a" }}>
      {/* Full-bleed background image */}
      {characterPath && (
        <Img
          src={staticFile(characterPath)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            filter: "saturate(1.1) contrast(1.08)",
          }}
        />
      )}

      {/* Callouts — floating label tags overlaid on the scene image. Rendered
          BEFORE the dark gradient so they sit on the image but UNDER the
          headline overlay. */}
      {callouts && callouts.length > 0 && callouts.slice(0, CALLOUT_POSITIONS.length).map((text, i) =>
        renderCallout(text, i, CALLOUT_POSITIONS[i], calloutStyle),
      )}

      {/* Dark gradient overlay — stronger on LEFT (where text sits), fades
          right where the character lives. */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(90deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.35) 50%, transparent 80%)",
          pointerEvents: "none",
        }}
      />

      {/* Text overlay — LEFT 70%, top-aligned. Character on right 30%. */}
      <div
        style={{
          position: "absolute",
          top: 60,
          left: 60,
          width: 1244,  // 1920 × 0.70 - 100 padding
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 36,
        }}
      >
        {/* Big yellow punch headline */}
        <div
          style={{
            fontSize: headlineFontSize,
            fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
            fontWeight: 900,
            color: "#FFEC4A",
            lineHeight: 1.0,
            letterSpacing: 2,
            whiteSpace: "nowrap",
            ...strokeStyle(10),
          }}
        >
          {headline}
        </div>

        {/* White subline */}
        {subline && (
          <div
            style={{
              fontSize: sublineFontSize,
              fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
              fontWeight: 900,
              color: "#FFFFFF",
              lineHeight: 1.0,
              letterSpacing: 1,
              whiteSpace: "nowrap",
              ...strokeStyle(7),
            }}
          >
            {subline}
          </div>
        )}
      </div>

      {/* Brand badge bottom-right */}
      {brandLine && (
        <div
          style={{
            position: "absolute",
            bottom: 36,
            right: 48,
            fontFamily: '"Noto Sans TC", sans-serif',
            fontSize: 28,
            color: "#FFEC4A",
            fontWeight: 800,
            letterSpacing: 4,
            padding: "10px 18px",
            background: "rgba(0,0,0,0.7)",
            border: "2px solid rgba(255,236,74,0.5)",
            borderRadius: 8,
          }}
        >
          {brandLine}
        </div>
      )}
    </AbsoluteFill>
  );
};

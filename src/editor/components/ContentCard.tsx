import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { SceneContent } from "../../types";
import { useBrand } from "../hooks/useBrand";
import { CalligraphyStroke } from "./CalligraphyStroke";
import { TimelineDiagram } from "./visuals/TimelineDiagram";
import { ComparisonChart } from "./visuals/ComparisonChart";
import { StatsCounter } from "./visuals/StatsCounter";
import { FlowDiagram } from "./visuals/FlowDiagram";
import { ListCards } from "./visuals/ListCards";

interface ContentCardProps {
  content: SceneContent;
  sceneNumber: number;
  totalScenes: number;
  /** If true, render as overlay on top of background image (semi-transparent). */
  overlay?: boolean;
}

export const ContentCard: React.FC<ContentCardProps> = ({
  content,
  sceneNumber,
  totalScenes,
  overlay = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  const ease = (p: number): number =>
    p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

  const titleProgress = ease(
    interpolate(frame, [fps * 0.3, fps * 1.1], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  const titleTranslateY = (1 - titleProgress) * 40;
  const titleOpacity = titleProgress;
  const bullets = content.bullets ?? [];

  // Title scene: big centered hero — NO emoji, calligraphy stroke above title
  if (content.scene_type === "title") {
    const background = overlay
      ? `linear-gradient(135deg, ${brand.colors.primary}CC 0%, ${brand.colors.secondary}CC 100%)`
      : `linear-gradient(135deg, ${brand.colors.primary} 0%, ${brand.colors.secondary} 100%)`;

    return (
      <AbsoluteFill
        style={{
          background,
          justifyContent: "center",
          alignItems: "center",
          padding: "0 120px",
          flexDirection: "column",
          gap: 30,
        }}
      >
        <CalligraphyStroke width={360} thickness={3} delaySec={0.2} seed={sceneNumber} />
        <div
          style={{
            fontFamily: brand.typography.title,
            fontSize: 110,
            fontWeight: 900,
            color: "#FAF7F2",
            textAlign: "center",
            opacity: titleOpacity,
            transform: `translateY(${titleTranslateY}px)`,
            textShadow:
              "0 4px 28px rgba(0,0,0,0.95), 0 2px 10px rgba(0,0,0,1), 0 0 4px rgba(0,0,0,1)",
            WebkitTextStroke: "2px rgba(0,0,0,0.6)",
            paintOrder: "stroke fill",
            lineHeight: 1.2,
          }}
        >
          {content.title}
        </div>
        <CalligraphyStroke width={360} thickness={3} delaySec={0.9} seed={sceneNumber + 1} />
      </AbsoluteFill>
    );
  }

  // Content / summary / cta layout (left-aligned, bullets) — NO emoji
  // Darker overlay gradient for better text contrast on AI illustrations
  const cardBackground = overlay
    ? `linear-gradient(105deg, rgba(20,20,25,0.88) 0%, rgba(20,20,25,0.72) 55%, rgba(20,20,25,0.4) 100%)`
    : `linear-gradient(180deg, ${brand.colors.secondary} 0%, ${adjustColor(brand.colors.secondary, -20)} 100%)`;

  return (
    <AbsoluteFill
      style={{
        background: cardBackground,
        padding: "70px 100px 220px 100px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Scene indicator: calligraphy stroke + counter */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 32,
          opacity: titleOpacity,
        }}
      >
        <CalligraphyStroke width={100} thickness={5} delaySec={0} seed={sceneNumber} />
        <div
          style={{
            fontFamily: brand.typography.subtitle,
            fontSize: 36,
            color: "#E9B96E",
            fontWeight: 700,
            letterSpacing: 3,
            textShadow: "0 2px 10px rgba(0,0,0,0.95), 0 1px 3px rgba(0,0,0,1)",
          }}
        >
          {String(sceneNumber).padStart(2, "0")} / {String(totalScenes).padStart(2, "0")}
        </div>
      </div>

      <div
        style={{
          fontFamily: brand.typography.title,
          fontSize: 96,
          fontWeight: 900,
          color: "#FAF7F2",
          lineHeight: 1.15,
          marginBottom: 48,
          opacity: titleOpacity,
          transform: `translateY(${titleTranslateY}px)`,
          textShadow:
            "0 4px 24px rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,1), 0 0 4px rgba(0,0,0,1)",
          WebkitTextStroke: "2px rgba(0,0,0,0.6)",
          paintOrder: "stroke fill",
          maxWidth: "80%",
        }}
      >
        {content.title}
      </div>

      {/* Visual body: dispatch by visual.type when present, else bullets */}
      <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
        <VisualBody content={content} bullets={bullets} />
      </div>
    </AbsoluteFill>
  );
};

/** Dispatcher: renders infographic or bullet list based on visual.type. */
const VisualBody: React.FC<{
  content: SceneContent;
  bullets: string[];
}> = ({ content, bullets }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();
  const ease = (p: number): number =>
    p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

  const v = content.visual;

  if (v?.type === "timeline" && v.timeline && v.timeline.length > 0) {
    return <TimelineDiagram nodes={v.timeline} />;
  }
  if (v?.type === "comparison" && v.comparison) {
    return (
      <ComparisonChart left={v.comparison.left} right={v.comparison.right} />
    );
  }
  if (v?.type === "stats" && v.stats && v.stats.length > 0) {
    return <StatsCounter stats={v.stats} />;
  }
  if (v?.type === "flow" && v.flow && v.flow.length > 0) {
    return <FlowDiagram nodes={v.flow} />;
  }

  // List type → card grid (more visual than plain bullets)
  if (v?.type === "list" && v.bullets && v.bullets.length >= 2) {
    return <ListCards items={v.bullets} />;
  }

  // Bullets fallback (from legacy content.json without visual.type)
  if (bullets.length >= 2) {
    return <ListCards items={bullets} />;
  }
  if (bullets.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24, maxWidth: "70%" }}>
      {bullets.map((bullet, idx) => {
        const bulletDelay = fps * 0.6 + idx * fps * 0.25;
        const bulletProgress = ease(
          interpolate(frame, [bulletDelay, bulletDelay + fps * 0.4], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        );
        const bulletTranslateX = (1 - bulletProgress) * 50;
        return (
          <div
            key={idx}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 20,
              opacity: bulletProgress,
              transform: `translateX(${bulletTranslateX}px)`,
            }}
          >
            <div
              style={{
                width: 18,
                height: 18,
                marginTop: 22,
                flexShrink: 0,
                transform: "rotate(45deg)",
                background: brand.colors.accent,
                boxShadow: `0 0 18px ${brand.colors.accent}`,
              }}
            />
            <div
              style={{
                fontFamily: brand.typography.subtitle,
                fontSize: 56,
                color: "#FAF7F2",
                lineHeight: 1.4,
                fontWeight: 600,
                textShadow:
                  "0 3px 14px rgba(0,0,0,0.95), 0 1px 4px rgba(0,0,0,1)",
                WebkitTextStroke: "1.5px rgba(0,0,0,0.5)",
                paintOrder: "stroke fill",
              }}
            >
              {bullet}
            </div>
          </div>
        );
      })}
    </div>
  );
};

function adjustColor(color: string, percent: number): string {
  if (color.startsWith("#")) {
    const num = parseInt(color.slice(1), 16);
    let r = (num >> 16) + percent;
    let g = ((num >> 8) & 0x00ff) + percent;
    let b = (num & 0x0000ff) + percent;
    r = Math.max(0, Math.min(255, r));
    g = Math.max(0, Math.min(255, g));
    b = Math.max(0, Math.min(255, b));
    return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
  }
  return color;
}

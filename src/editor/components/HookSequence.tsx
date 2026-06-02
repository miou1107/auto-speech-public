import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { KaraokeSegment } from "../../types";
import { KaraokeSubtitle } from "./KaraokeSubtitle";

export interface HookSequenceProps {
  audioPath: string;
  karaoke: KaraokeSegment[];
  /** Optional 3-5 punch phrases for big center-screen overlay. Falls back to
   *  using karaoke segment texts when empty. */
  headlines?: string[];
  sceneImages: string[];
  durationFrames: number;
  cutIntervalFrames: number;
}

/**
 * Per-cut tile: image with slow Ken Burns zoom + cinematic color grade + vignette.
 * Each tile lives inside a <Sequence> so useCurrentFrame() is sequence-relative.
 */
const HookCut: React.FC<{ src: string; durationFrames: number }> = ({ src, durationFrames }) => {
  const frame = useCurrentFrame();
  // Gentle zoom 1.0 → 1.06 over the cut. Half the previous rate — earlier
  // 1.12 felt too aggressive when the same image repeated within a hook.
  const scale = interpolate(frame, [0, durationFrames], [1.0, 1.06], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <Img
        src={staticFile(src)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          // Mild darkening + slight saturation boost. Not so dark it kills the image —
          // headlines and karaoke read against the vignette below.
          filter: "saturate(1.05) contrast(1.12) brightness(0.7)",
          transform: `scale(${scale})`,
          transformOrigin: "center center",
        }}
      />
      {/* Strong vignette — darkens edges so center text reads cleanly */}
      <AbsoluteFill style={{
        background: "radial-gradient(ellipse at center, transparent 35%, rgba(0,0,0,0.72) 100%)",
        pointerEvents: "none",
      }}/>
    </AbsoluteFill>
  );
};

/**
 * Pick a giant background symbol per headline based on text content. Questions
 * get "?", reveals/twists get "!", everything else gets ◆.
 */
function deriveMotif(text: string): string {
  if (/[？?]/.test(text)) return "?";
  if (/[！!]/.test(text) || /(真相|其實|竟然|原來|揭|爆|曝)/.test(text)) return "!";
  return "◆";
}

/**
 * Animated red emphasis bar that sweeps left → right under the headline.
 * Inspired by variety-show「重點」strap. Sweep completes in the first 0.4s,
 * then holds.
 */
const EmphasisBar: React.FC<{ localFrame: number; segDuration: number; fps: number }> = ({
  localFrame, segDuration, fps,
}) => {
  const sweepFrames = Math.round(fps * 0.4);
  const exitFrames = Math.round(fps * 0.2);
  const width = interpolate(localFrame, [0, sweepFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = interpolate(
    localFrame,
    [0, Math.round(fps * 0.1), Math.max(0, segDuration - exitFrames), segDuration],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: "calc(50% + 110px)",
        transform: "translateX(-50%)",
        width: `${width * 60}%`,
        height: 18,
        background: "linear-gradient(90deg, transparent 0%, #ff2d3d 18%, #ff2d3d 82%, transparent 100%)",
        boxShadow: "0 0 24px rgba(255,45,61,0.7)",
        opacity,
      }}
    />
  );
};

/**
 * Build phrase-with-timing list. When director provides explicit `headlines`
 * (short punch phrases), distribute them evenly across the hook duration.
 * Otherwise fall back to using karaoke segment text + its native timing
 * (which usually means longer, sentence-length text per segment).
 */
function buildPhraseSchedule(
  headlines: string[],
  segments: KaraokeSegment[],
  durationFrames: number,
  fps: number,
): Array<{ text: string; startFrame: number; endFrame: number }> {
  if (headlines.length > 0) {
    // Even slices across hook duration. Last slice extends to end.
    const slice = Math.floor(durationFrames / headlines.length);
    return headlines.map((text, i) => ({
      text,
      startFrame: i * slice,
      endFrame: i === headlines.length - 1 ? durationFrames : (i + 1) * slice,
    }));
  }
  // Fallback: karaoke segment text + segment timing.
  return segments.map((s) => ({
    text: s.text,
    startFrame: Math.round(s.start_sec * fps),
    endFrame: Math.round(s.end_sec * fps),
  }));
}

/**
 * Big dramatic center-screen headline that switches per phrase. Each phrase
 * fades + zooms in, holds, fades out. Creates trailer-style 賣關子 punch lines
 * layered over the quick-cut montage.
 */
const HookHeadlines: React.FC<{
  phrases: Array<{ text: string; startFrame: number; endFrame: number }>;
  fps: number;
}> = ({ phrases, fps }) => {
  const frame = useCurrentFrame();

  const active = phrases.find((p) => frame >= p.startFrame && frame < p.endFrame);
  if (!active) return null;

  const segDuration = active.endFrame - active.startFrame;
  const localFrame = frame - active.startFrame;

  // Entrance fade + zoom-in over first 0.28s; exit fade over last 0.2s.
  const fadeInFrames = Math.round(fps * 0.28);
  const fadeOutFrames = Math.round(fps * 0.2);
  const opacity = interpolate(
    localFrame,
    [0, fadeInFrames, Math.max(fadeInFrames, segDuration - fadeOutFrames), segDuration],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const scale = interpolate(localFrame, [0, fadeInFrames], [0.85, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Adaptive font size: short punch phrases (≤6 chars) can be huge; longer
  // fallback text shrinks so it doesn't wrap awkwardly.
  const charCount = [...active.text].length;
  const fontSize = charCount <= 6 ? 180 : charCount <= 10 ? 130 : 96;

  const motif = deriveMotif(active.text);
  // Motif scale animates: 0 → 1 over 0.4s (slightly behind headline entrance)
  const motifFrames = Math.round(fps * 0.4);
  const motifScale = interpolate(localFrame, [0, motifFrames], [0.6, 1.0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const motifOpacity = interpolate(
    localFrame,
    [Math.round(fps * 0.05), motifFrames, Math.max(motifFrames, segDuration - fadeOutFrames), segDuration],
    [0, 0.18, 0.18, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      {/* Giant background motif — sits behind the headline */}
      <div
        style={{
          position: "absolute",
          fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
          fontWeight: 900,
          fontSize: 1080,
          color: motif === "?" ? "#FFEC4A" : motif === "!" ? "#ff2d3d" : "#FFEC4A",
          opacity: motifOpacity,
          transform: `scale(${motifScale})`,
          textShadow: "0 0 60px rgba(0,0,0,0.9)",
          lineHeight: 1,
          userSelect: "none",
        }}
      >
        {motif}
      </div>

      {/* Headline text — front layer. No stroke (eats into Chinese stroke joints);
       *  legibility comes from stacked drop shadow + soft dark halo. */}
      <div
        style={{
          fontSize,
          // Distinct from subtitle (Noto Serif TC) — heavy sans-serif for
          // variety-show / 綜藝預告片 punch.
          fontFamily: '"Noto Sans TC", "PingFang TC", sans-serif',
          fontWeight: 900,
          color: "#FFEC4A",
          textShadow: [
            "0 6px 0 rgba(0,0,0,0.9)",     // hard shadow drop (3D plate feel)
            "0 10px 22px rgba(0,0,0,0.85)", // soft cast shadow
            "0 0 28px rgba(0,0,0,0.7)",    // dark halo behind for legibility
          ].join(", "),
          opacity,
          transform: `scale(${scale})`,
          textAlign: "center",
          padding: "0 140px",
          lineHeight: 1.15,
          letterSpacing: charCount <= 6 ? 6 : 3,
          zIndex: 1,
        }}
      >
        {active.text}
      </div>

      {/* Red emphasis bar sweeping under the headline */}
      <EmphasisBar localFrame={localFrame} segDuration={segDuration} fps={fps} />
    </AbsoluteFill>
  );
};

/**
 * Cold-open hook (賣關子). Layers from back to front:
 *   1. Quick-cut montage of scene images with Ken Burns + crushed-shadow grade
 *   2. Center-screen big dramatic headlines that switch per karaoke segment
 *   3. Bottom karaoke subtitle (same style as content scenes)
 *
 * Render order in LongVideo: HookSequence → IntroSequence → scenes → OutroSequence.
 */
export const HookSequence: React.FC<HookSequenceProps> = ({
  audioPath,
  karaoke,
  headlines = [],
  sceneImages,
  durationFrames,
  cutIntervalFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Adaptive cut planning. Three constraints applied in order:
  //   1. config preference (cutIntervalFrames)
  //   2. each image used at most CUTS_PER_IMAGE times (avoid rapid A/B/A/B
  //      strobe when image pool is small)
  //   3. each cut held at least MIN_SEC_PER_CUT (avoid strobe regardless)
  // Then redistribute cut duration evenly across hook so cuts fill the segment.
  const MIN_SEC_PER_CUT = 3.0;
  const CUTS_PER_IMAGE = 2;
  const minCutFrames = Math.round(MIN_SEC_PER_CUT * fps);
  const imageCount = Math.max(1, sceneImages.length);
  const targetCutCount = Math.max(1, Math.min(
    Math.ceil(durationFrames / cutIntervalFrames),
    imageCount * CUTS_PER_IMAGE,
    Math.max(1, Math.floor(durationFrames / minCutFrames)),
  ));
  const actualCutFrames = Math.floor(durationFrames / targetCutCount);

  const samples: string[] = [];
  if (sceneImages.length > 0) {
    for (let i = 0; i < targetCutCount; i++) {
      samples.push(sceneImages[i % sceneImages.length]);
    }
  }

  // Last 0.4s fade out
  const fadeOutStart = durationFrames - Math.round(fps * 0.4);
  const fadeOut = interpolate(frame, [fadeOutStart, durationFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ background: "#000", opacity: fadeOut }}>
      <Audio src={staticFile(audioPath)} />
      {samples.map((img, i) => (
        <Sequence
          key={i}
          from={i * actualCutFrames}
          durationInFrames={i === samples.length - 1 ? durationFrames - i * actualCutFrames : actualCutFrames}
        >
          <HookCut src={img} durationFrames={actualCutFrames} />
        </Sequence>
      ))}
      {/* Center dramatic headlines layered above the cuts */}
      <HookHeadlines
        phrases={buildPhraseSchedule(headlines, karaoke, durationFrames, fps)}
        fps={fps}
      />
      {/* Bottom karaoke subtitle — same style as content scenes (smaller, position bottom) */}
      <KaraokeSubtitle
        segments={karaoke}
        position="bottom"
        fontSize={56}
        sceneOffsetSec={0}
      />
    </AbsoluteFill>
  );
};

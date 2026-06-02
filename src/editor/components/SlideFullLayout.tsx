/**
 * SlideFullLayout — used when a scene shows a real diagram that deserves full visibility.
 *
 *  - No ContentCard overlay
 *  - Slide image fills the viewport (fit: contain with breathing padding)
 *  - Blurred image as backdrop to fill letterbox
 *  - Karaoke subtitles still render (via parent composition)
 *  - Per-sentence highlight: when a karaoke segment has `active_region_id`,
 *    a glowing border animates on that region of the underlying image
 *  - Gentle pan: when the active region changes, slowly translate + mild zoom
 *    toward the region's center for emphasis
 *
 * Takes `audioStartDelayFrames` so the start-of-scene transition lead is
 * properly aligned with when the narration actually begins.
 */
import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { SceneAssets, DiagramRegion, KaraokeSegment } from "../../types";
import { useBrand } from "../hooks/useBrand";
import { RegionHighlight } from "./RegionHighlight";

interface Props {
  scene: SceneAssets;
  totalScenes: number;
  audioStartDelayFrames: number;
  karaokeSegments?: KaraokeSegment[];
}

/**
 * Compute the rendered image rect assuming object-fit: contain within the inner padded box.
 * Given viewport (W,H) with padding and image aspect ratio.
 */
function computeContainedRect(
  imgW: number,
  imgH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): { x: number; y: number; w: number; h: number } {
  const boxAspect = boxW / boxH;
  const imgAspect = imgW / imgH;
  let w: number, h: number;
  if (imgAspect > boxAspect) {
    // constrained by width
    w = boxW;
    h = boxW / imgAspect;
  } else {
    h = boxH;
    w = boxH * imgAspect;
  }
  return {
    x: boxX + (boxW - w) / 2,
    y: boxY + (boxH - h) / 2,
    w,
    h,
  };
}

export const SlideFullLayout: React.FC<Props> = ({
  scene,
  totalScenes,
  audioStartDelayFrames,
  karaokeSegments,
}) => {
  const frame = useCurrentFrame();
  const { fps, width: vpW, height: vpH, durationInFrames } = useVideoConfig();
  const brand = useBrand();

  const regions = scene.regions ?? [];
  const imageSize = scene.image_size ?? { w: 1920, h: 1080 };
  const byId = new Map(regions.map((r) => [r.id, r]));

  // Time in the scene relative to where the narration starts (after audio delay)
  const narrationFrame = Math.max(0, frame - audioStartDelayFrames);
  const narrationSec = narrationFrame / fps;

  // Find the active segment for current narration time
  let activeSegment: KaraokeSegment | undefined;
  let activeSegmentIdx = -1;
  if (karaokeSegments) {
    for (let i = 0; i < karaokeSegments.length; i++) {
      const s = karaokeSegments[i];
      if (narrationSec >= s.start_sec && narrationSec < s.end_sec) {
        activeSegment = s;
        activeSegmentIdx = i;
        break;
      }
    }
  }
  const activeRegion: DiagramRegion | undefined = activeSegment?.active_region_id
    ? byId.get(activeSegment.active_region_id)
    : undefined;

  // Layout geometry: padding 80px, leave 140px at bottom for subtitles
  const padX = 80;
  const padTop = 60;
  const padBottom = 140;
  const boxX = padX;
  const boxY = padTop;
  const boxW = vpW - padX * 2;
  const boxH = vpH - padTop - padBottom;

  const imageRect = computeContainedRect(imageSize.w, imageSize.h, boxX, boxY, boxW, boxH);

  // Scene-level Ken Burns: 1.0 → 1.03 linear over the entire scene duration.
  // One-shot forward motion — no oscillation, no per-region jumps → never jitters.
  // (Previous version tied zoom + pan to activeRegion, which caused visible shaking
  //  every time the active region changed or the pan rolling-window reset.)
  const kbScale = interpolate(frame, [0, durationInFrames], [1.0, 1.03], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Compute segment-relative frame for highlight animation
  let highlightProps: {
    region: DiagramRegion;
    startFrame: number;
    activeFrames: number;
  } | null = null;
  if (activeRegion && activeSegment) {
    const segStartFrame = Math.floor(activeSegment.start_sec * fps) + audioStartDelayFrames;
    const segEndFrame = Math.floor(activeSegment.end_sec * fps) + audioStartDelayFrames;
    highlightProps = {
      region: activeRegion,
      startFrame: segStartFrame,
      activeFrames: segEndFrame - segStartFrame,
    };
  }

  return (
    <AbsoluteFill style={{ backgroundColor: brand.colors.secondary }}>
      {/* Blurred backdrop */}
      <AbsoluteFill>
        <Img
          src={staticFile(scene.image_path)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            filter: "blur(40px) brightness(0.4) saturate(1.3)",
          }}
        />
      </AbsoluteFill>

      {/* Slide image — scene-level Ken Burns only, no per-region pan/zoom (prevents jitter) */}
      <AbsoluteFill
        style={{
          transform: `scale(${kbScale})`,
          transformOrigin: "center center",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: imageRect.x,
            top: imageRect.y,
            width: imageRect.w,
            height: imageRect.h,
          }}
        >
          <Img
            src={staticFile(scene.image_path)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "fill",
              borderRadius: 8,
              boxShadow: "0 20px 60px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05)",
            }}
          />
        </div>

        {/* Region highlight overlay */}
        {highlightProps && (
          <Sequence
            from={highlightProps.startFrame}
            durationInFrames={highlightProps.activeFrames}
          >
            <RegionHighlight
              region={highlightProps.region}
              imageRect={imageRect}
              activeFrames={highlightProps.activeFrames}
              accentColor={brand.colors.accent}
            />
          </Sequence>
        )}
      </AbsoluteFill>

      {/* Scene indicator (bottom-left, minimal) */}
      <div
        style={{
          position: "absolute",
          left: 48,
          bottom: 32,
          fontFamily: brand.typography.subtitle,
          color: "rgba(255,255,255,0.7)",
          fontSize: 22,
          letterSpacing: 2,
          textShadow: "0 2px 8px rgba(0,0,0,0.8)",
        }}
      >
        {String(scene.scene_number).padStart(2, "0")} / {String(totalScenes).padStart(2, "0")}
      </div>

      {/* Active region label (top-right, hints what's being discussed) */}
      {activeRegion && (
        <div
          style={{
            position: "absolute",
            top: 28,
            right: 48,
            padding: "8px 16px",
            fontFamily: brand.typography.subtitle,
            color: brand.colors.accent,
            fontSize: 20,
            backgroundColor: "rgba(0,0,0,0.55)",
            borderRadius: 6,
            border: `1px solid ${brand.colors.accent}aa`,
            letterSpacing: 1,
          }}
        >
          ▶ {activeRegion.label}
        </div>
      )}

      {/* Audio */}
      {scene.audio_path && (
        <Sequence from={audioStartDelayFrames}>
          <Audio
            src={staticFile(scene.audio_path)}
            startFrom={0}
            volume={(f) => {
              const fadeInFrames = fps * 0.25;
              if (f < fadeInFrames) return f / fadeInFrames;
              return 1;
            }}
          />
        </Sequence>
      )}
    </AbsoluteFill>
  );
};

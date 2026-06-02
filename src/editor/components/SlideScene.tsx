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
import type { SceneAssets, KaraokeSegment } from "../../types";
import { computeFocusTransform, gateFocusRegions } from "../region-transform";
import { useBrand } from "../hooks/useBrand";
import { ContentCard } from "./ContentCard";
import { SlideFullLayout } from "./SlideFullLayout";

interface SlideSceneProps {
  scene: SceneAssets;
  kenBurns: boolean;
  totalScenes?: number;
  /** Frames to delay audio start so voice doesn't pop in during incoming transition. */
  audioStartDelayFrames?: number;
  /** Karaoke segments for this scene (needed by SlideFullLayout for per-sentence region highlight). */
  karaokeSegments?: KaraokeSegment[];
}

const ease = (p: number): number =>
  p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;

export const SlideScene: React.FC<SlideSceneProps> = ({
  scene,
  kenBurns,
  totalScenes = 1,
  audioStartDelayFrames = 0,
  karaokeSegments,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps, width: vw, height: vh } = useVideoConfig();
  const brand = useBrand();

  const hasImage = Boolean(scene.image_path && scene.image_path.length > 0);
  const hasContent = !!scene.content;
  const imageSource = scene.image_source ?? (hasImage ? "generated" : "none");
  const sceneType = scene.content?.scene_type ?? "content";

  // Decide layout per scene_type and image_source
  // - Explicit scene.layout="slide-full" → SlideFullLayout (no overlay, region highlights)
  // - Real slides + title/cta → Hero (AI bg or gradient + big title overlay)
  // - Real slides + content/summary → Slide layout (full slide + blurred backdrop + lower-third)
  // - AI image (generated) → Slide background + content card overlay
  // - No image → Content card fullscreen
  let layout: "slide-full" | "hero" | "slide" | "ai-overlay" | "card";
  if (scene.layout === "slide-full" && hasImage) {
    layout = "slide-full";
  } else if (imageSource === "none" || !hasImage) {
    layout = "card";
  } else if (imageSource === "slide") {
    layout = sceneType === "title" || sceneType === "cta" ? "hero" : "slide";
  } else {
    layout = "ai-overlay";
  }

  // Common: fade-in for first 0.4s, fade-out for last 0.3s
  const fadeIn = ease(
    interpolate(frame, [0, fps * 0.4], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );
  const fadeOut = interpolate(
    frame,
    [durationInFrames - fps * 0.3, durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const sceneOpacity = Math.min(fadeIn, fadeOut);

  // Ken Burns / region zoom: delegate to computeFocusTransform for region-aware behaviour.
  const kenBurnsTarget = kenBurns ? 1.08 : 1.0;
  const gated = React.useMemo(
    () =>
      gateFocusRegions(
        scene.content?.focus_regions ?? [],
        scene.image_width,
        scene.image_height,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.content?.focus_regions, scene.image_width, scene.image_height],
  );
  // Fire log once per mount, not per frame (would spam at 30fps).
  React.useEffect(() => {
    if (gated.failClosed) {
      console.error(
        `[SlideScene] scene ${scene.scene_number}: focus_regions present but image_width/height invalid. ` +
          `Falling back to uniform Ken Burns.`,
      );
    }
  }, [gated.failClosed, scene.scene_number]);

  const focusTransform = computeFocusTransform({
    frame,
    fps,
    durationInFrames,
    regions: gated.regions,
    kenBurnsScale: kenBurnsTarget,
    viewport: { width: vw, height: vh },
    // Viewport-as-image-dim fallback is safe ONLY here because gateFocusRegions guarantees
    // regions is [] when dims are invalid. The no-region path is letterbox-agnostic.
    image: { width: scene.image_width ?? vw, height: scene.image_height ?? vh },
  });
  const kbScale = focusTransform.scale;
  const kbOriginX = focusTransform.originX;
  const kbOriginY = focusTransform.originY;

  return (
    <AbsoluteFill style={{ backgroundColor: brand.colors.secondary, opacity: sceneOpacity }}>
      {layout === "slide-full" && (
        <SlideFullLayout
          scene={scene}
          totalScenes={totalScenes}
          audioStartDelayFrames={audioStartDelayFrames}
          karaokeSegments={karaokeSegments}
        />
      )}
      {layout === "hero" && (
        <HeroLayout
          scene={scene}
          totalScenes={totalScenes}
          kbScale={kbScale}
          kbOriginX={kbOriginX}
          kbOriginY={kbOriginY}
          frame={frame}
          fps={fps}
        />
      )}
      {layout === "slide" && (
        <SlideLayout
          scene={scene}
          totalScenes={totalScenes}
          kbScale={kbScale}
          kbOriginX={kbOriginX}
          kbOriginY={kbOriginY}
          frame={frame}
          fps={fps}
        />
      )}
      {layout === "ai-overlay" && hasContent && (
        <>
          <BlurredBackdrop imagePath={scene.image_path} kbScale={kbScale} />
          <Img
            src={staticFile(scene.image_path)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${kbScale})`,
              transformOrigin: `${kbOriginX * 100}% ${kbOriginY * 100}%`,
            }}
          />
          <ContentCard
            content={scene.content!}
            sceneNumber={scene.scene_number}
            totalScenes={totalScenes}
            overlay={true}
          />
        </>
      )}
      {layout === "card" && hasContent && (
        <ContentCard
          content={scene.content!}
          sceneNumber={scene.scene_number}
          totalScenes={totalScenes}
          overlay={false}
        />
      )}

      {scene.audio_path && layout !== "slide-full" && (
        <Sequence from={audioStartDelayFrames}>
          <Audio
            src={staticFile(scene.audio_path)}
            startFrom={0}
            volume={(f) => {
              // Fade in over first 0.25s (transition is done by now, this is just smoothing)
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

/** Blurred + scaled version of slide image as backdrop (replaces black letterbox). */
const BlurredBackdrop: React.FC<{ imagePath: string; kbScale: number }> = ({
  imagePath,
  kbScale,
}) => {
  return (
    <AbsoluteFill>
      <Img
        src={staticFile(imagePath)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          filter: "blur(40px) brightness(0.5) saturate(1.4)",
          transform: `scale(${kbScale * 1.2})`,
          transformOrigin: "center center",
        }}
      />
    </AbsoluteFill>
  );
};

/** Standard slide content layout with blurred backdrop + slide centered with shadow. */
const SlideLayout: React.FC<{
  scene: SceneAssets;
  totalScenes: number;
  kbScale: number;
  kbOriginX: number;
  kbOriginY: number;
  frame: number;
  fps: number;
}> = ({ scene, totalScenes, kbScale, kbOriginX, kbOriginY, frame, fps }) => {
  const brand = useBrand();
  const slideOpacity = ease(
    interpolate(frame, [0, fps * 0.5], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  return (
    <>
      <BlurredBackdrop imagePath={scene.image_path} kbScale={kbScale} />

      {/* Centered slide image with drop shadow */}
      <AbsoluteFill
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "60px 80px 130px 80px",
          opacity: slideOpacity,
        }}
      >
        <Img
          src={staticFile(scene.image_path)}
          style={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            borderRadius: 8,
            boxShadow: "0 20px 60px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.05)",
            transform: `scale(${kbScale})`,
            transformOrigin: `${kbOriginX * 100}% ${kbOriginY * 100}%`,
          }}
        />
      </AbsoluteFill>

      {/* Lower-third decorative bar with scene info */}
      <LowerThird
        sceneNumber={scene.scene_number}
        totalScenes={totalScenes}
        title={scene.content?.title}
        frame={frame}
        fps={fps}
      />
    </>
  );
};

/** Hero layout for title/CTA scenes — slide as backdrop + dramatic overlay title. */
const HeroLayout: React.FC<{
  scene: SceneAssets;
  totalScenes: number;
  kbScale: number;
  kbOriginX: number;
  kbOriginY: number;
  frame: number;
  fps: number;
}> = ({ scene, totalScenes, kbScale, kbOriginX, kbOriginY, frame, fps }) => {
  const brand = useBrand();
  const hasContent = !!scene.content;

  return (
    <>
      {/* Use the slide as cover background (cropped, dimmed) */}
      <AbsoluteFill style={{ overflow: "hidden" }}>
        <Img
          src={staticFile(scene.image_path)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: `scale(${kbScale * 1.05})`,
            transformOrigin: `${kbOriginX * 100}% ${kbOriginY * 100}%`,
            filter: "brightness(0.45) saturate(1.2)",
          }}
        />
      </AbsoluteFill>

      {/* Vignette */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse at center, rgba(0,0,0,0) 30%, rgba(0,0,0,0.55) 100%)",
        }}
      />

      {hasContent && (
        <ContentCard
          content={scene.content!}
          sceneNumber={scene.scene_number}
          totalScenes={totalScenes}
          overlay={true}
        />
      )}
    </>
  );
};

/** Bottom decorative bar showing scene number + title accent. */
const LowerThird: React.FC<{
  sceneNumber: number;
  totalScenes: number;
  title?: string;
  frame: number;
  fps: number;
}> = ({ sceneNumber, totalScenes, title, frame, fps }) => {
  const brand = useBrand();
  const slideIn = ease(
    interpolate(frame, [fps * 0.2, fps * 0.8], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    }),
  );

  return (
    <div
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        padding: "16px 60px",
        display: "flex",
        alignItems: "center",
        gap: 24,
        background:
          "linear-gradient(0deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0) 100%)",
        opacity: slideIn,
      }}
    >
      {/* Accent bar */}
      <div
        style={{
          width: `${slideIn * 80}px`,
          height: 4,
          background: brand.colors.accent,
          borderRadius: 2,
          boxShadow: `0 0 12px ${brand.colors.accent}`,
        }}
      />

      {/* Scene counter */}
      <div
        style={{
          fontFamily: brand.typography.subtitle,
          fontSize: 22,
          color: brand.colors.text === "#2B2B2B" ? "#F5EFE6" : brand.colors.text,
          fontWeight: 700,
          letterSpacing: 2,
          opacity: slideIn,
          textShadow: "0 2px 8px rgba(0,0,0,0.85)",
        }}
      >
        {String(sceneNumber).padStart(2, "0")} / {String(totalScenes).padStart(2, "0")}
      </div>

      {/* Optional title chip */}
      {title && (
        <div
          style={{
            fontFamily: brand.typography.subtitle,
            fontSize: 22,
            color: brand.colors.text === "#2B2B2B" ? "#F5EFE6" : brand.colors.text,
            fontWeight: 500,
            opacity: slideIn * 0.85,
            textShadow: "0 2px 8px rgba(0,0,0,0.85)",
            maxWidth: "60%",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {title}
        </div>
      )}
    </div>
  );
};

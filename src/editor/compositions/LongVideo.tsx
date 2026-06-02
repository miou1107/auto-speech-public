import React from "react";
import { Audio, OffthreadVideo, Sequence, staticFile, useVideoConfig } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import type { BrandKit } from "../../brand/schema";
import type { KaraokeSegment, Manifest, SceneAssets } from "../../types";
import { defaultBrand } from "../../brand/defaults";
import { BrandContext } from "../hooks/useBrand";
import { SlideScene } from "../components/SlideScene";
import { KaraokeSubtitle } from "../components/KaraokeSubtitle";
import { IntroSequence } from "../components/IntroSequence";
import { OutroSequence } from "../components/OutroSequence";
import { HookSequence } from "../components/HookSequence";
import { Watermark } from "../components/Watermark";
import { FilmGrain } from "../components/FilmGrain";
import { AudioReactiveBar } from "../components/AudioReactiveBar";
import { inkDrop } from "../components/InkDropTransition";
import { BackgroundMusic } from "../components/BackgroundMusic";

export interface LongVideoProps {
  manifest: Manifest;
  brand?: BrandKit;
  /** Karaoke segments keyed by scene_number (number) or "hook" (string). */
  karaokeData?: Record<string | number, KaraokeSegment[]>;
  includeHook?: boolean;
  hookData?: {
    audioPath: string;
    karaokePath: string;
    durationSec: number;
    headlines?: string[];
  };
  includeIntro?: boolean;
  includeOutro?: boolean;
  transitions?: "fade" | "slide" | "none";
  kenBurns?: boolean;
  subtitlePosition?: "bottom" | "center";
  subtitleSize?: number;
}

export const LongVideo: React.FC<LongVideoProps> = (props) => {
  const { fps } = useVideoConfig();

  const {
    manifest,
    brand = defaultBrand,
    karaokeData = {},
    includeHook = false,
    hookData,
    includeIntro = true,
    includeOutro = true,
    transitions: transitionType = "fade",
    kenBurns = true,
    subtitlePosition = "bottom",
    subtitleSize = 48,
  } = props;

  const hookEnabled = includeHook && !!hookData;
  const hookDurationFrames = hookEnabled
    ? Math.round((hookData!.durationSec) * fps)
    : 0;
  const cutIntervalFrames = Math.max(
    1,
    Math.round((brand.hook.cut_interval ?? 1.3) * fps),
  );
  const introDurationFrames = includeIntro
    ? Math.round((brand.intro.duration ?? 3) * fps)
    : 0;
  const outroDurationFrames = includeOutro
    ? Math.round((brand.outro.duration ?? 5) * fps)
    : 0;
  const transitionDurationFrames = Math.round(
    (brand.transitions.duration ?? 0.8) * fps
  );

  // Boundaries for BGM ducking. Remotion's <TransitionSeries> total length is the sum
  // of its Sequence durations (transitions overlap, do not add frames), so the outro
  // sequence begins at introDurationFrames + sum(scene.duration_sec) * fps.
  //
  // Within each scene, the actual narration audio starts `audioStartDelayFrames`
  // (= transitionDurationFrames) into the scene and ends BREATHING_TAIL_SEC before
  // the scene's visual end — see buildManifestStep in pipeline.ts. We push the
  // duck-in / duck-out boundaries inward by those amounts so the music is loud
  // exactly where there's no voice, not a rough half-second off.
  const BREATHING_TAIL_FRAMES = Math.round(0.5 * fps);
  const scenesTotalSec = manifest.scenes.reduce((s, sc) => s + sc.duration_sec, 0);
  // Hook (if present) sits at frame 0..hookDurationFrames; intro starts after.
  const hookEndFrame = hookDurationFrames;
  const introEndFrame =
    hookDurationFrames +
    introDurationFrames +
    (includeIntro ? transitionDurationFrames : 0);
  const outroStartFrame =
    hookDurationFrames +
    introDurationFrames +
    Math.round(scenesTotalSec * fps) -
    BREATHING_TAIL_FRAMES;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getPresentation = (idx: number, nextSceneType?: string): any => {
    if (transitionType === "none") return undefined;
    // Use InkDrop when entering a title/cta scene (chapter marker)
    if (nextSceneType === "title" || nextSceneType === "cta") {
      const originX = 0.3 + ((idx * 37) % 41) / 100;
      const originY = 0.3 + ((idx * 53) % 41) / 100;
      return inkDrop({ originX, originY, inkColor: "#0a0a0a" });
    }
    if (transitionType === "slide") return slide();
    return fade();
  };

  const introPresentation = fade();

  // Build cumulative offset tracking for karaoke. Hook subtitles are rendered
  // inside HookSequence so we just skip past hook + intro for scene timing.
  let cumulativeOffsetSec =
    (hookEnabled ? hookData!.durationSec : 0) +
    (includeIntro ? brand.intro.duration ?? 3 : 0);

  const sceneImages = manifest.scenes
    .map((s) => s.image_path)
    .filter((p): p is string => !!p);
  const hookKaraoke = karaokeData["hook"] ?? [];

  return (
    <BrandContext.Provider value={brand}>
      <BackgroundMusic
        hookEndFrame={hookEndFrame}
        introEndFrame={introEndFrame}
        outroStartFrame={outroStartFrame}
      />
      <Watermark />
      <TransitionSeries>
        {hookEnabled && (
          <TransitionSeries.Sequence durationInFrames={hookDurationFrames}>
            <HookSequence
              audioPath={hookData!.audioPath}
              karaoke={hookKaraoke}
              headlines={hookData!.headlines ?? []}
              sceneImages={sceneImages}
              durationFrames={hookDurationFrames}
              cutIntervalFrames={cutIntervalFrames}
            />
          </TransitionSeries.Sequence>
        )}

        {hookEnabled && includeIntro && (
          <TransitionSeries.Transition
            timing={linearTiming({ durationInFrames: transitionDurationFrames })}
            presentation={introPresentation}
          />
        )}

        {includeIntro && (
          <TransitionSeries.Sequence durationInFrames={introDurationFrames}>
            {brand.intro.video_path ? (
              <OffthreadVideo src={staticFile(brand.intro.video_path)} />
            ) : (
              <IntroSequence />
            )}
          </TransitionSeries.Sequence>
        )}

        {includeIntro && (
          <TransitionSeries.Transition
            timing={linearTiming({ durationInFrames: transitionDurationFrames })}
            presentation={introPresentation}
          />
        )}

        {manifest.scenes.map((scene: SceneAssets, sceneIdx: number) => {
          const sceneDurationFrames = Math.round(scene.duration_sec * fps);
          const sceneKaraoke = karaokeData[scene.scene_number] ?? [];
          const sceneOffset = cumulativeOffsetSec;
          cumulativeOffsetSec += scene.duration_sec;

          const nextScene = manifest.scenes[sceneIdx + 1];
          const presentationForNext = getPresentation(
            sceneIdx,
            nextScene?.content?.scene_type,
          );

          const el = (
            <React.Fragment key={scene.scene_number}>
              <TransitionSeries.Sequence durationInFrames={sceneDurationFrames}>
                <SlideScene
                  scene={scene}
                  kenBurns={kenBurns}
                  totalScenes={manifest.scenes.length}
                  audioStartDelayFrames={transitionDurationFrames}
                  karaokeSegments={sceneKaraoke}
                />
                {/* Audio-reactive bar disabled — per-frame FFT was causing jank */}
                {/* Scene transition whoosh (first 0.3s) */}
                <Sequence from={0} durationInFrames={Math.round(fps * 0.3)}>
                  <Audio
                    src={staticFile("brands/default/sfx/transition.mp3")}
                    volume={0.4}
                  />
                </Sequence>
                {sceneKaraoke.length > 0 && (
                  <Sequence from={transitionDurationFrames} durationInFrames={sceneDurationFrames - transitionDurationFrames}>
                    <KaraokeSubtitle
                      segments={sceneKaraoke}
                      position={subtitlePosition}
                      fontSize={subtitleSize}
                      sceneOffsetSec={sceneOffset}
                    />
                  </Sequence>
                )}
              </TransitionSeries.Sequence>
              {(sceneIdx < manifest.scenes.length - 1 || includeOutro) &&
                presentationForNext && (
                  <TransitionSeries.Transition
                    timing={linearTiming({
                      durationInFrames: transitionDurationFrames,
                    })}
                    presentation={presentationForNext}
                  />
                )}
            </React.Fragment>
          );

          return el;
        })}

        {includeOutro && (
          <TransitionSeries.Sequence durationInFrames={outroDurationFrames}>
            {brand.outro.video_path ? (
              <OffthreadVideo src={staticFile(brand.outro.video_path)} />
            ) : (
              <OutroSequence />
            )}
          </TransitionSeries.Sequence>
        )}
      </TransitionSeries>
      {/* Global film grain overlay — last so it sits above everything */}
      <FilmGrain intensity={0.05} />
    </BrandContext.Provider>
  );
};

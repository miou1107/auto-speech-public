import React from "react";
import { Audio, staticFile, useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { useBrand } from "../hooks/useBrand";
import { buildDuckingEnvelope } from "./ducking-envelope";

interface BackgroundMusicProps {
  /** Frame index where hook ends / intro begins. 0 if no hook. Hook always has narration. */
  hookEndFrame?: number;
  /** Frame index where intro ends / scene narration begins. 0 if no intro. */
  introEndFrame?: number;
  /** Frame index where scene narration ends / outro begins. If unset, treated as durationInFrames. */
  outroStartFrame?: number;
}

/**
 * Background music layer with audio ducking.
 *
 * Volume envelope:
 *   - Overall fade-in (fade_in_sec) at video start
 *   - `volume_idle` during intro + outro (no narration) — louder
 *   - `volume_ducked` during scenes (narration) — lower, smooth ramps between
 *   - Overall fade-out (fade_out_sec) at video end
 *
 * Falls back to legacy single `volume` if idle/ducked not configured.
 */
export const BackgroundMusic: React.FC<BackgroundMusicProps> = ({
  hookEndFrame = 0,
  introEndFrame = 0,
  outroStartFrame,
}) => {
  const brand = useBrand();
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const music = brand.background_music;
  if (!music?.path) return null;

  const legacyVolume = music.volume ?? 0.12;
  const vIdle = music.volume_idle ?? legacyVolume;
  const vDucked = music.volume_ducked ?? legacyVolume;
  const duckRamp = Math.round((music.duck_transition_sec ?? 0.8) * fps);

  const fadeInFrames = Math.round((music.fade_in_sec ?? 2) * fps);
  const fadeOutFrames = Math.round((music.fade_out_sec ?? 3) * fps);
  const outroStart = outroStartFrame ?? durationInFrames;

  // Ducking envelope keyframes (built by a pure helper so preview clips, where
  // durationInFrames < outroStart, don't crash `interpolate()` with a
  // non-monotonic input range). See ducking-envelope.ts for semantics.
  const halfRamp = Math.floor(duckRamp / 2);
  const { keyframes, values } = buildDuckingEnvelope({
    hookEndFrame,
    introEndFrame,
    outroStart,
    durationInFrames,
    halfRamp,
    vIdle,
    vDucked,
  });

  const duckedVolume = interpolate(frame, keyframes, values, {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Overall fade-in / fade-out
  const fadeIn = interpolate(frame, [0, fadeInFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const fadeOut = interpolate(
    frame,
    [durationInFrames - fadeOutFrames, durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const envelope = Math.min(fadeIn, fadeOut);

  const volume = duckedVolume * envelope;

  return <Audio src={staticFile(music.path)} volume={volume} loop />;
};

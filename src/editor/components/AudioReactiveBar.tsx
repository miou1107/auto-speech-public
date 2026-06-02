import React from "react";
import { useCurrentFrame, useVideoConfig, staticFile } from "remotion";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import type { SceneAssets } from "../../types";
import { useBrand } from "../hooks/useBrand";

/**
 * Thin golden bar that pulses its width with audio amplitude.
 * Drives from the current scene's audio. Subtle motion adds "alive" feel
 * without distracting from content.
 */
interface AudioReactiveBarProps {
  audioPath: string | null;
  position?: "top" | "bottom";
}

export const AudioReactiveBar: React.FC<AudioReactiveBarProps> = ({
  audioPath,
  position = "top",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const brand = useBrand();

  // Load audio data for reactive visualization
  // useAudioData requires a string URL, so we guard with ternary + fallback
  const audioUrl = audioPath ? staticFile(audioPath) : "";
  const audioData = useAudioData(audioUrl || "data:audio/mp3;base64,");

  if (!audioPath || !audioData) {
    return null;
  }

  const bins = visualizeAudio({
    fps,
    frame,
    audioData,
    numberOfSamples: 16,
  });

  // Average mid-range bins (skip very low + very high for speech clarity)
  const mid = bins.slice(2, 10);
  const amplitude = mid.reduce((a, b) => a + b, 0) / mid.length;
  // Scale amplitude: base line visible + amplitude expands
  const scale = 0.4 + Math.min(1, amplitude * 12) * 0.6;

  const positionStyle: React.CSSProperties =
    position === "top"
      ? { top: 0, left: 0, right: 0 }
      : { bottom: 0, left: 0, right: 0 };

  return (
    <div
      style={{
        position: "absolute",
        ...positionStyle,
        height: 3,
        pointerEvents: "none",
        display: "flex",
        justifyContent: "center",
        zIndex: 50,
      }}
    >
      <div
        style={{
          width: `${scale * 80}%`,
          height: 3,
          background: `linear-gradient(90deg, transparent 0%, ${brand.colors.accent} 30%, ${brand.colors.accent} 70%, transparent 100%)`,
          boxShadow: `0 0 12px ${brand.colors.accent}`,
          // NB: CSS transitions don't apply in Remotion (frame-by-frame render) — animate via frame-based interpolate if needed
        }}
      />
    </div>
  );
};

import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";

interface FilmGrainProps {
  intensity?: number;
  seed?: number;
}

/**
 * Subtle film grain overlay. To avoid per-frame SVG filter recomputation
 * (which causes stutter), the noise seed only changes every N frames —
 * giving a flicker-every-so-often feel rather than continuous noise animation.
 */
export const FilmGrain: React.FC<FilmGrainProps> = ({
  intensity = 0.05,
  seed = 42,
}) => {
  const frame = useCurrentFrame();
  // Only change seed every 6 frames (~10Hz at 30fps) to reduce repaints
  const grainSeed = Math.floor(frame / 6) + seed;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: "none",
        mixBlendMode: "overlay",
        opacity: intensity,
        zIndex: 1000,
      }}
    >
      <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        <filter id="grain-static">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="2"
            stitchTiles="stitch"
            seed={grainSeed}
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain-static)" />
      </svg>
    </AbsoluteFill>
  );
};

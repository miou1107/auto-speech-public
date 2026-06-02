import React from "react";
import { Sequence, useVideoConfig } from "remotion";
import type { BrandKit } from "../../brand/schema";
import type { KaraokeSegment, SceneAssets } from "../../types";
import { defaultBrand } from "../../brand/defaults";
import { BrandContext } from "../hooks/useBrand";
import { SlideScene } from "../components/SlideScene";
import { KaraokeSubtitle } from "../components/KaraokeSubtitle";
import { EndCard } from "../components/EndCard";

export interface ShortVideoProps {
  scene: SceneAssets;
  brand?: BrandKit;
  karaoke?: KaraokeSegment[];
  showEndCard?: boolean;
  subtitleSize?: number;
  ctaText?: string;
}

const END_CARD_DURATION_SEC = 3;

export const ShortVideo: React.FC<ShortVideoProps> = (props) => {
  const { fps } = useVideoConfig();

  const {
    scene,
    brand = defaultBrand,
    karaoke = [],
    showEndCard = true,
    subtitleSize = 48,
    ctaText,
  } = props;

  const sceneDurationFrames = Math.round(scene.duration_sec * fps);
  const endCardFrames = Math.round(END_CARD_DURATION_SEC * fps);

  return (
    <BrandContext.Provider value={brand}>
      <Sequence from={0} durationInFrames={sceneDurationFrames}>
        <SlideScene scene={scene} kenBurns={false} />
        {karaoke.length > 0 && (
          <KaraokeSubtitle
            segments={karaoke}
            position="center"
            fontSize={subtitleSize}
            sceneOffsetSec={0}
          />
        )}
      </Sequence>
      {showEndCard && (
        <Sequence from={sceneDurationFrames - endCardFrames} durationInFrames={endCardFrames}>
          <EndCard ctaText={ctaText} />
        </Sequence>
      )}
    </BrandContext.Provider>
  );
};

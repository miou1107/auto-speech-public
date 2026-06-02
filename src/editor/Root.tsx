import React from "react";
import { Composition, registerRoot, staticFile } from "remotion";
import { LongVideo } from "./compositions/LongVideo";
import { ShortVideo } from "./compositions/ShortVideo";
import { IntroSequence } from "./components/IntroSequence";
import { OutroSequence } from "./components/OutroSequence";
import { HookSequence } from "./components/HookSequence";
import { Thumbnail } from "./components/Thumbnail";
import { BrandContext } from "./hooks/useBrand";
import { defaultBrand } from "../brand/defaults";

// Load Google Fonts for Remotion rendering
const fontUrl =
  "https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@300;400;600;900&family=Noto+Sans+TC:wght@400;500;700;900&family=LXGW+WenKai+TC:wght@400;700&display=swap";
const fontLink = document.createElement("link");
fontLink.href = fontUrl;
fontLink.rel = "stylesheet";
document.head.appendChild(fontLink);

const emptyManifest = {
  title: "",
  description: "",
  tags: [],
  language: "zh-TW",
  brand: "default",
  scenes: [],
  output_dir: "",
};

const emptyScene = {
  scene_number: 1,
  image_path: "",
  audio_path: null,
  timing_path: null,
  karaoke_path: null,
  duration_sec: 5,
};

// Preview brand override — matches brands/default/brand.yaml so the standalone
// IntroPreview / OutroPreview compositions render with the correct cream palette
// and serif typography. Used by `npx remotion still` for design iteration.
const previewBrand = {
  ...defaultBrand,
  name: "Default Channel",
  colors: {
    ...defaultBrand.colors,
    primary: "#A67C52",
    secondary: "#F5EFE6",
    accent: "#8B4513",
    text: "#2B2B2B",
    subtitle_bg: "rgba(245, 239, 230, 0.92)",
  },
  typography: {
    title: "Noto Serif TC",
    subtitle: "LXGW WenKai TC",
    subtitle_size: 44,
  },
};

const IntroPreview: React.FC = () => (
  <BrandContext.Provider value={previewBrand}>
    <IntroSequence />
  </BrandContext.Provider>
);

const OutroPreview: React.FC = () => (
  <BrandContext.Provider value={previewBrand}>
    <OutroSequence />
  </BrandContext.Provider>
);

// HookPreview — for `npx remotion still HookPreview` iteration. The real
// pipeline passes real audio, karaoke, and scene images at render time;
// this preview uses placeholders so the component renders without crashing.
const HookPreview: React.FC = () => (
  <BrandContext.Provider value={previewBrand}>
    <HookSequence
      audioPath="brands/default/sfx/intro.mp3"
      karaoke={[]}
      sceneImages={[]}
      durationFrames={300}
      cutIntervalFrames={39}
    />
  </BrandContext.Provider>
);

// ThumbnailPreview — design-time preview AND production render target for
// `auto-speech thumbnail` step. inputProps `headline`, `brandLine`,
// `characterPath`, `brand` override defaults below.
const ThumbnailPreviewInner: React.FC<{
  headline?: string;
  subline?: string;
  brandLine?: string;
  characterPath?: string;
  callouts?: string[];
  calloutStyle?: "tag" | "badge" | "minimal";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  brand?: any;
}> = ({ headline = "AI 不認識你", subline, brandLine, characterPath, callouts, calloutStyle, brand }) => (
  <BrandContext.Provider value={brand ?? previewBrand}>
    <Thumbnail
      headline={headline}
      subline={subline}
      brandLine={brandLine}
      characterPath={characterPath}
      callouts={callouts}
      calloutStyle={calloutStyle}
    />
  </BrandContext.Provider>
);

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="LongVideo"
        component={LongVideo as any}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{
          manifest: emptyManifest,
          brand: defaultBrand,
          karaokeData: {},
          includeIntro: true,
          includeOutro: true,
          transitions: "fade",
          kenBurns: true,
          subtitlePosition: "bottom",
          subtitleSize: 48,
        }}
      />
      <Composition
        id="ShortVideo"
        component={ShortVideo as any}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={{
          scene: emptyScene,
          brand: defaultBrand,
          karaoke: [],
          showEndCard: true,
          subtitleSize: 64,
        }}
      />
      {/* Design-time previews — use: npx remotion still IntroPreview out.png */}
      <Composition
        id="IntroPreview"
        component={IntroPreview}
        durationInFrames={Math.round(6 * 30)}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="OutroPreview"
        component={OutroPreview}
        durationInFrames={Math.round(15 * 30)}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="HookPreview"
        component={HookPreview}
        durationInFrames={300}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="ThumbnailPreview"
        component={ThumbnailPreviewInner as React.ComponentType}
        durationInFrames={1}
        fps={30}
        width={1920}
        height={1080}
      />
    </>
  );
};

registerRoot(RemotionRoot);

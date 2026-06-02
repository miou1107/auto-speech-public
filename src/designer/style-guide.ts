// src/designer/style-guide.ts
import type { BrandKit } from "../brand/schema.js";

export type StylePresetKey = "realistic" | "illustration" | "flat-design" | "cinematic";

export interface StylePreset {
  description: string;
  keywords: string[];
}

export const STYLE_PRESETS: Record<StylePresetKey, StylePreset> = {
  realistic: {
    description: "Photorealistic, high resolution, professional photography",
    keywords: ["photorealistic", "8k resolution", "DSLR", "professional photography", "detailed", "sharp focus"],
  },
  illustration: {
    description: "Digital illustration, artistic, vibrant colors",
    keywords: ["digital illustration", "vector art", "vibrant colors", "artistic", "clean lines", "professional"],
  },
  "flat-design": {
    description: "Flat design, minimal, modern, clean",
    keywords: ["flat design", "minimal", "modern", "clean", "geometric shapes", "bold colors"],
  },
  cinematic: {
    description: "Cinematic, dramatic lighting, movie-quality composition",
    keywords: ["cinematic", "dramatic lighting", "movie quality", "anamorphic lens", "depth of field", "epic composition"],
  },
};

export function buildStylePrefix(brand: BrandKit): string {
  const styleKey = (brand.designer.style as StylePresetKey) ?? "cinematic";
  const preset = STYLE_PRESETS[styleKey] ?? STYLE_PRESETS.cinematic;

  const colorInfo = [
    `primary color ${brand.colors.primary}`,
    `secondary color ${brand.colors.secondary}`,
    `accent color ${brand.colors.accent}`,
  ].join(", ");

  const keywords = preset.keywords.join(", ");

  return `${preset.description}, color scheme: ${colorInfo}, style: ${keywords}`;
}

export function buildImagePrompt(
  visualDescription: string,
  brand: BrandKit
): string {
  const stylePrefix = buildStylePrefix(brand);
  return `${stylePrefix}, ${visualDescription}`;
}

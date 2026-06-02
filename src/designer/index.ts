// src/designer/index.ts
import path from "path";
import { generateImage } from "./gemini-imagen.js";
import { buildImagePrompt } from "./style-guide.js";
import { findOverride } from "../override.js";
import type { Storyboard, IngestedContent } from "../types.js";
import type { BrandKit } from "../brand/schema.js";

export async function runDesigner(
  storyboard: Storyboard,
  content: IngestedContent,
  brand: BrandKit,
  outputDir: string,
  overrideDir?: string
): Promise<Map<number, string>> {
  const scenesDir = path.join(outputDir, "scenes");
  const imageMap = new Map<number, string>();

  // Build a lookup from scene_number to existing image path (from ingested content)
  const existingImages = new Map<number, string>();
  for (const img of content.images) {
    existingImages.set(img.scene_number, img.path);
  }

  for (const frame of storyboard.frames) {
    const { scene_number, image_source, image_prompt, visual_description } = frame as {
      scene_number: number;
      image_source: string;
      image_prompt: string;
      visual_description?: string;
    };

    // Check for manual override image first
    if (overrideDir) {
      const overridePath = await findOverride(overrideDir, scene_number, ".png");
      if (overridePath) {
        imageMap.set(scene_number, overridePath);
        continue;
      }
    }

    if (image_source === "original") {
      // Use existing image from ingested content
      const existingPath = existingImages.get(scene_number);
      if (existingPath) {
        imageMap.set(scene_number, existingPath);
        continue;
      }
    }

    // Check if provider is "none" — skip generation
    if (brand.designer.provider === "none") {
      continue;
    }

    // Generate image using Gemini Imagen
    const scenePadded = String(scene_number).padStart(2, "0");
    const outputPath = path.join(scenesDir, `scene_${scenePadded}.png`);

    const promptBase = image_prompt || visual_description || `Scene ${scene_number}`;
    const fullPrompt = buildImagePrompt(promptBase, brand);

    const negativePrompt = brand.designer.negative_prompt || undefined;

    const imagePath = await generateImage(fullPrompt, outputPath, negativePrompt);
    imageMap.set(scene_number, imagePath);
  }

  return imageMap;
}

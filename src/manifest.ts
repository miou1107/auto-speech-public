import { readFileSync } from "node:fs";
import type { Script, Manifest, SceneAssets } from "./types.js";

/** Read intrinsic dimensions from a PNG file. Returns null on parse failure. */
export function readPngDimensions(path: string): { width: number; height: number } | null {
  try {
    const buf = readFileSync(path);
    if (buf.length < 24) return null;
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A
    if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
    // IHDR chunk starts at byte 8; width (uint32 BE) at byte 16, height at byte 20
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { width, height };
  } catch {
    return null;
  }
}

interface VoiceScene {
  scene_number: number;
  audio_path: string;
  timing_path: string;
  karaoke_path: string;
  duration_sec: number;
}

export function buildManifest(
  script: Script,
  sceneImages: Map<number, string>,
  voiceScenes: VoiceScene[],
  brandName: string,
  outputDir: string,
): Manifest {
  const voiceMap = new Map(voiceScenes.map((s) => [s.scene_number, s]));

  const scenes: SceneAssets[] = script.scenes.map((scene) => {
    const voice = voiceMap.get(scene.scene_number);
    const imagePath = sceneImages.get(scene.scene_number) ?? "";

    const sceneAsset: SceneAssets = {
      scene_number: scene.scene_number,
      image_path: imagePath,
      audio_path: voice?.audio_path ?? null,
      timing_path: voice?.timing_path ?? null,
      karaoke_path: voice?.karaoke_path ?? null,
      duration_sec: voice?.duration_sec ?? scene.duration_hint,
    };

    // Probe PNG dimensions for renderer math (required when focus_regions present).
    if (imagePath) {
      const dims = readPngDimensions(imagePath);
      if (dims) {
        sceneAsset.image_width = dims.width;
        sceneAsset.image_height = dims.height;
      }
    }

    // Copy authoritative spoken narration (NOT bullets) into the asset.
    sceneAsset.narration = scene.narration;

    return sceneAsset;
  });

  return {
    title: script.title,
    description: script.description,
    tags: script.tags,
    language: script.language,
    brand: brandName,
    scenes,
    output_dir: outputDir,
  };
}

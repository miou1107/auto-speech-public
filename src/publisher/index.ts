import { buildYouTubeMetadata, uploadToYouTube } from "./youtube.js";
import { uploadShort } from "./youtube-shorts.js";
import type { Manifest } from "../types.js";

export type PlatformName = "youtube" | "youtube_shorts" | "threads" | "line_voom";

export interface PlatformConfig {
  privacy?: string;
  category?: string;
  srtPath?: string;
}

export async function publish(
  platform: PlatformName,
  videoPath: string,
  manifest: Manifest,
  sceneNames: string[],
  platformConfig: PlatformConfig = {}
): Promise<string> {
  const privacy = platformConfig.privacy ?? "unlisted";
  const category = platformConfig.category ?? "27";

  switch (platform) {
    case "youtube": {
      const meta = await buildYouTubeMetadata(manifest, sceneNames, privacy, category);
      return uploadToYouTube(videoPath, meta, platformConfig.srtPath);
    }

    case "youtube_shorts": {
      const meta = await buildYouTubeMetadata(manifest, sceneNames, privacy, category);
      return uploadShort(videoPath, meta);
    }

    case "threads": {
      console.log("[publisher] threads upload not yet implemented — pending");
      return "pending";
    }

    case "line_voom": {
      console.log("[publisher] line_voom upload not yet implemented — pending");
      return "pending";
    }

    default: {
      const _exhaustive: never = platform;
      throw new Error(`Unknown platform: ${_exhaustive}`);
    }
  }
}

export { buildYouTubeMetadata, uploadToYouTube } from "./youtube.js";
export { uploadShort } from "./youtube-shorts.js";

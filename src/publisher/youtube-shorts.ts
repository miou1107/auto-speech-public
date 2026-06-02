import { uploadToYouTube } from "./youtube.js";
import type { YouTubeMetadata } from "./youtube.js";

export async function uploadShort(
  videoPath: string,
  meta: YouTubeMetadata
): Promise<string> {
  const shortsMeta: YouTubeMetadata = {
    ...meta,
    title: meta.title.slice(0, 90),
    description: `${meta.description}\n\n#Shorts`,
  };

  return uploadToYouTube(videoPath, shortsMeta);
}

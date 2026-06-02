// src/director/storyboard.ts
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { IngestedContent, Script, Storyboard } from "../types.js";
import { callClaudeJson } from "./claude-cli.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function buildStoryboardUserMessage(
  script: Script,
  content: IngestedContent,
  designerStyle: string
): string {
  const originalImageSceneNumbers = new Set(content.images.map((img) => img.scene_number));

  const scenesInfo = script.scenes.map((scene) => ({
    scene_number: scene.scene_number,
    scene_type: scene.scene_type,
    narration: scene.narration,
    visual_description: scene.visual_description,
    has_original_image: originalImageSceneNumbers.has(scene.scene_number),
  }));

  return [
    `Designer style: ${designerStyle}`,
    `\nScript title: ${script.title}`,
    `\nScenes with original images: ${
      originalImageSceneNumbers.size > 0
        ? Array.from(originalImageSceneNumbers).join(", ")
        : "none"
    }`,
    `\nScript scenes:\n${JSON.stringify(scenesInfo, null, 2)}`,
  ].join("\n");
}

export async function generateStoryboard(
  script: Script,
  content: IngestedContent,
  designerStyle: string
): Promise<Storyboard> {
  const systemPrompt = await readFile(
    join(__dirname, "prompts", "storyboard-system.md"),
    "utf-8"
  );

  return callClaudeJson<Storyboard>({
    systemPrompt,
    userMessage: buildStoryboardUserMessage(script, content, designerStyle),
    maxTokens: 4096,
  });
}

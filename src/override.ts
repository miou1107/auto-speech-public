import { access } from "node:fs/promises";
import { join } from "node:path";

export async function findOverride(
  overrideDir: string,
  sceneNumber: number,
  extension: string,
): Promise<string | null> {
  const num = String(sceneNumber).padStart(2, "0");
  const path = join(overrideDir, `scene_${num}${extension}`);
  try {
    await access(path);
    return path;
  } catch {
    return null;
  }
}

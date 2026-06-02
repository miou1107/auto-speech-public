// src/director/index.ts
import { parseInput, ingestContent } from "./ingest.js";
import { generateScript } from "./script-writer.js";
import { generateStoryboard } from "./storyboard.js";
import { writeHook } from "./hook-writer.js";
import { loadBrand, resolveBrandDir } from "../brand/loader.js";
import type { IngestedContent, Script, Storyboard } from "../types.js";

export interface DirectorOutput {
  script: Script;
  storyboard: Storyboard;
  content: IngestedContent;
}

export async function runDirector(
  input: string,
  language: string,
  designerStyle: string
): Promise<DirectorOutput> {
  const parsed = parseInput(input);
  const content = await ingestContent(parsed);
  const script = await generateScript(content, language);

  // Hook generation: opt-in per brand. Failures are non-fatal — pipeline
  // continues without a hook segment.
  try {
    const brand = await loadBrand(resolveBrandDir());
    if (brand.hook.enabled) {
      const hook = await writeHook(script, brand.hook.duration, brand.hook.threat_level);
      if (hook) script.hook = hook;
    }
  } catch (err) {
    console.warn(`[director] hook generation skipped: ${(err as Error).message}`);
  }

  const storyboard = await generateStoryboard(script, content, designerStyle);

  return { script, storyboard, content };
}

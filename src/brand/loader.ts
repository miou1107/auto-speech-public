import { readFile } from "fs/promises";
import { join } from "path";
import { parse as parseYaml } from "yaml";
import { BrandKitSchema, type BrandKit } from "./schema.js";
import { defaultBrand } from "./defaults.js";

/**
 * Resolve the active brand name.
 * Precedence: process.env.AUTO_SPEECH_BRAND > "default"
 * CLI commands can set AUTO_SPEECH_BRAND via --brand flag.
 */
export function resolveBrandName(): string {
  return process.env.AUTO_SPEECH_BRAND?.trim() || "default";
}

/** Full directory path to the active brand (e.g. "brands/跨域版") */
export function resolveBrandDir(): string {
  return join("brands", resolveBrandName());
}

export async function loadBrand(brandDir: string): Promise<BrandKit> {
  try {
    const filePath = join(brandDir, "brand.yaml");
    const content = await readFile(filePath, "utf-8");
    const raw = parseYaml(content);
    return BrandKitSchema.parse(raw);
  } catch (error) {
    console.warn(`Failed to load brand from ${brandDir}, using defaults:`, error);
    return defaultBrand;
  }
}

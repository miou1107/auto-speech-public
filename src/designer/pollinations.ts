/**
 * Generate images via Pollinations.ai (free, no API key).
 * https://pollinations.ai
 */
import { writeFile } from "node:fs/promises";

export interface PollinationsOptions {
  prompt: string;
  width?: number;
  height?: number;
  model?: "flux" | "turbo";
  seed?: number;
  nologo?: boolean;
}

/**
 * Generate an image via Pollinations.ai and save to outputPath.
 * No API key required. Free service.
 */
export async function generatePollinations(
  opts: PollinationsOptions,
  outputPath: string,
): Promise<string> {
  const params = new URLSearchParams();
  params.set("width", String(opts.width ?? 1920));
  params.set("height", String(opts.height ?? 1080));
  params.set("model", opts.model ?? "flux");
  params.set("nologo", String(opts.nologo ?? true));
  if (opts.seed !== undefined) params.set("seed", String(opts.seed));

  const encoded = encodeURIComponent(opts.prompt);
  const url = `https://image.pollinations.ai/prompt/${encoded}?${params.toString()}`;

  // Retry policy: Pollinations free tier frequently hits 429 / transient 5xx.
  // 3 attempts with backoff 10s → 30s → 60s usually clears typical rate limits.
  const backoffSec = [10, 30, 60];
  let lastErr: string = "";
  for (let attempt = 0; attempt <= backoffSec.length; attempt++) {
    if (attempt > 0) {
      const wait = backoffSec[attempt - 1];
      console.log(`[pollinations] retry ${attempt}/${backoffSec.length} after ${wait}s (last: ${lastErr})`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    try {
      const response = await fetch(url);
      if (response.ok) {
        const buffer = Buffer.from(await response.arrayBuffer());
        await writeFile(outputPath, buffer);
        return outputPath;
      }
      lastErr = `${response.status} ${response.statusText}`;
      // Non-retryable (4xx except 429) → bail
      if (response.status !== 429 && response.status >= 400 && response.status < 500) {
        throw new Error(`Pollinations.ai failed: ${lastErr}`);
      }
    } catch (err) {
      lastErr = (err as Error).message;
      if (attempt === backoffSec.length) throw new Error(`Pollinations.ai failed after retries: ${lastErr}`);
    }
  }
  throw new Error(`Pollinations.ai failed after retries: ${lastErr}`);
}

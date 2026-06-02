/**
 * Resolves the output base directory with the following precedence:
 *   1. CLI flag  --output-base <path>
 *   2. Env var   AUTO_SPEECH_OUTPUT_BASE
 *   3. config.yaml  output_base
 *   4. Default  ~/Documents/gen_video
 *
 * A leading `~` in any value is expanded to os.homedir() at runtime.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config.js";

const DEFAULT_OUTPUT_BASE = join(homedir(), "Documents", "gen_video");

function expandTilde(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return join(homedir(), p.slice(2));
  }
  return p;
}

export interface ResolveOutputBaseOpts {
  cliFlag?: string;
  config?: Config;
}

export function resolveOutputBase(opts: ResolveOutputBaseOpts = {}): string {
  if (opts.cliFlag !== undefined && opts.cliFlag !== "") {
    return expandTilde(opts.cliFlag);
  }
  const envVal = process.env.AUTO_SPEECH_OUTPUT_BASE;
  if (envVal !== undefined && envVal !== "") {
    return expandTilde(envVal);
  }
  if (opts.config?.output_base !== undefined && opts.config.output_base !== "") {
    return expandTilde(opts.config.output_base);
  }
  return DEFAULT_OUTPUT_BASE;
}

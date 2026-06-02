/**
 * Call Claude via the local `claude` CLI (subscription-based, no API key).
 * Falls back to Anthropic SDK if CLAUDE_USE_API=1.
 */
import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";

export interface ClaudeCallOptions {
  systemPrompt: string;
  userMessage: string;
  maxTokens?: number;
}

/**
 * Extract a JSON object/array from text that may contain prose around it
 * or markdown fences. Handles:
 *  - ```json ... ``` fences
 *  - leading/trailing commentary ("Here's the JSON: {...}")
 *  - first balanced {...} or [...] block
 */
function extractJson(text: string): string {
  // Strip markdown fences
  let t = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

  // If already clean JSON, return
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    return t;
  }

  // Find first balanced JSON block
  const findBalanced = (open: string, close: string): string | null => {
    const start = t.indexOf(open);
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    let escape = false;
    for (let i = start; i < t.length; i++) {
      const ch = t[i];
      if (escape) { escape = false; continue; }
      if (ch === "\\") { escape = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return t.slice(start, i + 1);
      }
    }
    return null;
  };

  return findBalanced("{", "}") ?? findBalanced("[", "]") ?? t;
}

/**
 * Call claude CLI with -p (print mode) and return the text response.
 * Uses the user's Claude Code subscription — no API key needed.
 */
async function callViaCli(opts: ClaudeCallOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = [
      "--print",
      "--append-system-prompt",
      opts.systemPrompt,
      "--model",
      "sonnet",
      opts.userMessage,
    ];

    const proc = spawn("claude", args, {
      env: { ...process.env },
    });

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));

    proc.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`claude CLI failed (code ${code}): ${stderr}`));
      } else {
        resolve(stdout.trim());
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to spawn claude CLI: ${err.message}`));
    });
  });
}

/**
 * Call Claude API directly using the Anthropic SDK.
 * Requires ANTHROPIC_API_KEY.
 */
async function callViaApi(opts: ClaudeCallOptions): Promise<string> {
  const client = new Anthropic({ maxRetries: 3 });
  const response = await client.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: opts.maxTokens ?? 4096,
    system: opts.systemPrompt,
    messages: [{ role: "user", content: opts.userMessage }],
  });
  const block = response.content[0];
  if (block.type !== "text") {
    throw new Error("Unexpected response type from Claude API");
  }
  return block.text;
}

/**
 * Call Claude and parse JSON response.
 * Uses CLI by default (subscription), falls back to API if CLAUDE_USE_API=1.
 */
export async function callClaudeJson<T>(opts: ClaudeCallOptions): Promise<T> {
  const useApi = process.env.CLAUDE_USE_API === "1";
  const raw = useApi ? await callViaApi(opts) : await callViaCli(opts);
  const jsonText = extractJson(raw);

  // Track call against active logger (approximate tokens from char counts)
  try {
    const { getLogger } = await import("../logger.js");
    const logger = getLogger();
    if (logger) {
      const inputChars = opts.systemPrompt.length + opts.userMessage.length;
      logger.trackClaudeCall(inputChars, raw.length);
    }
  } catch { /* logger not available — non-critical */ }

  return JSON.parse(jsonText) as T;
}

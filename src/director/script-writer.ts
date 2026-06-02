// src/director/script-writer.ts
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { IngestedContent, Script } from "../types.js";
import { callClaudeJson } from "./claude-cli.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function buildUserMessage(content: IngestedContent, language: string): string {
  const lines: string[] = [`Target language: ${language}`];
  lines.push(`Content type: ${content.type}`);

  // Present source material as reference pages — NOT a 1:1 scene mandate
  lines.push(`\n--- SOURCE MATERIAL (${content.images.length || "?"} pages) ---`);
  lines.push(`Read ALL pages below, then decide the optimal scene structure.`);
  lines.push(`You may split, merge, reorder, or add scenes as needed.\n`);

  if (content.raw_text) {
    lines.push(`### Extracted text (all pages):\n${content.raw_text}`);
  }

  if (content.notes.length > 0) {
    lines.push(`\n### Presenter notes per page:`);
    for (let i = 0; i < content.notes.length; i++) {
      if (content.notes[i]?.trim()) {
        lines.push(`Page ${i + 1}: ${content.notes[i]}`);
      }
    }
  }

  if (content.images.length > 0) {
    lines.push(`\nTotal source pages: ${content.images.length}`);
    lines.push(`(Page count is for reference — your scene count can differ.)`);
  }

  return lines.join("\n");
}

export async function generateScript(
  content: IngestedContent,
  language: string
): Promise<Script> {
  const systemPrompt = await readFile(
    join(__dirname, "prompts", "script-system.md"),
    "utf-8"
  );

  return callClaudeJson<Script>({
    systemPrompt,
    userMessage: buildUserMessage(content, language),
    maxTokens: 4096,
  });
}

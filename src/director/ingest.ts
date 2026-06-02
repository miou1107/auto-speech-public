// src/director/ingest.ts
import { readFile } from "node:fs/promises";
import type { ParsedInput, IngestedContent, InputType } from "../types.js";

const VALID_PREFIXES: InputType[] = ["slides", "ppt", "url", "file", "topic"];

export function parseInput(input: string): ParsedInput {
  const colonIndex = input.indexOf(":");
  if (colonIndex === -1) {
    throw new Error(`Unknown input type: missing prefix. Use one of: ${VALID_PREFIXES.join(", ")}`);
  }
  const prefix = input.slice(0, colonIndex) as InputType;
  const value = input.slice(colonIndex + 1);
  if (!VALID_PREFIXES.includes(prefix)) {
    throw new Error(`Unknown input type: "${prefix}". Use one of: ${VALID_PREFIXES.join(", ")}`);
  }
  return { type: prefix, value };
}

export async function ingestContent(parsed: ParsedInput): Promise<IngestedContent> {
  switch (parsed.type) {
    case "file":
      return ingestFile(parsed.value);
    case "topic":
      return { type: "topic", raw_text: parsed.value, images: [], notes: [] };
    case "url":
      return ingestUrl(parsed.value);
    case "slides":
      return { type: "slides", raw_text: "", images: [], notes: [] };
    case "ppt":
      return { type: "ppt", raw_text: "", images: [], notes: [] };
  }
}

async function ingestFile(path: string): Promise<IngestedContent> {
  const raw_text = await readFile(path, "utf-8");
  return { type: "file", raw_text, images: [], notes: [] };
}

async function ingestUrl(url: string): Promise<IngestedContent> {
  const { JSDOM } = await import("jsdom");
  const { Readability } = await import("@mozilla/readability");
  const response = await fetch(url);
  const html = await response.text();
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  const raw_text = article?.textContent ?? html;
  return { type: "url", raw_text, images: [], notes: [] };
}

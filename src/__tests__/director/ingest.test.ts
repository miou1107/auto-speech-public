// src/__tests__/director/ingest.test.ts
import { describe, it, expect } from "vitest";
import { parseInput, ingestContent } from "../../director/ingest.js";

describe("parseInput", () => {
  it("parses slides: prefix", () => {
    const result = parseInput("slides:https://docs.google.com/presentation/d/ABC");
    expect(result.type).toBe("slides");
    expect(result.value).toBe("https://docs.google.com/presentation/d/ABC");
  });

  it("parses url: prefix", () => {
    const result = parseInput("url:https://example.com/article");
    expect(result.type).toBe("url");
    expect(result.value).toBe("https://example.com/article");
  });

  it("parses file: prefix", () => {
    const result = parseInput("file:./article.md");
    expect(result.type).toBe("file");
    expect(result.value).toBe("./article.md");
  });

  it("parses topic: prefix", () => {
    const result = parseInput('topic:How to use Docker');
    expect(result.type).toBe("topic");
    expect(result.value).toBe("How to use Docker");
  });

  it("parses ppt: prefix", () => {
    const result = parseInput("ppt:./deck.pptx");
    expect(result.type).toBe("ppt");
    expect(result.value).toBe("./deck.pptx");
  });

  it("throws on unknown prefix", () => {
    expect(() => parseInput("invalid:foo")).toThrow("Unknown input type");
  });
});

describe("ingestContent", () => {
  it("ingests a markdown file", async () => {
    const { writeFile, unlink } = await import("node:fs/promises");
    const tmpPath = "/tmp/test-ingest.md";
    await writeFile(tmpPath, "# Title\n\nParagraph one.\n\n## Section\n\nParagraph two.");

    const result = await ingestContent({ type: "file", value: tmpPath });
    expect(result.type).toBe("file");
    expect(result.raw_text).toContain("Title");
    expect(result.raw_text).toContain("Paragraph two");
    expect(result.images).toHaveLength(0);

    await unlink(tmpPath);
  });

  it("ingests a topic string", async () => {
    const result = await ingestContent({ type: "topic", value: "Docker basics" });
    expect(result.type).toBe("topic");
    expect(result.raw_text).toBe("Docker basics");
    expect(result.images).toHaveLength(0);
  });
});

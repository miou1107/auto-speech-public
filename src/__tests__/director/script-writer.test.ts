// src/__tests__/director/script-writer.test.ts
import { describe, it, expect, vi } from "vitest";

// Mock the claude-cli wrapper that both script-writer and storyboard use.
// Returns a valid Script JSON object for any callClaudeJson invocation.
vi.mock("../../director/claude-cli.js", () => ({
  callClaudeJson: vi.fn().mockResolvedValue({
    title: "Docker Basics",
    description: "Learn Docker fundamentals",
    tags: ["docker", "tutorial"],
    language: "zh-TW",
    scenes: [
      {
        scene_number: 1,
        scene_type: "title",
        narration: "歡迎來到 Docker 基礎教學",
        visual_description: "Title card with Docker logo",
        duration_hint: 5,
        notes: "Use zoom transition",
      },
      {
        scene_number: 2,
        scene_type: "content",
        narration: "Docker 是一個容器化平台",
        visual_description: "Diagram showing containers vs VMs",
        duration_hint: 15,
        notes: "",
      },
    ],
  }),
}));

import { generateScript } from "../../director/script-writer.js";
import type { IngestedContent } from "../../types.js";

describe("generateScript", () => {
  it("generates a structured script from topic input", async () => {
    const content: IngestedContent = {
      type: "topic",
      raw_text: "Docker basics tutorial",
      images: [],
      notes: [],
    };
    const script = await generateScript(content, "zh-TW");
    expect(script.title).toBe("Docker Basics");
    expect(script.scenes).toHaveLength(2);
    expect(script.scenes[0].scene_type).toBe("title");
    expect(script.scenes[0].narration).toBeTruthy();
    expect(script.scenes[1].visual_description).toBeTruthy();
  });
});

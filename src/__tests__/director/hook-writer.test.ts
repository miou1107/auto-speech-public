import { describe, it, expect, vi, beforeEach } from "vitest";
import { writeHook } from "../../director/hook-writer.js";
import * as claude from "../../director/claude-cli.js";
import type { Script } from "../../types.js";

const minimalScript: Script = {
  title: "T",
  description: "",
  tags: [],
  language: "zh-TW",
  scenes: [
    { scene_number: 1, scene_type: "title", narration: "場景一", visual_description: "", duration_hint: 3, notes: "" },
    { scene_number: 2, scene_type: "content", narration: "場景二", visual_description: "", duration_hint: 3, notes: "" },
  ],
};

describe("writeHook", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("returns parsed HookScript when LLM returns valid JSON", async () => {
    vi.spyOn(claude, "callClaudeJson").mockResolvedValue({
      narration: "你以為這只是普通的事？其實背後...",
      target_duration_sec: 10,
    });
    const result = await writeHook(minimalScript, 10);
    expect(result).not.toBeNull();
    expect(result!.narration).toContain("你以為");
    expect(result!.target_duration_sec).toBe(10);
  });

  it("returns null when LLM throws", async () => {
    vi.spyOn(claude, "callClaudeJson").mockRejectedValue(new Error("LLM down"));
    const result = await writeHook(minimalScript, 10);
    expect(result).toBeNull();
  });

  it("returns null when narration is empty", async () => {
    vi.spyOn(claude, "callClaudeJson").mockResolvedValue({
      narration: "   ",
      target_duration_sec: 10,
    });
    const result = await writeHook(minimalScript, 10);
    expect(result).toBeNull();
  });

  it("clamps target_duration_sec to [5, 30]", async () => {
    vi.spyOn(claude, "callClaudeJson").mockResolvedValue({
      narration: "OK",
      target_duration_sec: 99,
    });
    const result = await writeHook(minimalScript, 10);
    expect(result!.target_duration_sec).toBe(30);
  });
});

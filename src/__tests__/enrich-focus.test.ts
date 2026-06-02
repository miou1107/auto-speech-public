import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enrichWithFocusRegions } from "../designer/enrich-focus.js";
import * as focusRegions from "../designer/focus-regions.js";
import type { Manifest } from "../types.js";

describe("enrichWithFocusRegions — fail-closed semantics", () => {
  let outputDir: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let detectSpy: ReturnType<typeof vi.spyOn<any, any>>;

  beforeEach(() => {
    outputDir = mkdtempSync(join(tmpdir(), "enrich-test-"));
    detectSpy = vi.spyOn(focusRegions, "detectFocusRegions").mockResolvedValue([]);
  });

  function buildScene(overrides: Partial<Manifest["scenes"][0]> = {}): Manifest["scenes"][0] {
    return {
      scene_number: 5,
      image_path: "/fake/scene_05.png",
      image_source: "slide",
      audio_path: "/fake/scene_05.mp3",
      timing_path: "/fake/scene_05.json",
      karaoke_path: "/fake/scene_05_karaoke.json",
      duration_sec: 12,
      content: { scene_type: "content", title: "T", bullets: ["b1"] },
      image_width: 1920,
      image_height: 1080,
      narration: "spoken text",
      ...overrides,
    };
  }

  it("does NOT invoke AI when override file exists but is malformed", async () => {
    const dir = join(outputDir, "override", "focus_regions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "scene_05.json"), "{ garbage");

    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir, scenes: [buildScene()],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_auto", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).not.toHaveBeenCalled();
    expect(manifest.scenes[0].content?.focus_regions).toBeUndefined();
  });

  it("does NOT invoke AI when scene.karaoke_path is missing", async () => {
    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir,
      scenes: [buildScene({ karaoke_path: null })],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_auto", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).not.toHaveBeenCalled();
  });

  it("does NOT invoke AI when scene.narration is missing or empty", async () => {
    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir,
      scenes: [buildScene({ narration: undefined })],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_auto", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).not.toHaveBeenCalled();
  });

  it("does NOT invoke AI when image dims missing", async () => {
    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir,
      scenes: [buildScene({ image_width: undefined, image_height: undefined })],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_auto", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).not.toHaveBeenCalled();
  });
});

describe("enrichWithFocusRegions — mode switch", () => {
  let outputDir: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let detectSpy: ReturnType<typeof vi.spyOn<any, any>>;

  const FAKE_REGIONS = [
    { start_sec: 0, end_sec: 5, bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } },
  ];

  beforeEach(() => {
    outputDir = mkdtempSync(join(tmpdir(), "enrich-mode-test-"));
    detectSpy = vi.spyOn(focusRegions, "detectFocusRegions").mockResolvedValue(FAKE_REGIONS);
    vi.spyOn(focusRegions, "validateFocusRegions").mockReturnValue({
      valid: FAKE_REGIONS,
      warnings: [],
    });
  });

  function buildScene(overrides: Partial<Manifest["scenes"][0]> = {}): Manifest["scenes"][0] {
    return {
      scene_number: 3,
      image_path: "/fake/scene_03.png",
      image_source: "slide",
      audio_path: "/fake/scene_03.mp3",
      timing_path: "/fake/scene_03.json",
      karaoke_path: "/fake/scene_03_karaoke.json",
      duration_sec: 15,
      content: { scene_type: "content", title: "T", bullets: ["b1"] },
      image_width: 1920,
      image_height: 1080,
      narration: "spoken text here",
      ...overrides,
    };
  }

  // Stub karaoke so loadSceneTimings returns non-empty without real files.
  beforeEach(() => {
    vi.spyOn(focusRegions, "loadFocusOverride" as never).mockReturnValue({
      kind: "missing",
    } as never);
  });

  it("mode: manual — does NOT call detectFocusRegions and does NOT write a draft file", async () => {
    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir, scenes: [buildScene()],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "manual", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).not.toHaveBeenCalled();
    const draftPath = join(outputDir, "override", "focus_regions", "scene_03.draft.json");
    expect(existsSync(draftPath)).toBe(false);
    expect(manifest.scenes[0].content?.focus_regions).toBeUndefined();
  });

  it("mode: ai_draft — calls detectFocusRegions, writes draft.json, does NOT set focus_regions on manifest", async () => {
    // Write a real karaoke file so loadSceneTimings returns non-empty (it reads the real fs).
    const karaokeData = [{ words: [{ word: "hello", start: 0, end: 1 }] }];
    const karaokeDir = join(outputDir, "karaoke");
    mkdirSync(karaokeDir, { recursive: true });
    const karaokePath = join(karaokeDir, "scene_03_karaoke.json");
    writeFileSync(karaokePath, JSON.stringify(karaokeData), "utf-8");

    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir, scenes: [buildScene({ karaoke_path: karaokePath })],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_draft", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).toHaveBeenCalledOnce();
    const draftPath = join(outputDir, "override", "focus_regions", "scene_03.draft.json");
    expect(existsSync(draftPath)).toBe(true);
    const draftContent = JSON.parse(readFileSync(draftPath, "utf-8"));
    expect(draftContent.scene_number).toBe(3);
    expect(draftContent.regions).toEqual(FAKE_REGIONS);
    expect(manifest.scenes[0].content?.focus_regions).toBeUndefined();
  });

  it("mode: ai_auto — calls detectFocusRegions and sets focus_regions on manifest; no draft file written", async () => {
    // Write a real karaoke file so loadSceneTimings returns non-empty.
    const karaokeData = [{ words: [{ word: "hello", start: 0, end: 1 }] }];
    const karaokeDir = join(outputDir, "karaoke");
    mkdirSync(karaokeDir, { recursive: true });
    const karaokePath = join(karaokeDir, "scene_03_karaoke.json");
    writeFileSync(karaokePath, JSON.stringify(karaokeData), "utf-8");

    const manifest: Manifest = {
      title: "T", description: "", tags: [], language: "zh-TW", brand: "default",
      output_dir: outputDir, scenes: [buildScene({ karaoke_path: karaokePath })],
    };

    await enrichWithFocusRegions(manifest, outputDir, "FAKE_KEY",
      { enabled: true, mode: "ai_auto", model: "gemini-2.5-flash", min_scene_sec: 8 });

    expect(detectSpy).toHaveBeenCalledOnce();
    expect(manifest.scenes[0].content?.focus_regions).toEqual(FAKE_REGIONS);
    const draftPath = join(outputDir, "override", "focus_regions", "scene_03.draft.json");
    expect(existsSync(draftPath)).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildManifest, readPngDimensions } from "../manifest.js";
import { ensureFixturePng } from "./fixtures/make-png.js";
import type { Script } from "../types.js";

describe("buildManifest", () => {
  it("builds manifest from pipeline outputs", () => {
    const script: Script = {
      title: "Test Video",
      description: "A test",
      tags: ["test"],
      language: "zh-TW",
      scenes: [
        { scene_number: 1, scene_type: "title", narration: "Hello", visual_description: "", duration_hint: 5, notes: "" },
      ],
    };

    const sceneImages = new Map([[1, "/output/scenes/scene_01.png"]]);
    const voiceScenes = [{
      scene_number: 1,
      audio_path: "/output/audio/scene_01.mp3",
      timing_path: "/output/timing/scene_01.json",
      karaoke_path: "/output/subs/scene_01.json",
      duration_sec: 5.2,
    }];

    const manifest = buildManifest(script, sceneImages, voiceScenes, "default", "/output");
    expect(manifest.title).toBe("Test Video");
    expect(manifest.scenes).toHaveLength(1);
    expect(manifest.scenes[0].image_path).toBe("/output/scenes/scene_01.png");
    expect(manifest.scenes[0].duration_sec).toBe(5.2);
  });
});

describe("readPngDimensions", () => {
  const fixturesDir = join(__dirname, "fixtures");

  it("reads 1920x1080 from a generated fixture", () => {
    const path = join(fixturesDir, "test-1920x1080.png");
    ensureFixturePng(path, 1920, 1080);
    const dims = readPngDimensions(path);
    expect(dims).toEqual({ width: 1920, height: 1080 });
  });

  it("reads 1024x768 from a generated fixture", () => {
    const path = join(fixturesDir, "test-1024x768.png");
    ensureFixturePng(path, 1024, 768);
    expect(readPngDimensions(path)).toEqual({ width: 1024, height: 768 });
  });

  it("returns null for non-PNG file", () => {
    mkdirSync(fixturesDir, { recursive: true });
    const path = join(fixturesDir, "not-a-png.txt");
    writeFileSync(path, "hello");
    expect(readPngDimensions(path)).toBeNull();
  });
});

describe("buildManifest — image dims and narration plumbing", () => {
  it("populates image_width, image_height, and narration on SceneAssets", () => {
    const fixturesDir = join(__dirname, "fixtures");
    const path = join(fixturesDir, "test-1920x1080.png");
    ensureFixturePng(path, 1920, 1080);

    const script: Script = {
      title: "Test", description: "", tags: [], language: "zh-TW",
      scenes: [{
        scene_number: 1, scene_type: "title",
        narration: "這是真實旁白文字 not a bullet",
        visual_description: "", duration_hint: 5, notes: "",
      }],
    };
    const sceneImages = new Map([[1, path]]);
    const voiceScenes = [{
      scene_number: 1, audio_path: "/x.mp3", timing_path: "/x.json",
      karaoke_path: "/x.json", duration_sec: 5,
    }];

    const manifest = buildManifest(script, sceneImages, voiceScenes, "default", "/output");
    expect(manifest.scenes[0].image_width).toBe(1920);
    expect(manifest.scenes[0].image_height).toBe(1080);
    expect(manifest.scenes[0].narration).toBe("這是真實旁白文字 not a bullet");
  });
});

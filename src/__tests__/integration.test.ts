import { describe, it, expect } from "vitest";
import { parseInput } from "../director/ingest.js";
import { loadConfig } from "../config.js";
import { loadBrand } from "../brand/loader.js";
import { buildManifest } from "../manifest.js";
import { segmentKaraoke } from "../voice/timing.js";
import type { Script, TimingEvent } from "../types.js";

describe("integration: pipeline data flow", () => {
  it("topic input → config → brand → manifest → karaoke segments", async () => {
    // 1. Parse input
    const parsed = parseInput("topic:Docker tutorial");
    expect(parsed.type).toBe("topic");

    // 2. Load config
    const config = await loadConfig("config.example.yaml");
    expect(config.voice.engine).toBe("edge");

    // 3. Load brand
    const brand = await loadBrand("brands/default");
    expect(brand.name).toBeTruthy();

    // 4. Build manifest from mock data
    const script: Script = {
      title: "Docker Tutorial",
      description: "Learn Docker",
      tags: ["docker"],
      language: "zh-TW",
      scenes: [
        { scene_number: 1, scene_type: "title", narration: "歡迎", visual_description: "Title", duration_hint: 5, notes: "" },
        { scene_number: 2, scene_type: "content", narration: "Docker 介紹", visual_description: "Diagram", duration_hint: 20, notes: "" },
      ],
    };

    const sceneImages = new Map([
      [1, "/output/scenes/scene_01.png"],
      [2, "/output/scenes/scene_02.png"],
    ]);

    const voiceScenes = [
      { scene_number: 1, audio_path: "/output/audio/scene_01.mp3", timing_path: "", karaoke_path: "", duration_sec: 4.5 },
      { scene_number: 2, audio_path: "/output/audio/scene_02.mp3", timing_path: "", karaoke_path: "", duration_sec: 18.3 },
    ];

    const manifest = buildManifest(script, sceneImages, voiceScenes, "default", "/output");
    expect(manifest.scenes).toHaveLength(2);
    expect(manifest.scenes[0].duration_sec).toBe(4.5);
    expect(manifest.scenes[1].image_path).toBe("/output/scenes/scene_02.png");

    // 5. Karaoke segmentation
    const events: TimingEvent[] = [
      { word: "歡迎", offset_sec: 0, duration_sec: 0.5 },
      { word: "來到。", offset_sec: 0.6, duration_sec: 0.4 },
      { word: "今天", offset_sec: 1.2, duration_sec: 0.3 },
    ];
    const segments = segmentKaraoke(events);
    expect(segments.length).toBeGreaterThanOrEqual(2);
  });
});

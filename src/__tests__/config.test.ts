import { describe, it, expect } from "vitest";
import { loadConfig, ConfigSchema } from "../config.js";

describe("loadConfig", () => {
  it("loads config from YAML file", async () => {
    const config = await loadConfig("config.example.yaml");
    expect(config.voice.engine).toBe("edge");
    expect(config.voice.default_voice).toBe("zh-TW-YunJheNeural");
    expect(config.encoding_mode).toBe("quality");
    expect(config.languages).toHaveLength(1);
    expect(config.languages[0].code).toBe("zh-TW");
  });

  it("returns defaults when no file provided", async () => {
    const config = await loadConfig();
    expect(config.voice.engine).toBe("edge");
    expect(config.encoding_mode).toBe("quality");
  });
});

it("focus_regions defaults to flash + enabled + ai_draft mode", () => {
  const c = ConfigSchema.parse({});
  expect(c.focus_regions.enabled).toBe(true);
  expect(c.focus_regions.mode).toBe("ai_draft");
  expect(c.focus_regions.model).toBe("gemini-2.5-flash");
  expect(c.focus_regions.min_scene_sec).toBe(8);
});

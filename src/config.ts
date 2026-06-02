import { z } from "zod";
import { readFile } from "fs/promises";
import { parse as parseYaml } from "yaml";

export const LanguageSchema = z.object({
  code: z.string(),
  voice: z.string().optional(),
  subtitle_font: z.string().optional(),
});

export const OutputModeSchema = z.object({
  enabled: z.boolean().default(true),
  include_intro: z.boolean().default(true),
  include_outro: z.boolean().default(true),
  transitions: z.boolean().default(true),
  ken_burns: z.boolean().default(true),
  subtitle_position: z.string().default("bottom"),
  subtitle_size: z.number().default(48),
  end_card: z.boolean().optional(),
  max_duration: z.number().optional(),
  slide_selection: z.string().optional(),
  platforms: z.array(z.string()).default([]),
});

export const PlatformSchema = z.object({
  enabled: z.boolean().default(true),
  resolution: z.string().default("1920x1080"),
  fps: z.number().default(30),
  aspect_ratio: z.string().default("16:9"),
  privacy: z.string().optional(),
  category: z.string().optional(),
  language: z.string().optional(),
  subtitles: z.boolean().optional(),
  chapters: z.boolean().optional(),
  max_duration: z.number().optional(),
  crop_strategy: z.string().optional(),
});

export const VoxCPMConfigSchema = z.object({
  service_url: z.string().default("http://127.0.0.1:8765"),
  reference_audio_path: z.string().optional(),
  cfg_value: z.number().optional(),
  inference_timesteps: z.number().optional(),
  /**
   * Run ZipEnhancer denoiser on the reference audio before synthesis.
   * Slower (CPU-bound, adds ~5-10s per call) but reduces model-generated
   * artifacts on long/mixed-content chunks. Recommended for production-grade
   * output where artifacts are audible. Defaults to false for speed.
   */
  denoise: z.boolean().optional(),
});

export const VoiceConfigSchema = z.object({
  engine: z.enum(["edge", "google", "voxcpm"]).default("edge"),
  default_voice: z.string().default("zh-TW-YunJheNeural"),
  voxcpm: VoxCPMConfigSchema.optional(),
});

export const FocusRegionsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  mode: z.enum(["manual", "ai_draft", "ai_auto"]).default("ai_draft"),
  model: z.string().default("gemini-2.5-flash"),
  min_scene_sec: z.number().default(8),
});

export const ConfigSchema = z.object({
  voice: VoiceConfigSchema.default({}),
  languages: z.array(LanguageSchema).default([
    { code: "zh-TW", voice: "zh-TW-YunJheNeural", subtitle_font: "Noto Sans TC" },
  ]),
  encoding_mode: z.string().default("quality"),
  output_base: z.string().optional(),
  output_modes: z
    .object({
      long: OutputModeSchema.optional(),
      short: OutputModeSchema.optional(),
    })
    .optional(),
  platforms: z.record(z.string(), PlatformSchema).optional(),
  focus_regions: FocusRegionsConfigSchema.default({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type Language = z.infer<typeof LanguageSchema>;
export type OutputMode = z.infer<typeof OutputModeSchema>;
export type Platform = z.infer<typeof PlatformSchema>;
export type FocusRegionsConfig = z.infer<typeof FocusRegionsConfigSchema>;
export type VoiceConfig = z.infer<typeof VoiceConfigSchema>;
export type VoxCPMConfig = z.infer<typeof VoxCPMConfigSchema>;

const DEFAULT_CONFIG: Config = {
  voice: {
    engine: "edge",
    default_voice: "zh-TW-YunJheNeural",
  },
  languages: [
    { code: "zh-TW", voice: "zh-TW-YunJheNeural", subtitle_font: "Noto Sans TC" },
  ],
  encoding_mode: "quality",
  focus_regions: {
    enabled: true,
    mode: "ai_draft",
    model: "gemini-2.5-flash",
    min_scene_sec: 8,
  },
};

export async function loadConfig(filePath?: string): Promise<Config> {
  if (!filePath) {
    return DEFAULT_CONFIG;
  }

  try {
    const content = await readFile(filePath, "utf-8");
    const raw = parseYaml(content);
    return ConfigSchema.parse(raw);
  } catch (error) {
    console.warn(`Failed to load config from ${filePath}, using defaults:`, error);
    return DEFAULT_CONFIG;
  }
}

import type { BrandKit } from "./schema.js";

export const defaultBrand: BrandKit = {
  name: "Default Channel",
  colors: {
    primary: "#FF6B35",
    secondary: "#004E89",
    accent: "#FFD700",
    text: "#FFFFFF",
    subtitle_bg: "rgba(0,0,0,0.6)",
  },
  typography: {
    title: "Noto Sans TC Bold",
    subtitle: "Noto Sans TC",
    subtitle_size: 48,
  },
  intro: {
    enabled: true,
    style: "minimal",
    duration: 3,
  },
  outro: {
    enabled: true,
    style: "minimal",
    duration: 5,
    subscribe_text: "Subscribe",
    social_links: [],
  },
  hook: {
    enabled: false,
    duration: 10,
    cut_interval: 1.3,
    threat_level: "moderate",
  },
  publish: {
    schedule: {
      daily_slot: "19:45",
      timezone: "Asia/Taipei",
    },
  },
  thumbnail: {
    enabled: false,
    character_prompt: "young Asian male YouTuber, glasses, plain dark t-shirt, friendly knowledge influencer aesthetic, half body shot",
    style: "illustrated",
    provider: "gemini",
    callouts: {
      style: "tag",
      max_count: 3,
    },
  },
  watermark_position: "bottom-right",
  watermark_opacity: 0.3,
  transitions: {
    title_slide: "zoom",
    content_slide: "crossfade",
    duration: 0.8,
  },
  designer: {
    style: "cinematic",
    provider: "gemini",
    negative_prompt: "text, watermark, blurry",
  },
  background_music: {
    volume: 0.12,
    duck_transition_sec: 0.8,
    fade_in_sec: 2,
    fade_out_sec: 3,
  },
  narrator: {
    humor: 4,
    liveliness: 6,
    formality: 6,
  },
  voice: {
    provider: "edge-tts",
    name: "zh-TW-YunJheNeural",
    rates: {
      title: "+15%",
      content: "+25%",
      summary: "+12%",
      cta: "+20%",
    },
  },
};

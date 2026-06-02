import { z } from "zod";

export const BrandKitSchema = z.object({
  name: z.string(),
  logo: z.string().optional(),
  watermark: z.string().optional(),
  colors: z.object({
    primary: z.string().default("#FF6B35"),
    secondary: z.string().default("#004E89"),
    accent: z.string().default("#FFD700"),
    text: z.string().default("#FFFFFF"),
    subtitle_bg: z.string().default("rgba(0,0,0,0.6)"),
  }).default({}),
  typography: z.object({
    title: z.string().default("Noto Sans TC Bold"),
    subtitle: z.string().default("Noto Sans TC"),
    subtitle_size: z.number().default(48),
  }).default({}),
  intro: z.object({
    /** Whether to prepend the intro segment to the final video. Defaults true to preserve existing brand behavior; set false to skip. */
    enabled: z.boolean().default(true),
    style: z.string().default("minimal"),
    duration: z.number().default(3),
    music: z.string().optional(),
    /** Optional pre-rendered mp4 to play as intro. When set, replaces the React IntroSequence component. Path relative to repo root. */
    video_path: z.string().optional(),
  }).default({}),
  outro: z.object({
    /** Whether to append the outro segment to the final video. Defaults true; set false to skip. */
    enabled: z.boolean().default(true),
    style: z.string().default("minimal"),
    duration: z.number().default(5),
    subscribe_text: z.string().default("Subscribe"),
    social_links: z.array(z.string()).default([]),
    /** Optional pre-rendered mp4 to play as outro. When set, replaces the React OutroSequence component. Path relative to repo root. */
    video_path: z.string().optional(),
  }).default({}),
  hook: z.object({
    enabled: z.boolean().default(false),
    duration: z.number().min(5).max(30).default(10),
    cut_interval: z.number().positive().default(1.3),
    /** Threat / FOMO intensity injected into hook-writer prompt.
     *  - mild:     提醒、警示，不威脅。教育/生活/健康類適用。
     *  - moderate: 點出損失，製造緊迫感但不誇張（預設）。
     *  - fierce:   攻擊性、緊迫感拉滿。商業/投資/科技焦慮類適用。
     */
    threat_level: z.enum(["mild", "moderate", "fierce"]).default("moderate"),
  }).default({}),
  /**
   * YouTube thumbnail generation. When enabled, `auto-speech thumbnail` builds
   * a 1920×1080 PNG using hook.headlines[0] (or fallback) as the punch text
   * and a Pollinations-generated character image on the right half.
   * `publish-youtube` auto-uploads thumbnail.png if present alongside final.mp4.
   */
  /**
   * YouTube publish scheduling. Used by publish-youtube --auto-schedule to
   * compute the next drip-publish slot.
   *
   *   daily_slot: 每天固定發布時段 (24h 格式 HH:MM, brand timezone)
   *   weekly_slots: 7 元素陣列 (週一~週日), 各自時段或 null 表示該天不發
   *                 同時設了 daily_slot 與 weekly_slots → weekly_slots 勝出
   *   timezone: brand 在地時區 (預設 Asia/Taipei, UTC+8 無夏令)
   *
   * 不同題材最佳發布時段差很大 (AI/科技類: 07:00 或 21:30;
   * 娛樂類: 19:00-21:00; 學習/育兒: 09:00-11:00 等)。
   */
  publish: z.object({
    schedule: z.object({
      daily_slot: z.string().regex(/^\d{2}:\d{2}$/).default("19:45"),
      weekly_slots: z.array(z.string().regex(/^\d{2}:\d{2}$/).nullable()).length(7).optional(),
      timezone: z.string().default("Asia/Taipei"),
    }).default({}),
  }).default({}),
  thumbnail: z.object({
    enabled: z.boolean().default(false),
    /** Fixed character description so the same persona appears across episodes
     *  (brand recognition). Episode-specific expression is appended at runtime. */
    character_prompt: z.string().default(
      "young Asian male YouTuber, glasses, plain dark t-shirt, friendly knowledge influencer aesthetic, half body shot",
    ),
    /** Art style passed to image generator. */
    style: z.enum(["illustrated", "anime", "realistic"]).default("illustrated"),
    /** Image generation backend:
     *  - "gemini" (default): Gemini Imagen 3 — needs GEMINI_API_KEY, paid, much
     *    better photoreal / dramatic faces / consistent characters.
     *  - "pollinations": free, no auth, but generic generic-looking output and
     *    frequent rate-limit. Fallback / dev mode.
     */
    provider: z.enum(["gemini", "pollinations"]).default("gemini"),
    /** Callout label overlays — small floating text tags rendered ON TOP of the
     *  Imagen-generated scene. Source: script.hook.headlines[2..] (first two
     *  go to main title + subline; rest become callouts). Imagen can't render
     *  Chinese text reliably so we always overlay it via Remotion.
     */
    callouts: z.object({
      style: z.enum(["tag", "badge", "minimal"]).default("tag"),
      max_count: z.number().int().min(0).max(5).default(3),
    }).default({}),
  }).default({}),
  watermark_position: z.string().default("bottom-right"),
  watermark_opacity: z.number().default(0.3),
  transitions: z.object({
    title_slide: z.string().default("zoom"),
    content_slide: z.string().default("crossfade"),
    duration: z.number().default(0.8),
  }).default({}),
  designer: z.object({
    style: z.string().default("cinematic"),
    provider: z.string().default("gemini"),
    negative_prompt: z.string().default("text, watermark, blurry"),
  }).default({}),
  /**
   * Optional background music played during scenes.
   * Audio ducking:
   *   - During intro + outro → `volume_idle` (louder, since there's no narration)
   *   - During content scenes → `volume_ducked` (lower, behind narration)
   *   - Smooth ramp between idle↔ducked (`duck_transition_sec`)
   * Legacy `volume` field (single value) still works as a fallback when idle/ducked are not set.
   */
  background_music: z.object({
    path: z.string().optional(),
    volume: z.number().default(0.12),                // legacy single-volume fallback
    volume_idle: z.number().optional(),              // during intro + outro
    volume_ducked: z.number().optional(),            // during scenes with narration
    duck_transition_sec: z.number().default(0.8),    // ramp duration idle ↔ ducked
    fade_in_sec: z.number().default(2),
    fade_out_sec: z.number().default(3),
    /** Copyright credit line shown in outro + YouTube description (if path is set). */
    credit: z.string().optional(),
  }).default({}),
  /**
   * Narrator personality dials (0-10 each).
   * Consumed by NARRATOR_PROMPT + SCRIPT_REWRITE_PROMPT.
   *
   * humor:       0=嚴肅紀錄片 / 3=偶爾自嘲 / 5=每場景一處幽默 / 8=喜劇 / 10=脫口秀
   * liveliness:  0=冥想沉思 / 3=冷靜沉穩 / 5=平衡起伏 / 7=活潑有情緒 / 10=熱血雀躍
   * formality:   0=閒聊朋友 / 5=正式講者 / 10=學術嚴謹
   */
  narrator: z.object({
    humor: z.number().min(0).max(10).default(4),
    liveliness: z.number().min(0).max(10).default(6),
    formality: z.number().min(0).max(10).default(6),
  }).default({}),
  /**
   * Voice synthesis settings.
   * `provider`: one of three engines:
   *   - "edge-tts"   (free, current default)
   *   - "google-tts" (Google Cloud WaveNet, uses GOOGLE_APPLICATION_CREDENTIALS)
   *   - "voxcpm"     (local voice cloning via FastAPI daemon; see voxcpm-service/)
   * `name`: voice identifier — format depends on provider:
   *   - edge-tts:   "zh-TW-YunJheNeural", "zh-TW-HsiaoChenNeural", etc.
   *   - google-tts: "cmn-TW-Wavenet-A" (female), "cmn-TW-Wavenet-B" (male), "cmn-TW-Wavenet-C" (male)
   *   - voxcpm:     ignored (clones from `voxcpm.reference_audio_path`)
   * `rates`: speech rate per scene_type (always in "+X%" format; converted to provider-native numeric internally).
   *          Ignored by voxcpm (model decides pacing from reference audio).
   * `voxcpm`: extra options when provider === "voxcpm". See VoxCPMConfigSchema in src/config.ts.
   */
  voice: z.object({
    provider: z.enum(["edge-tts", "google-tts", "voxcpm"]).default("edge-tts"),
    name: z.string().default("zh-TW-YunJheNeural"),
    rates: z.object({
      title: z.string().default("+15%"),
      content: z.string().default("+25%"),
      summary: z.string().default("+12%"),
      cta: z.string().default("+20%"),
    }).default({}),
    voxcpm: z.object({
      service_url: z.string().default("http://127.0.0.1:8765"),
      reference_audio_path: z.string().optional(),
      cfg_value: z.number().optional(),
      inference_timesteps: z.number().optional(),
      denoise: z.boolean().optional(),
    }).optional(),
  }).default({}),
});

export type BrandKit = z.infer<typeof BrandKitSchema>;

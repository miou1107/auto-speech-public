# File List

All source files under `src/`.

## Core

- `src/cli.ts` — unified CLI entry point with subcommands (slides, slides-md, ppt, narrate, voice, content, highlights, pollinations, manifest, render, review, iterate, append-slides, summary, all, publish-youtube). Global `--brand <name>` flag. Each action is wrapped in `withRunLogger()` for per-run stats.
- `src/slides-md-loader.ts` — `parsePlanMarkdown` (parser) + `writeSlidesFromPlan` (writer). Builds `scenes/scene-N.json` + `manifest.json` from a `plan.md` outline (used by adog Stage 4 `produce`; bypasses Google Slides extract).
- `src/pipeline.ts` — high-level pipeline functions used by CLI; each step is independent and idempotent. Includes `parsePageRange()`, `appendSlides()`, `resolveVersionedDir()`, skip-existing logic in voice/content/highlights.
- `src/types.ts` — shared TypeScript interfaces (Script, Scene, SceneAssets, SceneContent, Storyboard, Manifest, TimingEvent, KaraokeSegment)
- `src/config.ts` — YAML config loader with Zod schema validation
- `src/manifest.ts` — builds a Manifest from script + assets
- `src/override.ts` — checks for per-scene override assets (custom images/audio) in override/ dir
- `src/logger.ts` — per-run logger + stats tracker. `withRunLogger(outputDir, stage, fn)` wraps each CLI command. Writes to `<outputDir>/logs/<ts>_<stage>.log` + appends to `<outputDir>/.stats.json`. `callClaudeJson()` auto-tracks via `getLogger()`.
- `src/summary.ts` — produces a run summary report: video metrics (length, scenes, pages, narration chars, mp4 size), per-stage aggregated table (runs, duration, Claude calls, tokens, items), last 5 runs. Auto-printed after `render`; also callable via `auto-speech summary <dir>`.

## OCR + Region Highlighting

- `src/ocr/tesseract.ts` — Tesseract OCR wrapper (chi_tra+eng, PSM 11 sparse-text). Parses TSV output, merges word-level rows into labeled regions. Returns `SceneRegions` with normalized bbox (0-1). Uses `sips` (macOS) for image dimensions.
- `src/ocr/match.ts` — scores karaoke segments against diagram regions (text overlap + keyword match + 2-gram fuzzy + OCR confidence weighting). Tags each segment with best-match `active_region_id`.

## Brand

- `src/brand/schema.ts` — Zod schema for BrandKit (colors, typography, intro/outro, transitions, watermark, designer, background_music, **narrator personality dials** humor/liveliness/formality 0-10, **voice settings** name + per-scene-type rates)
- `src/brand/loader.ts` — reads brands/<name>/brand.yaml and validates against schema. Exports `resolveBrandName()` (reads `AUTO_SPEECH_BRAND` env var) + `resolveBrandDir()` (returns `brands/<name>`). CLI flag `--brand <name>` sets the env var.
- `src/brand/defaults.ts` — fallback BrandKit when no brand.yaml exists

## Profiles (brands/)

- `brands/default/brand.yaml` — default profile (跨域精進研究社)
- `brands/跨域版/brand.yaml` — v2.8 production profile: humor=4, liveliness=6, formality=6, burnt sienna/cream visual, zh-TW-YunJheNeural voice

## Director (script + storyboard)

- `src/director/index.ts` — orchestrates ingest → script → storyboard
- `src/director/ingest.ts` — parses input (slides/ppt/url/file/topic) into IngestedContent
- `src/director/script-writer.ts` — generates structured Script via Claude (CLI or API)
- `src/director/hook-writer.ts` — `writeHook(script, durationSec)` LLM 生成「賣關子」cold-open narration；失敗回 null 不擋 pipeline
- `src/director/storyboard.ts` — generates Storyboard with image prompts
- `src/director/ppt-extractor.ts` — extracts pptx → png (via LibreOffice + poppler) + speaker notes (via JSZip XML parsing)
- `src/director/claude-cli.ts` — abstraction over Claude (defaults to local `claude` CLI subscription, falls back to Anthropic API if CLAUDE_USE_API=1)
- `src/director/prompts/script-system.md` — system prompt for script writer (dynamic scene planning: AI decides scene count, ordering, split/merge/reorder based on source material)
- `src/director/prompts/hook-system.md` — system prompt for cold-open「賣關子」hook narration (suspense, no spoilers)
- `src/director/prompts/storyboard-system.md` — system prompt for storyboard

## Designer (image generation)

- `src/designer/index.ts` — orchestrator switching between providers (gemini/flux/sdxl-local/none)
- `src/designer/gemini-imagen.ts` — Gemini Imagen 3 (requires Vertex AI / paid)
- `src/designer/pollinations.ts` — Pollinations.ai (free, no API key, default)
- `src/designer/slides-extractor.ts` — extracts slide thumbnails + speaker notes from Google Slides
- `src/designer/style-guide.ts` — composes brand-aware image prompts

## Voice (TTS)

- `src/voice/index.ts` — orchestrates TTS for all script scenes; three-way provider dispatch (`edge-tts` / `google-tts` / `voxcpm`) based on `brand.voice.provider`. Exports `normalizeNarration()` (H1/H2 → 上半年/下半年 for both TTS + subtitles), `VoiceProvider` type, `VoxCPMRuntimeOptions`. Internal `preprocessForTTS()` letter-spaces acronyms for Edge TTS only (Google WaveNet + VoxCPM read them natively).
- `src/voice/edge-tts.ts` — Edge TTS subprocess wrapper, parses VTT for timing
- `src/voice/google-tts.ts` — Google Cloud TTS adapter via `@google-cloud/text-to-speech` SDK. SSML conversion: `[pause]` → `<break time="200ms"/>`. Exports `markersToSsml()`, `escapeSsml()`, `rateStringToSpeakingRate()` for testing + composability. Uses `GOOGLE_APPLICATION_CREDENTIALS`.
- `src/voice/voxcpm.ts` — VoxCPM voice-cloning adapter; HTTP client for `voxcpm-service/` daemon + ffmpeg WAV→MP3 transcode with two-pass EBU R128 loudness normalization (-16 LUFS). Handles `[pause]`/`[pause:long]`/`[pause:soft]` chunking: soft markers crossfade (no audible silence), hard markers concat with silence. Uses `undici.fetch` + `Agent({ headersTimeout: 30min })` for long synthesis. Exports `synthesize`, `synthesizeWithVoxCPMMarkers`, `callVoxCPMService`, `parseToChunks`.
- `src/voice/marker-synthesis.ts` — marker-aware Edge TTS synth (splits at pauses, concats with silence)
- `src/voice/timing.ts` — segments raw TTS timing events into karaoke segments
- `src/voice/estimate-timing.ts` — proportional timing estimation when only sentence-level VTT is available

## Editor (Remotion video)

- `src/editor/Root.tsx` — Remotion entry; registers LongVideo + ShortVideo + IntroPreview/OutroPreview/HookPreview dev compositions; loads Google Fonts
- `src/editor/compositions/LongVideo.tsx` — full video composition: Hook → Intro → Scenes → Outro with transitions + watermark
- `src/editor/compositions/ShortVideo.tsx` — short-form composition for single scenes
- `src/editor/components/HookSequence.tsx` — cold-open hook segment: quick-cut montage of scene images (1.3s/cut default) + vignette + 72px karaoke + hook audio
- `src/editor/components/SlideScene.tsx` — single scene; dispatches `slide-full`/`hero`/`slide`/`ai-overlay`/`card` layout with blurred backdrop, Ken Burns, fade-in, lower-third decorative bar
- `src/editor/components/SlideFullLayout.tsx` — "show the diagram big, no overlay" layout. Renders slide image fit-contain with karaoke subtitle, plus per-sentence region highlight (glow border on active region) + gentle pan toward active region center + active-region label chip
- `src/editor/components/RegionHighlight.tsx` — animated glow/pulse border over a normalized bbox on the slide image. Used by SlideFullLayout when karaoke segment has `active_region_id`
- `src/editor/components/ContentCard.tsx` — animated title + bullets card; supports overlay or full-screen mode
- `src/editor/components/KaraokeSubtitle.tsx` — sentence-level subtitles with keyword highlighting and strong dark halo
- `src/editor/components/IntroSequence.tsx` — literary book-cover intro: serif typography, gold ornaments, paper grain
- `src/editor/components/OutroSequence.tsx` — matching outro: 感謝觀看 + closing line
- `src/editor/components/EndCard.tsx` — short-form CTA end card
- `src/editor/components/Watermark.tsx` — brand watermark overlay (configurable position/opacity)
- `src/editor/components/FilmGrain.tsx` — global SVG turbulence noise overlay for documentary feel
- `src/editor/components/AudioReactiveBar.tsx` — top gold bar that pulses with narration via `@remotion/media-utils`
- `src/editor/components/CalligraphyStroke.tsx` — hand-drawn brush stroke with stroke-dashoffset animation (replaces straight gold lines)
- `src/editor/components/InkDropTransition.tsx` — custom Remotion transition: radial ink mask expansion (used for chapter markers)
- `src/editor/components/BackgroundMusic.tsx` — looped background track with fade-in/out envelope + voice-ducking via `buildDuckingEnvelope`
- `src/editor/components/ducking-envelope.ts` — pure helper that builds monotonic `interpolate()` keyframes for BGM ducking; handles preview clips where `durationInFrames` < full-timeline `outroStart`
- `src/editor/components/visuals/TimelineDiagram.tsx` — animated horizontal timeline with spring-in nodes
- `src/editor/components/visuals/ComparisonChart.tsx` — side-by-side comparison with VS badge
- `src/editor/components/visuals/StatsCounter.tsx` — animated large number counter with suffix + label
- `src/editor/components/visuals/FlowDiagram.tsx` — A → B → C flow with spring-in boxes, drawn arrows, and traveling shimmer light
- `src/editor/components/visuals/ListCards.tsx` — horizontal/vertical card grid for 2-4 bullets with big numbers and key phrases
- `src/editor/components/BackgroundMusic.tsx` — looped BGM with fade-in/out (disabled by default)
- `src/qa/graders.ts` — Claude-CLI-based graders for script, narration, content, subtitles, illustrations + 3-persona test audience
- `src/qa/review.ts` — orchestrator producing `quality-report.json` with overall score and stage breakdown
- `src/qa/iterate.ts` — iteration loop: review → auto-regenerate weak stages with critique → re-review until target score or max rounds reached
- `src/editor/hooks/useBrand.ts` — React context + hook providing BrandKit to all components

## Publisher

- `src/publisher/index.ts` — unified publish dispatcher
- `src/publisher/oauth.ts` — YouTube OAuth 2.0 flow with local loopback server, token cached at `~/.config/auto-speech/youtube-token.json`
- `src/publisher/youtube.ts` — YouTube Data API v3 upload (uses OAuth from oauth.ts) with chapters and captions
- `src/publisher/youtube-shorts.ts` — Shorts upload variant

## Designer (image generation) — Focus Regions

- `src/designer/focus-regions.ts` — validator, fail-closed override loader, Gemini Vision focus detection
- `src/designer/enrich-focus.ts` — pipeline orchestrator that wires manual override + AI detection into the manifest

## Editor (Remotion video) — Region Transform

- `src/editor/region-transform.ts` — pure aspect-aware region zoom transform math (segment-based, edge-clamped padding)

## Tests

- `src/__tests__/` — Vitest test suites for config, brand, director, voice (edge/google/voxcpm), designer, manifest, publisher, integration
- `src/__tests__/region-transform.test.ts` — transform math tests (32 cases)
- `src/__tests__/focus-regions.test.ts` — validator + override loader + Gemini parser tests
- `src/__tests__/enrich-focus.test.ts` — pipeline integration fail-closed tests
- `src/__tests__/fixtures/make-png.ts` — PNG fixture generator (no extra dep)
- `src/__tests__/slides-md-loader.test.ts` — `parsePlanMarkdown` + `writeSlidesFromPlan` coverage (13 cases: parser, writer, edge cases)
- `test-fixtures/plan-sample.md` — sample plan.md outline used by `slides-md-loader` tests + smoke testing the `slides-md` CLI subcommand

## Modified files (v2.8 region zoom)

- `src/types.ts` — added BBox, FocusRegion, extended SceneContent and SceneAssets
- `src/manifest.ts` — added readPngDimensions, populates image dims + narration
- `src/pipeline.ts` — calls enrichWithFocusRegions after manifest build
- `src/editor/components/SlideScene.tsx` — uses computeFocusTransform + gateFocusRegions
- `src/config.ts` — added FocusRegionsConfigSchema
- `config.example.yaml` — documents focus_regions block

## Notes

- VoxCPM voice-cloning provider (`src/voice/voxcpm.ts`) is wired but requires a separately-hosted FastAPI daemon to function; not included in this shared distribution. Use `provider: "edge-tts"` (default) or `"google-tts"` instead.

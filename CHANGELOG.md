# Changelog

## [Unreleased]

### Fixed — publish-youtube 自動聲明非兒童專屬

- `selfDeclaredMadeForKids: false` 寫入上傳 payload（scheduled 和即時兩條路徑都有）。
- 背景：COPPA 法規要求每支 YT 影片需聲明是否兒童專屬；不聲明 → YouTube 標記「需要聲明」→ 停用個人化廣告、留言等功能。Vin 頻道（GEO/AI/職場）都是成人內容，自動設 false 省去手動勾選。

### Fixed — 字幕單段最多 1-2 行（不再出現 4-5 排文字牆）

- 觀察：實際上 YouTube 影片中段字幕一次出現 100+ 字、覆蓋大半畫面。
- 根本原因：Edge TTS 對 zh-TW narration 通常回「整句一個 VTT cue」，
  `segmentKaraoke` 用句號斷句，沒句號就一段就是 100+ 字。
- 修法：`src/voice/timing.ts` 新增 `subdivideLongSegments(segments, maxChars=26)`
  post-process，先用軟標點（、，；,;) 切細，沒標點時 hard 切。
  時間軸按字數比例分配給 sub-segment，原始軌道無縫覆蓋。
- 套用在 `synthOneNarration` 兩條 path（timing events / plain-text fallback）。
- 加 3 個 unit test 確認 short/punctuation-split/hard-split 路徑。

### Added — YouTube thumbnail 自動生成 + headlines「自說自話」原則

- **publish-youtube 缺圖自動補生** — 偵測 thumbnail.png 不存在 +
  `brand.thumbnail.enabled=true` → 自動呼叫 `generateThumbnail()` 補一張
  再上傳。確保每支 publish 都有縮圖，不用記得手動跑 `thumbnail` step。
- 新 CLI: `npx tsx src/cli.ts thumbnail <outputDir>`
- Brand 新增 `brand.thumbnail.{enabled, character_prompt, style}` 三欄
- 視覺架構（1920×1080 YouTube 規格）:
  - 左半: 大字 punch headline (yellow, 純陰影立體) + 紅條 + 品牌名
  - 右半: Pollinations 生成 AI 人物（依 headline 推導表情：concerned / shocked / disappointed / alarmed）
  - 暗灰漸層 + 左邊 fade 銜接兩半
- Pixel-based 字級自適應 (`pickFontSize`): 估算 CJK 1.0 / Latin 0.55 / space 0.3，保證單行不撞邊
- Pollinations 加 retry+backoff (3 attempts: 10s/30s/60s)，並在生圖最終失敗時 fallback 到「無人物、純文字」也能輸出
- publish-youtube 自動偵測 `<outputDir>/thumbnail.png` 上傳 (`videos.thumbnails.set`)，失敗 non-fatal
- Symlink trick 處理 outputDir 在 repo 外的 staticFile() 限制（同 render 用法）

### Changed — hook headlines 必須「脫離 narration 獨立看得懂」

- 觀察：LLM 在 fierce 級下會寫出「AI 不認你」「對手在動手」這種**抽象、需要 context 才能懂**的 headline。直接拿去當縮圖完全讀不通。
- hook-system.md 加新規則：headlines 同時供影片內 + YouTube 縮圖使用，**必須脫離 narration 也能 1 秒讀懂**。
- 字數上限 8 → 10 字（給更多空間放主詞+受詞）；hook-writer.ts 對應放寬 12→16 chars
- DO/DON'T 強範例對照：
  - ❌ "AI 不認你" → ✅ "AI 沒提到你"
  - ❌ "對手在動手" → ✅ "對手被 AI 推薦"
  - ❌ "今天揭曉" → ✅ "今天教你怎麼做"
- 實測升級前後對比：
  - 前: `AI 不認你 / 對手已被點名 / 怎麼讓 AI 提你？` (抽象)
  - 後: `AI 根本沒提到你 / 對手被 AI 推薦了 / 你的排名救不了你` (具體)

### Changed — hook 時長 / 視覺穩定度 / 防呆 strip marker

- Hook 時長範圍 5–15s → 5–30s；default brand `hook.duration` 改 25s（給 fierce 級足夠堆兩個威脅點空間）
- Hook 用 `+0%` 語速合成（不再沿用 content 的 +25%）— TTS 變慢、戲劇感更足、`[pause:long]` 更明顯
- Hook prompt 加最少字數強制（`target × 4.5`）+ 鼓勵用 `[pause:long]` 拉長戲劇停頓
- HookSequence 視覺穩定度：
  - 拿掉切鏡白光快閃（高頻閃讓人不舒服）
  - Ken Burns zoom 1.0→1.12 改成 1.0→1.06（移動感減半）
  - 自適應切鏡算法：每張圖最多用 2 次、每切最少 3s、再依 cut_interval 計算實際切數
  - 2 張底圖 / 21s hook 例：12 切 → 4 切（每張各 5.25s，A→B→A→B 不重覆）
- Intro 時長 3s → 6s（給品牌印象消化時間）
- Outro 時長 6s → 15s（前 3s 動畫 + 12s 靜態收尾 + BGM）
- 防呆：`deriveContentFallback` 加 `stripVoiceMarkers`，避免 `[bright][/warm]` 等語氣標記漏到 ContentCard 畫面（production 跑完整 extractContent 就不會有此問題，這層是雙保險）

### Changed — hook prompt 加白話強制原則

- 觀察到 LLM 在 fierce 級下會冒出「揭曉關鍵分水嶺」這種文青詞，觀眾聽不懂就跳走。
- `hook-system.md` 加 🚨「白話強制原則」段落：
  - 禁用清單：分水嶺、典範轉移、賦能、解構、重塑、生態系、價值主張、揭曉、揭祕、探討、剖析…
  - 對照表給出每個禁用詞對應的白話講法
  - 檢查法：「我會這樣跟巷口賣豆漿的阿姨講話嗎？不會→重寫」
- 驗證對照：
  - 升級前 LLM 寫的 "YouTube 被 AI 當成權威語料" → 偏文
  - 升級後 LLM 寫的 "你的對手已經被 AI 引用了——而 AI 根本沒提到你。不是因為你不好，是因為你還在玩 SEO，對手在玩 GEO。今天就看到底差在哪。" → 白話、有威脅感

### Added — hook visual richness + FOMO prompt + `threat_level` dial

- HookSequence 重做視覺層：
  - 切鏡瞬間白光快閃（trailer splice feel）
  - 大字背後浮現超大半透明符號（?, !, ◆ — 依文字判斷）
  - 大字下方掃過紅色強調條（綜藝節目「重點」橫條風）
  - 大字改用 Noto Sans TC w900 黑體 + 純陰影立體感（不再用 stroke，避免中文筆畫被切爛）
  - 字級依字數自動調整（≤6 字 = 180px、≤10 字 = 130px、否則 96px）
- Hook prompt 升級成 FOMO/威脅優先框架：
  - 結構化 Role / Objective / Constraints / Format
  - 明確 0-3s 威脅、3-6s 懸念、6-end 拉入的 narrative arc
  - DO/DON'T 清單禁掉「你以為..."、「讓我們來看」等弱句
  - Output 加 `headlines: string[]` — 3-5 個 3-8 字 FOMO 短句
- `brand.hook.threat_level: "mild" | "moderate" | "fierce"` dial：
  - mild：溫和提醒，適用教育/生活/健康
  - moderate：中等緊迫（預設）
  - fierce：攻擊性、緊迫感拉滿，適用商業/投資/科技焦慮
  - 跨域精進 default brand 設成 `fierce`
- Manifest 新增 `hook_headlines?: string[]` 欄位，從 script.hook.headlines 透傳
- pipeline 修補：slides-md 路徑繞過 runDirector，改在 narratorRewrite 也跑 writeHook（idempotent）

### Added — `hook` cold-open segment (YT 前 10 秒賣關子)

- 新增 5–15 秒 hook 前段，在 intro 前播放，搶 YouTube 前 10 秒 retention。
- Director: 新增 `writeHook` step，用 LLM 從完整腳本抽精華寫「賣關子」narration
  (`src/director/hook-writer.ts` + `prompts/hook-system.md`)。LLM 失敗或回空就跳過 hook、不擋 pipeline。
- Voice: 重構出 `synthOneNarration` helper，hook narration 走同一個函式產出
  `hook.mp3` + karaoke。TTS 失敗也是 graceful skip。
- Editor: 新元件 `HookSequence` — 從 scene 圖均勻取樣做快剪（預設 1.3s/張、可調）+
  vignette + 飽和對比加強 + 大字 karaoke 字幕（72px）。硬切、無 Ken Burns、trailer 感。
- BGM ducking: hook 視為「有旁白」區段 — envelope 從 frame 0 開始就 ducked，
  ramp 到 intro 變 idle，scenes 再 ducked，outro 回 idle。
- Brand schema: 新增 `hook { enabled, duration (5-15), cut_interval }` 區塊。
  `brands/default/brand.yaml` 已 opt-in。
- 播放順序：Hook → Intro → Scenes → Outro。

### Added — intro / outro `enabled` brand flags + 重做動畫

- `brand.intro.enabled` / `brand.outro.enabled` 旗標獨立控制片頭片尾是否播。
  pipeline、mergeSubtitles、renderMedia 都尊重這兩個旗標。
- IntroSequence / OutroSequence 視覺重做（米色 + 菱形格紋 + 深綠襯線標題 +
  Est. / Fin tag）。透過 `IntroPreview` / `OutroPreview` Remotion composition
  重新乾淨渲染 mp4（取代原本含 Remotion Studio 進度條的舊 mp4）。

### Changed — BGM ducked 音量降到 0.02

- `brand.background_music.volume_ducked` 從 0.05 → 0.02（default brand）。
  講話時 BGM 幾乎只剩氣氛底音。

### Added — `publish-youtube` scheduled publishing

- `YouTubeMetadata.publishAt?: string` — ISO timestamp; when set the upload becomes private + YouTube auto-publishes at exactly that time
- `uploadToYouTube` honors `meta.publishAt`: privacy forced to `private`, `status.publishAt` sent
- `nextSlotAfter(after: Date)` — pure helper, returns next 19:45 Asia/Taipei (= 11:45 UTC, no DST) strictly after `after`
- `findNextScheduleSlot()` — scans channel's own uploads for scheduled-private videos, returns next 19:45 slot after the latest one (drip-publish 1 video / day)
- CLI: `publish-youtube` gains `--publish-at <iso>` (explicit) and `--auto-schedule` (compute next 19:45 slot)
- 4 new tests for `nextSlotAfter` (same-day / next-day / strict-after / month-boundary)

### Added — `slides-md` subcommand

- `src/slides-md-loader.ts` — `parsePlanMarkdown` (parser) + `writeSlidesFromPlan` (writer). Parses AI-written `plan.md` outlines → `scenes/scene-N.json` (with `image_prompt` stashed for the illustrations step) + `manifest.json`.
- `src/cli.ts` registers `slides-md <dir>` subcommand.
- Used by adog Stage 4 `produce`: bypass Google Slides extract, AI directly writes markdown that feeds the existing render pipeline.
- `SceneAssets` interface in `src/types.ts` gains optional `image_prompt?: string` field for cross-step communication.
- Test fixture: `test-fixtures/plan-sample.md`.
- New tests: 13 in `src/__tests__/slides-md-loader.test.ts` (parser + writer + edge cases).
- Local vitest config (`vitest.config.ts`) added so tests are reachable under the worktree path.

## v2.9.7 — 2026-04-21

黑屏防線補齊，順手修一個 `--preview` 的 crash：

- **fix(render): 黑屏防線擴大** — `v2.9.5` 的 bundle 清理只在 `try` block 裡跑，但 `bundle()` 本身在 `try` **外面**；若 `bundle()` 或 `selectComposition()` 丟錯，2GB bundle 依舊 leak。現在把三段全包進同一個 `try/finally`，任何失敗路徑都清。
- **feat(render): 磁碟 precheck** — render 前 `statfs` 檢查輸出目錄可用空間，低於 5GB 直接拒絕開工並印出「ENOSPC mid-render = silently black final frames」提醒，以後不用猜為什麼尾端全黑。
- **fix(logger): render log 不再永遠空白** — `withRunLogger` 現在把 `console.log / warn / error` tee 到 stage log 檔（之前 log 只剩 184 bytes 的 start/end 戳記，任何錯誤訊息都看不到）。用 `util.format` 處理 objects，finally 還原 console，即使 throw 也乾淨。
- **fix(editor): `--preview` 不再因 BGM ducking 關鍵幀 crash** — `BackgroundMusic` 的 keyframes 混了「全影片 frame」（`outroStart≈30683`）與 preview 的 `durationInFrames=300`，`interpolate()` 吐 `inputRange must be strictly monotonically increasing`。新 helper `ducking-envelope.ts` 只保留範圍內 keyframes，並依 clip 結束時的真實狀態合成收尾點，preview 留在 ducked 音量（仍在場景中），不會硬掰成 idle。
- 新增測試：`logger-tee.test.ts`（3 case）、`ducking-envelope.test.ts`（6 case，含原本 crash 的 reproduction）。167/167 全綠。

## v2.9.6 — 2026-04-21

- **voice post-process: afftdn → EQ (presence 3kHz +2dB / air 9kHz +4dB)** — `afftdn=nr=12:nt=w` 去噪把 consonants 和 transients 抹糊了（Vin 實聽「隔一層布」悶悶的）。換成兩段 `equalizer` 拉高清晰度（3kHz 子音 +2dB、9kHz 空氣感 +4dB），音色還原度明顯提升。
- **idempotency marker** — post-process 結束後在 mp3 旁寫 `<file>.processed` 空檔。EQ 不是 idempotent（重跑會疊加 high-frequency boost 到過亮），用 marker 檔讓重跑 pipeline 時 `postProcessOne` 能 skip 已處理的 scene。

## v2.9.5 — 2026-04-20

- **fix: 黑屏元凶找到了 — Remotion 不清暫存** — 每次 `bundle()` 會把 repo + chrome headless shell（~2GB）copy 到 `/var/folders/.../T/remotion-webpack-bundle-*/`，**用完不清**。幾十次 render 累積後磁碟滿 → 後面的 frame 讀不到素材 → 靜默渲染黑屏（render log 沒 error，超陰險）。`renderVideo` 的 `finally` block 加上 `rm -rf bundled-dir`，每次 render 完自動清。
- **ducking 再壓低**：`volume_ducked 0.08 → 0.05`（Vin 實測 0.08 還吵）。
- **voxcpm reference + cfg tuning**：cfg 1.2/1.5 試過音色偏離，2.0 最穩。下次 voice 重跑生效。
- **字幕 cap 22 → 28 / softLimit 12 → 16**：1080p 實測 28 字單行不折。既有 subs 不受影響（已 baked），下次 voice 重跑時生效。

## v2.9.4 — 2026-04-20

Three render-path fixes that surfaced when running the full v2.9 pipeline end-to-end:

- **webpack resolve for `.ts` imports** — removed `.js` extension from `SlideScene.tsx`'s `region-transform` import and from `region-transform.ts`'s `../types` import. Remotion's webpack bundler (unlike tsc/vitest) doesn't auto-rewrite `.js → .ts` for local sources, so the extensions blocked the renderer.
- **absolute paths outside repo** — when `output_base` is outside the repo (default `~/Documents/gen_video`), scene image/audio paths in the manifest are absolute and Remotion's `staticFile()` rejects them. `renderVideo` now creates an ephemeral symlink `<repo>/.render-output-<ts> → <outputDir>` and rewrites manifest paths through it; symlink removed in a `finally` block.
- **brand SFX stubs** — `LongVideo.tsx` hard-references `brands/default/sfx/{intro,transition}.mp3`; added silent 0.3–1.0s placeholders and a `.gitignore` exception so they check in.

## v2.9.3 — 2026-04-19

- **HTML → mp4 intro/outro** — `brand.intro.video_path` / `brand.outro.video_path` (optional) let a pre-rendered mp4 replace the React `IntroSequence` / `OutroSequence` components in `LongVideo.tsx`. When set, Remotion plays it via `OffthreadVideo`.
- **`scripts/html-to-mp4.ts` tool** — converts self-contained HTML (bundler pattern with base64 assets) to mp4 via headless Playwright + ffmpeg. Waits for `#__bundler_loading` to disappear, trims the unpacking phase from the final mp4 so it starts at visible-content frame 0. Usage: `npx tsx scripts/html-to-mp4.ts <html> --duration <sec>`.
- **default brand now uses 跨域精進研究社 片頭/片尾** — 3s intro + 6s outro, mp4 stored in shared asset pool (`~/Documents/gen_video/_assets/intro_outro/`), referenced via `brands/default/intro_outro` symlink.
- added `playwright` as dev dep (+ Chromium) for the converter.

## v2.9.2 — 2026-04-19

- **shared asset pool** at `~/Documents/gen_video/_assets/{bgm,voice_refs,logos,fonts,sfx}/` — media assets live outside the repo so they survive worktree deletion and are shared across brands. Each brand's `music/` is a symlink into `_assets/bgm/`.
- **subtitle splitter (`plain-text-karaoke.ts`)** — when TTS returns no word-level timing (VoxCPM / Google TTS / marker-mode), karaoke segments are now split by punctuation + char caps (hard 22 / soft 12) with `[pause]` markers preserved as real silence gaps. Tone-direction markers (`[warm]`, `[emphasis]`, …) are stripped from displayed text. Scene 10's 97-char monster became six ≤22-char lines.
- **gap-based karaoke segmentation (`timing.ts`)** — Edge TTS word-level events now split on real pauses: `≥0.5s` gap always breaks; `≥0.25s` gap breaks once past soft limit.
- **default brand now has BGM + ducking** — `Scandinavianz "Advertising"` as idle 0.32 / ducked 0.08 / 1s ramp. Previously only `跨域版` had this wired.

## v2.9.1 — 2026-04-19

- **unify main branch** — merged `vin/cool-agnesi` (v2.8–v2.9 VoxCPM + Google TTS + BGM ducking + slide-full + OCR regions) with main's parallel line (slide region zoom + focus_regions config + configurable output_base). Single `main`, worktree retired.
- **default voice → VoxCPM (Vin's own voice)** — `brands/default/brand.yaml` now sets `voice.provider: "voxcpm"`. Edge TTS and Google TTS remain as drop-in alternatives (flip `provider` to `edge-tts` or `google-tts`). Requires `voxcpm-service/` FastAPI daemon running at `127.0.0.1:8765`.
- **pipeline**: `resolveVersionedDir` now respects `outputBase`, so `~/Documents/gen_video/` + `<title>_v<major>.<minor>_(<pages>p)` compose correctly. `ingestSlides` / `ingestPpt` take both `outputBase` and `majorBump`.
- **types**: `SceneAssets` carries both `image_width`/`image_height` (region zoom) and `image_size` (OCR highlight) in parallel so either code path works; unification deferred.

## v2.8.3 — 2026-04-19

- **feat(pipeline): configurable output_base** — rendered videos + intermediate files now default to `~/Documents/gen_video/`, outside the git repo. Override via `--output-base`, `AUTO_SPEECH_OUTPUT_BASE`, or `config.yaml: output_base`. Migration helper `scripts/migrate-output.sh` moves existing outputs from `auto_speech/output/` and worktree copies. Motivated by Vin nearly losing a 14-minute rendered video that lived inside a worktree that could be deleted.

## v2.8.2 — 2026-04-19

- **feat(config): focus_regions.mode** — new three-way switch `manual | ai_draft | ai_auto` controlling how AI-detected focus regions reach the final render. Default changed to `ai_draft`: AI writes suggested regions to `scene_NN.draft.json` for human review instead of silently affecting renders. Motivated by a Codex adversarial review pointing out that silent AI mistakes are a visible editorial error worse than static slides. Manual override via `scene_NN.json` always wins.

## v2.8.1 — 2026-04-19

- **fix(designer)**: parseGeminiFocusResponse now accepts bbox in array form `[x1, y1, x2, y2]` (xyxy corners) in addition to object form `{x, y, w, h}`. Gemini Flash often returns the array form despite prompt asking for object — parser converts xyxy → xywh transparently. Also tightened the prompt with an explicit example to bias future model versions toward object form.




## v2.8 — 2026-04-19

- **feat: slide region zoom** — slide-layout scenes now zoom into specific regions during narration (instead of static full-frame). AI auto-detection via Gemini 2.5 Flash Vision (configurable), with manual override JSON support per scene. Aspect-aware transform math (handles letterbox), edge-clamped padding, fail-closed override semantics. Falls back to uniform Ken Burns when no regions detected.

## [2.9.0] - 2026-04-19

### Added
- **VoxCPM voice cloning as a third TTS provider** (merged from `vin/cool-austin-9d4972`):
  - `brand.voice.provider: "voxcpm"` now joins `edge-tts` and `google-tts`
  - Local FastAPI daemon (`voxcpm-service/serve.py`) holds the VoxCPM2 model loaded on M-series Mac MPS, exposed on `127.0.0.1:8765`
  - Reference audio bundled (`voxcpm-service/reference.wav`); swap your own via `brand.voice.voxcpm.reference_audio_path`
  - New `brand.voice.voxcpm` sub-schema: `service_url`, `reference_audio_path`, `cfg_value`, `inference_timesteps`, `denoise`
  - Pause-marker aware: `[pause]` / `[pause:long]` / `[pause:soft]` all honored via `synthesizeWithVoxCPMMarkers`
  - Two-pass `loudnorm` (measure → apply with `linear=true`) normalizes every scene to -16 LUFS (YouTube standard) regardless of silence content
  - `undici.fetch` + `Agent({ headersTimeout: 30min })` replaces `global.fetch` so long synthesis requests (`inference_timesteps=30`) don't trip the default 300s timeout
  - Helper scripts under `scripts/`: `voxcpm-e2e.ts`, `post-process-voice.ts`, `split-long-narrations.ts`
- **`video_narrator/` POC** folded into the repo (was orphan in `vin/competent-bose`):
  - Standalone Python pipeline: Gemini 2.0 Flash → Claude Sonnet → Google Cloud TTS → ffmpeg → narrated tutorial video
  - Complements the slides-based main pipeline; shares the repo's `.env` keys
  - `.env.example` preserved; real `.env` and `__pycache__` / `temp` excluded

### Changed
- **`buildManifestStep` handles silent scenes**: scenes with no narration text now emit `audio_path: null` / `karaoke_path: null` in the manifest, with `duration_sec = TRANSITION_LEAD + max(duration_hint, MIN_SILENT_BODY_SEC=1.0s) + BREATHING_TAIL`. Previously threw when `getAudioDuration` hit a missing file
- **`runVoice` dispatches to three engines** via the `provider` parameter — routes: `edge-tts` → `synthesizeWithMarkers`, `google-tts` → `synthesizeWithGoogleTts`, `voxcpm` → `synthesizeWithVoxCPMMarkers`

### Fixed
- **BGM ducking boundary alignment** (`LongVideo.tsx`):
  - `introEndFrame` now adds `transitionDurationFrames` when `includeIntro` is true — scene 1's narration actually starts after the intro→scene transition, not at the scene's first frame
  - `outroStartFrame` subtracts `BREATHING_TAIL_FRAMES` (0.5s) — the last scene's narration ends before its visual breathing tail, so the music should un-duck earlier
  - Net effect: the duck window now wraps only the frames where voice is actually playing, not a ~1-second envelope of slack around it

### Dependencies
- Added `undici ^8.1.0` (controllable `headersTimeout` for long VoxCPM synthesis)

## [2.8.8] - 2026-04-17

### Added
- **BGM ducking** (auto audio ducking under narration):
  - `brand.background_music.volume_idle` — played during intro + outro (louder, since there's no narration to compete with)
  - `brand.background_music.volume_ducked` — played during content scenes (quieter, sits under the voice)
  - `brand.background_music.duck_transition_sec` — smooth ramp between idle ↔ ducked at boundaries (default 0.8s)
  - `BackgroundMusic` component builds a 6-keyframe `interpolate` envelope from intro/outro frame boundaries passed by `LongVideo`
  - Legacy `volume` field still works as a fallback (for brands that haven't been migrated to ducking yet)

### Changed
- **跨域版 brand**: applied ducking settings based on user feedback that 0.18 flat was too loud during narration
  - `volume_idle: 0.32` (bold during intro/outro)
  - `volume_ducked: 0.08` (disappears under voice during scenes)
  - `duck_transition_sec: 1.0` (smooth 1-second ramp)

## [2.8.7] - 2026-04-17

### Added
- **Google Cloud Text-to-Speech provider** (`src/voice/google-tts.ts`):
  - New TTS backend using `@google-cloud/text-to-speech` SDK
  - Supports `cmn-TW-Wavenet-A` (female), `-B` (male), `-C` (male) for Taiwan Mandarin
  - Credentials via existing `GOOGLE_APPLICATION_CREDENTIALS` (already set up)
  - **SSML support**: `[pause]` / `[pause:long]` markers become proper `<break>` tags (cleaner than Edge TTS's "split+silence+concat" approach)
  - Free tier: 1M chars/month for WaveNet (≫ our usage)
  - Emotional markers (`[warm]` etc.) stripped — Google SSML has no direct equivalent
  - Acronym letter-spacing preprocessing skipped for Google (WaveNet reads SEO/KOL natively)
- **Brand voice provider dispatch**:
  - `brand.voice.provider` = `"edge-tts"` (default) or `"google-tts"`
  - `runVoice()` routes to the matching adapter based on this field
  - `rateStringToSpeakingRate("+25%")` → 1.25 (Edge format → Google numeric; clamped to [0.25, 4.0])
- **Tests**: `src/__tests__/voice/google-tts.test.ts` — 15 tests covering SSML escaping, marker conversion, rate parsing, edge cases

### Changed
- **跨域版 brand profile**: switched to `provider: "google-tts"` + `cmn-TW-Wavenet-A` female voice
  - Slightly lower rates (`+10%` / `+18%` / `+8%` / `+15%`) — Google WaveNet is already expressive, doesn't need as much push
  - Narration total duration ~14:28 vs Edge TTS ~12:32 (15% slower, more natural pacing)

### Dependencies
- Added `@google-cloud/text-to-speech` (88 transitive deps)

## [2.8.6] - 2026-04-17

### Fixed
- **Chapter timestamps** in YouTube description (`src/publisher/youtube.ts`):
  - `formatTimestamp()` was emitting decimal seconds (e.g. `0:29.172`, `1:5.95...`) because `totalSec % 60` returns a float
  - Fix: floor the total seconds before dividing. YouTube requires integer seconds or chapters are silently dropped
  - Test passes unchanged

## [2.8.5] - 2026-04-17

### Fixed
- **Slide-full layout jitter** (`src/editor/components/SlideFullLayout.tsx`) — diagram on scenes 6-10 was visibly shaking throughout, particularly at 3:32-3:37 region. Three stacked bugs:
  1. `frame % (fps * 2)` rolling-window pan created a **2-second reset cycle** (image snapped back to center every 2 seconds)
  2. `zoomScale = activeRegion ? 1.04 : 1.0` caused a **discrete scale jump** whenever the active region toggled between set/unset
  3. `transition: "transform 0.5s ease"` CSS rule was **dead code** (Remotion's frame-by-frame render bypasses CSS transitions) — it was supposed to smooth the above but did nothing
- Fix: removed per-region pan/zoom entirely; replaced with a scene-level Ken Burns (1.0 → 1.03 linear over scene duration) matching the behaviour of the original `SlideLayout`. Per-sentence guidance is still conveyed via the region-highlight glow + top-right label chip.

### Removed
- Dead CSS `transition: "width 50ms ease-out"` in `src/editor/components/AudioReactiveBar.tsx` (component already disabled in LongVideo, this was leftover)

### Known Limitations
- Cinematic pan/zoom that follows the narrator's currently-discussed region is **deferred**. Doing it correctly needs spring-based one-shot transitions on region change (≈40 lines of state-tracking). Future v2.9 feature.

## [2.8.4] - 2026-04-17

### Added
- **Slide-full layout mode** — new scene rendering mode for real-diagram slides where the content-card overlay was blocking information.
  - Shows slide image big (fit: contain, ~80% of viewport) with karaoke subtitle at the bottom
  - No ContentCard overlay blocking the diagram
  - Activated via `scene.layout: "slide-full"` in script.json (auto-set by `detect-regions`)
  - New component: `src/editor/components/SlideFullLayout.tsx`
- **Per-sentence diagram region highlighting** (the killer feature):
  - Narration sentence mentioning "成效追蹤" → the 成效追蹤 module on the slide glows with a gold border + pulse
  - Gentle pan toward the active region's center for emphasis
  - Active region label shown as chip in top-right corner
  - New component: `src/editor/components/RegionHighlight.tsx`
- **OCR-based region detection** (`src/ocr/tesseract.ts`):
  - Uses `tesseract` with `chi_tra+eng` lang packs, `--psm 11` (sparse text), TSV output
  - Groups adjacent words by `block-par-line` into logical regions
  - Requires `sips` (macOS built-in) to get image dimensions
  - Saves to `scenes/scene-<N>.regions.json`
  - New helper in pipeline.ts: `parsePageRange()` also used by this step
- **Region-to-segment matcher** (`src/ocr/match.ts`):
  - Scores each karaoke segment against each region via text overlap + keyword match + 2-gram fuzzy match
  - Weights by OCR confidence
  - Min-score threshold (default 3) filters low-quality matches
  - Writes `active_region_id` per segment back to subs/zh-TW/scene-<N>.json
- **`detect-regions` CLI command**:
  ```bash
  auto-speech --brand 跨域版 detect-regions <dir> --scenes 6-10
  ```
  - Runs OCR → saves regions.json → matches to karaoke → tags scenes with `layout: "slide-full"`
  - Options: `--force` (re-run OCR), `--min-score <n>` (tune match sensitivity)
- **Types**:
  - `DiagramRegion { id, label, bbox, confidence? }` — normalized bbox [x,y,w,h] in 0-1
  - `SceneRegions { scene_number, image, image_size, regions }`
  - `KaraokeSegment.active_region_id?` — links segment to region
  - `SceneAssets.regions?`, `SceneAssets.image_size?`, `SceneAssets.layout?`
  - `Scene.layout?: "slide-full"` — passes through from script.json

### Changed
- `buildManifestStep()` now loads scene-<N>.regions.json + passes regions/image_size/layout into SceneAssets
- `LongVideo` composition passes `karaokeSegments` to SlideScene (needed by SlideFullLayout for per-sentence region highlight)
- `SlideScene` dispatches to new `slide-full` layout when `scene.layout === "slide-full"` and has an image; audio + karaoke rendering handled by SlideFullLayout itself in this mode

### Dependencies
- `tesseract` (brew install tesseract tesseract-lang) — for OCR

### Applied to the sample video
- Scenes 6-10 of `2026AI數據自動化行銷規劃_v1.0_(5p)` now use slide-full layout
- Scene 7 achieved 53% sentence-to-region matching (8/15); others 25-50%
- Unmatched sentences simply don't trigger a highlight (no regression)

## [2.8.3] - 2026-04-17

### Added
- **`append-slides` command** — extend an existing output folder with new scenes from a Google Slides page range, **preserving all existing scenes** (narration/audio/subs/images untouched):
  ```bash
  auto-speech --brand 跨域版 append-slides <existing-dir> <slides-url> --pages 34-35
  ```
  - Claude receives the existing script as context and writes new narration that bridges from the last existing scene
  - If a source page has dense content, Claude can split it into multiple scenes (e.g. 2 source pages → 5 scenes for deeper explanation)
  - Source images auto-duplicated to all split scenes based on `notes` field parsing
  - `APPEND_SCENES_PROMPT` enforces: no modification to existing scenes, no fabricated numbers, KOL terminology correct, Taiwan Mandarin style
- **Arbitrary page range support**: new `parsePageRange()` helper accepts formats like `"34-35"`, `"34,35"`, `"1-5,34-35"`, `"3,7,15-17"`
- **Skip-existing mode** (default) on `voice` / `content` / `highlights`:
  - Voice: skips scenes where mp3 + karaoke.json already exist (reads existing duration from karaoke)
  - Content: skips scenes already present in content.json
  - Highlights: skips subtitle segments already tagged with `highlights`
  - Add `--force` flag to override and re-do everything
  - Massive token/time savings when only a few new scenes need processing
- **Per-run logging** (`src/logger.ts`):
  - Every pipeline command (narrate/voice/content/highlights/append-slides/render) writes to `<outputDir>/logs/<timestamp>_<stage>.log`
  - Tracks: stage, start/end time, duration, Claude CLI call count, approximate input/output tokens (chars/3), items processed
  - Appends a compact JSON entry to `<outputDir>/.stats.json` (array of all runs for that project)
  - `callClaudeJson()` auto-tracks calls via `getLogger()` — no changes needed in individual steps
- **Summary report** (`src/summary.ts`, new CLI command):
  ```bash
  auto-speech summary <outputDir>
  ```
  Produces an ASCII chart showing:
  - Video length, scene count, source pages, narration char count, final.mp4 size, history version count
  - Per-stage aggregated table: runs, duration, Claude calls, approx tokens in/out, items processed
  - Last 5 runs (timestamp, stage, duration, status)
  - Auto-printed after every full `render` (not preview)

### Changed
- `.gitignore`: added `logs/`, `*.log`, `.DS_Store` patterns + reorganized with comments for clarity
- `addHighlights()`: skips hidden files like `.DS_Store` in subs dir (was raising ENOTDIR error)

### Files
- New: `src/logger.ts`, `src/summary.ts`
- Modified: `src/pipeline.ts` (parsePageRange, appendSlides, APPEND_SCENES_PROMPT, skip-existing in extractContent + addHighlights), `src/voice/index.ts` (skip-existing in runVoice), `src/director/claude-cli.ts` (auto-logger hook), `src/cli.ts` (new commands + withRunLogger wrapping)

## [2.8.2] - 2026-04-17

### Changed
- **New output folder naming scheme**: `<title>_v<major>.<minor>_(<pages>p)/`
  - Examples: `2026AI數據自動化行銷規劃_v1.0_(5p)/`, `2026AI數據自動化行銷規劃_v1.1_(5p)/`
  - Title slug no longer inserts underscores between segments (stripped instead of replaced)
  - `safeSlug()` changed: `/[^a-zA-Z0-9\u4e00-\u9fff]/g → ""` (was `→ "_"`)
- **Auto-incrementing version numbers**: `resolveVersionedDir()` scans existing folders for same title+pages combo and bumps minor (1.0 → 1.1 → 1.2). Same title with different page count starts a separate version series.
- **CLI flag `--major-bump`**: on `ppt` / `slides` commands, increments major version and resets minor (1.5 → 2.0). Use when there's a structural/content change you want to mark.
- Existing folders using old naming (e.g. `ppt_2026_AI_數據_..._5p/`) continue to work; only new runs use the new scheme.

## [2.8.1] - 2026-04-17

### Added
- **Brand profiles** — the `brands/<name>/` folder is now a full production profile, not just visual styling:
  - Extended schema with `voice: { name, rates: { title, content, summary, cta } }` — voice name + per-scene-type TTS rates now live in brand.yaml instead of hardcoded in `src/voice/index.ts`
  - `narrator: { humor, liveliness, formality }` dials already lived here (v2.8); now combined with voice to form a complete profile
- **Brand selector**:
  - Global CLI flag `--brand <name>` (e.g. `auto-speech --brand 跨域版 narrate <dir>`)
  - Env var `AUTO_SPEECH_BRAND=<name>` for persistent selection
  - `resolveBrandName()` + `resolveBrandDir()` helpers in `src/brand/loader.ts`
  - All `loadBrand()` calls now use the resolved brand (previously hardcoded `"brands/default"`)
- **New profile: `brands/跨域版/`** — captures the 5p v2.8 production settings that produced the well-received video:
  - Narrator: humor=4, liveliness=6, formality=6 (「正式講者+有感情+一點幽默」)
  - Voice: zh-TW-YunJheNeural, rates title +15% / content +25% / summary +12% / cta +20%
  - Visual: burnt sienna + cream parchment palette, Noto Serif TC + LXGW WenKai TC

## [2.8.0] - 2026-04-16

### Added
- **Narrator personality dials** (brand.yaml + CLI flags) — 3-axis control over narrator voice style:
  - `humor` (0-10): 0=嚴肅紀錄片 / 5=一點幽默 / 10=脫口秀
  - `liveliness` (0-10): 0=冥想沉思 / 5=平衡起伏 / 10=熱血雀躍
  - `formality` (0-10): 0=朋友閒聊 / 5=正式講者 / 10=學術嚴謹
- `brand.yaml` accepts `narrator: { humor, liveliness, formality }` section (defaults 4 / 6 / 6)
- CLI flags on `narrate` command: `--humor <n>`, `--liveliness <n>`, `--formality <n>` override brand defaults per run
- `buildNarratorPrompt(dials)` function templates the prompt based on dial values (previously static string)
- **Narration preprocessing** (`src/voice/index.ts`):
  - `normalizeNarration()` replaces business shorthand with spoken form: `H1` → 上半年, `H2` → 下半年 (applied to BOTH TTS audio AND displayed subtitles)
  - `preprocessForTTS()` spaces English acronyms for letter-by-letter TTS reading: `SEO` → `S E O`, `KOL` → `K O L` (applies to TTS only — subtitles keep original "SEO")
  - Acronyms covered: SEO, KOL, KPI, ROI, CTA, UGC, API, SaaS, CRM, B2B, B2C, SDR, PM, UI, UX, AI

### Changed
- **Per-scene voice rate reduced 10%**: title +15% (was +25%), content +25% (was +35%), summary +12% (was +22%), cta +20% (was +30%) — addresses user feedback that narration was too fast
- **NARRATOR_PROMPT rewritten** in three ways:
  1. Hard anti-hallucination rules: 🚫 DO NOT invent numbers, percentages, KPIs, dates, brand names — zero exceptions
  2. KOL terminology clarification: "AI KOL" = 自動化經營多個 KOL 帳號, NOT "KOL 協作" or "與網紅合作"
  3. Taiwan Mandarin-native style rules (ban 中國大陸 buzzwords: 賦能/深化/共創/精進/淬煉/開墾/etc.)
- **SCRIPT_REWRITE_PROMPT** (used by `iterate`) updated with same anti-hallucination + KOL clarification + no-cost-mention rules — prevents iterate loop from re-inserting fabricated numbers

### Fixed
- **Script hallucination bug**: previous iterate runs invented SEO +40%, 3x 產出, -70% 產製時間, 三天→半小時 — none of these existed in source PDF. All fabricated numbers removed from `output/.../script.json`; rewritten using only real PDF facts:
  - AI SEO 時程: 1月導入 gr AI SEO / 2月新文章測試 / 3月「好好玩」正式機
  - AI KOL 6個月目標: 1人管3-5帳號 / 每日1篇(3-5篇/日) / 每日管理<1小時
  - AI SEO KPI: 人力替代率、曝光、點擊、CTR、排名、關鍵字數
- **KOL terminology** fixed across prompts + sample script — was mis-translated as "與網紅 / 意見領袖合作" (human influencer partnerships); corrected to "AI 自動化經營多個 KOL 帳號"

### Verified
- Full pipeline re-rendered sample PPT with all fixes: voice rate reduced, H1/H2 read as 上半年/下半年, acronyms read letter-by-letter, narration uses only source-deck facts, KOL correctly framed as automated multi-account operation
- Humor line landed: 「聽起來像惡夢？如果技術沒搭起來，確實是」
- Video output: 60.5 MB, 184.8s, zero fabricated numbers visible in subtitles

- **Render version archival** — every `render` (non-preview) auto-copies `final.mp4` + `script.json` snapshot to `history/{timestamp}.mp4` + `history/{timestamp}.script.json`. Previous renders are never lost.
- **Dynamic scene planning** — script-writer no longer creates 1 scene per slide. Claude reads ALL source pages first, then decides:
  - Scene count (can be more or fewer than source page count)
  - Scene ordering (reorder for narrative flow, not slide order)
  - Splitting (dense slide → 2-3 scenes) / Merging (thin slides → 1 scene)
  - Adding scenes (hook, bridge, summary) not in source
  - Each scene's `notes` field records which source page(s) it draws from

### Known Issues / Backlog
- Facts pack injection (user-provided KPIs / brand cases / CTA URL merged into script rewrite) — still pending, blocked on CLI design decision
- Dials affect NARRATOR_PROMPT only so far; SCRIPT_REWRITE_PROMPT (used by iterate) still uses fixed tone rules — next iteration to consume the same dials
- Real instrumental BGM (disabled, awaiting curated track)

## [2.7.0] - 2026-04-16

### Added
- **`iterate` subcommand** — closes the QA feedback loop: runs `review` → identifies weak stages (score < target) → auto-regenerates script/narration/content/subtitles with critique as guidance → re-reviews, loops until target score met or max rounds reached
- **Script rewrite with critique** — uses Claude CLI to rewrite a full script incorporating test audience + grader feedback as input
- Flags: `--target <score>` (default 7), `--max-rounds <N>` (default 3), `--skip-render` (skip render between rounds for faster iteration)

### Verified
- Iterate loop works: sample PPT scored 6.1/10 initially, improved to 6.4/10 after 1 round + highlights rerun
- Content cards jumped from 5.6 → 6.6 (+1.0) after first regeneration
- Loop itself is sound; remaining ceiling is due to missing concrete data in source material (test audience wants real brand cases, KPI numbers, CTA)

### Known Issues / Backlog
- Iterate stuck at ~6.4 because Claude doesn't have real brand-case data to insert — future work: allow user to inject "facts pack" (KPIs, brand cases, CTA URL) that gets merged during script rewrite
- Test audience `would_share` dropped 1/3 → 0/3 after iterate — iterate may need persona-specific improvements, not aggregate

## [2.6.0] - 2026-04-15

### Added
- **Narrator rewrite step** (`narrate`) — Claude CLI rewrites each scene into documentary narrator prose with inline voice-direction markers
- **Voice direction markers**: `[pause]`, `[pause:long]` consumed by TTS to insert silence; `[slow]`, `[fast]`, `[soft]`, `[warm]`, `[bright]`, `[awe]`, `[emphasis]` kept in script for documentation / future voice providers
- **Per-scene voice rate** based on scene_type (title +25% / content +35% / summary +22% / cta +30%)
- **Flow arrow shimmer** — traveling light effect along flow-diagram arrows (after arrow is drawn)
- **ListCards** component — 2-4 bullets rendered as a horizontal card grid with big numbers, key phrases, and sub-points (replaces plain bullet list for list-type scenes)
- **Audio start delay at transitions** — scene audio delayed by transitionDuration frames so the voice doesn't pop in during visual transition
- **Scene breathing tail** — 0.5s after narration ends before transition, preventing audio cutoff
- **QA scoring module** (`auto-speech review`) — grades script / narration / content / subtitles (1-10 scale) + 3-persona test audience feedback → `quality-report.json`
- **Robust JSON extraction** in claude-cli wrapper — handles prose wrapping and finds first balanced JSON block

### Changed
- **Scene visual duration** in manifest = TRANSITION_LEAD (1.0s) + audio + BREATHING_TAIL (0.5s)
- **Dark-bg accent** switched from `brand.colors.accent` (dark brown) to `#E9B96E` (bright gold) in all visual components on dark overlays
- **Audio fade-in** on each scene (0.25s) — smooths into the scene after transition completes
- **Pause marker durations** shortened: 0.3s → 0.2s, 0.7s → 0.4s
- **FilmGrain seed update frequency** reduced to every 6 frames (cuts repaints)
- **Ken Burns zoom** softer: 1.12 → 1.08
- **Removed continuous per-frame animations** (float/pulse/breath) across Timeline, Flow, Stats to eliminate playback jank
- **AudioReactiveBar removed** (per-frame FFT was expensive)
- **Background music** disabled in default brand.yaml (sine-wave synthesis sounded like buzzing; awaiting real instrumental track)
- **FlowDiagram node description** color switched from dark accent to `#FAF7F2` with strong shadow for contrast
- Version bump 2.5.0 → 2.6.0

### Known Issues / Backlog
- Real instrumental BGM (placeholder removed, awaiting curated track)
- Overall design style direction (user wants brighter, less gloomy — pending choice among Wes-Anderson-warm / 3B1B-dark-vibrant / TED-hybrid / Kurzgesagt-flat-vibrant)
- Lottie animations for decorative accents
- Recharts for proper data charts replacing hand-rolled Flow/Timeline

## [2.5.0] - 2026-04-15

### Added
- **Infographic visual types**: `timeline`, `comparison`, `stats`, `flow`, `list` — Claude CLI auto-detects per scene, 4 React components render corresponding animated diagrams
- **Scene illustrations** (`illustrations` subcommand): replaces text-heavy slide images with cinematic situational AI illustrations via Pollinations (Claude crafts "scenario" prompts from narration)
- **Background music**: `brand.yaml background_music` field with path/volume/fade. Rendered as Remotion `<Audio loop>` with fade-in/out envelope
- **BackgroundMusic component** + placeholder 3-min ambient pad (4-tone chord + tremolo + echo)
- **Strong text contrast**: overlay text on illustrations uses `#FAF7F2` + 2px black stroke + multi-layer shadows

### Changed
- Font sizes enlarged throughout visual components (titles 78→96, bullets 44→56, timeline labels 30→48 etc)
- Removed continuous animations (float/pulse/breath) — entrance-only animations to avoid playback jank
- Ken Burns zoom reduced 1.12 → 1.08 (gentler)
- FilmGrain seed updates every 6 frames (fewer repaints)
- AudioReactiveBar removed from LongVideo (per-frame FFT was expensive)
- Version bump 2.4.0 → 2.5.0

### Known Issues / Backlog
- Integrate Lottie animations for decorative accents (v2.6)
- Integrate Recharts for real data charts replacing hand-rolled Flow/Timeline (v2.6)
- Replace placeholder sine-wave music with proper instrumental track

## [2.4.0] - 2026-04-15

### Added
- **Film grain overlay** (`FilmGrain`) — global SVG turbulence noise at 5% opacity, mix-blend overlay. Adds documentary/archival texture vs flat digital look.
- **Audio-reactive accent bar** (`AudioReactiveBar`) — thin gold gradient bar at top of each scene, width pulses with narration amplitude using `@remotion/media-utils` `useAudioData()` + `visualizeAudio()`.
- **Calligraphy stroke component** (`CalligraphyStroke`) — SVG path with `stroke-dashoffset` animation, organic wobble via seed. Replaces ruler-straight gold lines.
- **InkDrop transition** (`inkDrop`) — custom `TransitionPresentation` using radial mask + organic edge wobble. Auto-applied when transitioning into title/CTA scenes (chapter markers).
- New packages: `@remotion/paths`, `@remotion/noise`, `@remotion/lottie`, `@remotion/media-utils`, `@remotion/layout-utils`, `@remotion/motion-blur`

### Changed
- **Removed all emoji from content** (per user feedback) — content cards now use calligraphy strokes + diamond bullets instead of emoji prefixes
- **Content extraction prompt** — explicitly forbids emoji output from Claude
- **SceneContent.emoji** field removed from types
- **ContentCard easing** — replaced linear with cubic ease-in-out for smoother title reveal
- **Scene transitions** — fade by default, ink-drop only on entering title/CTA scenes (not every transition)
- Version bump 2.3.0 → 2.4.0

## [2.3.0] - 2026-04-14

### Added
- **Subtitle merger** (`merge-subs <dir>`) — merges per-scene karaoke JSON into a single `merged.srt` with absolute timestamps, offset by intro duration
- **Auto-upload captions** — `publish-youtube` now auto-finds `subs/<lang>/merged.srt` and uploads it as a YouTube caption track
- **`youtube.force-ssl` OAuth scope** — required for captions.insert API (re-login needed after upgrade)
- **Visual polish for slide videos**:
  - Blurred slide backdrop replaces black letterbox bars (huge quality boost)
  - Ken Burns slow zoom (1.0 → 1.06) on slides + backdrop
  - Drop shadow + rounded corners on slide image
  - Scene fade-in / fade-out (0.4s / 0.3s)
  - Lower-third decorative bar at bottom: gold accent line + scene counter + title chip
  - Hero layout for title/CTA scenes: slide as dimmed fullscreen background + radial vignette + large content card overlay
- **`all` subcommand** now includes merge-subs step (Step 6 of 7)

### Changed
- SlideScene redesigned to dispatch layouts per scene_type × image_source: `hero` / `slide` / `ai-overlay` / `card`
- Content bullets on slide layout moved to lower-third (no longer cover slide body)

### Known Issues / Backlog
- Remove emoji from content cards (user feedback: 「不要用 emoji 太 low」)

## [2.2.0] - 2026-04-14

### Added
- **PowerPoint (.pptx) ingest** — `auto-speech ppt <file>` extracts slides + speaker notes. Uses LibreOffice for pptx→pdf conversion, poppler `pdftoppm` for pdf→png, and JSZip for in-zip XML notes parsing.
- **YouTube OAuth 2.0 login** — `auto-speech youtube-login` opens browser, runs local loopback server, caches refresh token at `~/.config/auto-speech/youtube-token.json`. Auto-refreshes access token.
- **`youtube-logout`** subcommand — removes cached OAuth token
- **`publish-youtube <dir>`** subcommand — uploads `final.mp4` with chapters built from scene content titles (privacy/category configurable via flags)

### Changed
- YouTube uploader switched from service-account auth to OAuth user auth (service accounts cannot upload to YouTube)
- Version bump 2.1.0 → 2.2.0

## [2.1.0] - 2026-04-14

### Added
- **Claude CLI integration** — pipeline now uses the local `claude` CLI by default (Claude Code subscription), no API charges. Set `CLAUDE_USE_API=1` to force API mode.
- **Pollinations.ai image provider** — free AI image generation, no API key required
- **Content card system** — Claude CLI auto-generates title + bullets from narration, rendered as elegant overlay cards
- **Keyword highlight pass** — `auto-speech highlights` uses Claude CLI to mark important terms in subtitles for visual emphasis (bright yellow + strong shadow)
- **Image source auto-detection** — `slide` mode (real Google Slides) shows just the slide + minimal badge; `generated` mode (AI images) overlays full content card; auto-marker file `.image-source`
- **Watermark component** — brand watermark overlay with configurable position/opacity
- **Preview render mode** — `--preview` produces a 10-second low-quality preview for fast iteration
- **Default config.yaml** — committed alongside config.example.yaml
- **Unified CLI** — `auto-speech <subcommand>` replaces ad-hoc run-*.ts scripts. Subcommands: slides, voice, content, highlights, pollinations, manifest, render, all
- **Friendly error messages** — stack traces hidden behind DEBUG=1

### Changed
- **Subtitles** — sentence-level (no more karaoke word-by-word, which was misaligned for Chinese sentence-only TTS timing). Strong dark halo + 3px stroke for legibility on any background.
- **Highlighted text** — bright yellow #FFD700, 1.18× size, weight 900, multi-layer black shadow
- **Intro redesign** — literary book-cover style: cream paper background, Noto Serif TC, ◆—◆ gold ornaments, character-by-character reveal
- **Outro redesign** — matching cream + serif style with 感謝觀看 + closing line + brand footer
- **Default brand** — renamed to "跨域精進研究社" with cream/burnt-sienna/saddle-brown palette
- **Typography** — Noto Serif TC for titles, LXGW WenKai TC for body/subtitles
- **Edge TTS VTT parser** — accepts both `.` and `,` as ms separator (fixes empty timing on Chinese)
- **Pipeline architecture** — refactored into reusable `src/pipeline.ts` module functions

### Removed
- Ad-hoc scripts: `run-voice.ts`, `run-designer.ts`, `run-designer-pollinations.ts`, `run-slides-pipeline.ts`, `run-manifest.ts`, `run-render.ts`, `extract-content.ts`, `add-highlights.ts`, `gen-test-karaoke.ts`, `test-render.ts`, `test-slides-access.ts`, `build-manifest-and-subs.ts` (functionality moved into `pipeline.ts` + `cli.ts`)

## [2.0.0] - 2026-04-14

### Added
- Full rewrite from Python to Node.js/TypeScript
- Remotion video rendering engine
- AI Director: script + storyboard from reference materials (Claude API)
- AI Designer: Gemini Imagen 3 image generation
- Brand system with YAML config
- Karaoke-style subtitles with word-level highlighting
- Intro/outro templates (zoom-logo, slide-in, minimal)
- Long-form + short-form video output
- Multi-platform publishing (YouTube, Shorts, Threads, LINE VOOM)
- Ken Burns effect for static slides
- Transition effects (crossfade, zoom, slide)
- Override system for custom assets
- Fast/quality encoding modes
- Multi-language support
- CLI with step-by-step pipeline control

# auto-speech

AI Video Production Pipeline — turn topics, articles, or Google Slides into branded narrated videos.

## Quick Start

```bash
npm install

# Set up API access (see Setup section below)
cp .env.example .env

# Full pipeline from a Google Slides URL
npx auto-speech all "https://docs.google.com/presentation/d/..." --pages 5

# Or step by step
npx auto-speech slides "..." --pages 5      # Extract slides + generate script
npx auto-speech voice <output-dir>           # TTS narration
npx auto-speech content <output-dir>         # Title + bullet cards
npx auto-speech highlights <output-dir>      # Subtitle keyword highlights
npx auto-speech manifest <output-dir>        # Build render manifest
npx auto-speech render <output-dir>          # Render final video
```

## Setup

`.env` file (none committed):

```bash
# Required
GEMINI_API_KEY=...                              # for image generation (optional if using slides only)
GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa.json # for Google Slides API

# Optional - falls back to Claude CLI subscription if unset
ANTHROPIC_API_KEY=...
```

If `claude` CLI (Claude Code) is installed and logged in, the pipeline uses it for free instead of API. Set `CLAUDE_USE_API=1` to force API mode.

## Output Folder Naming

Every `slides` / `ppt` run creates an auto-versioned folder:

```
output/<title>_v<major>.<minor>_(<pages>p)/
```

Examples:
- `output/2026AI數據自動化行銷規劃_v1.0_(5p)/`   ← first run, 5 pages
- `output/2026AI數據自動化行銷規劃_v1.1_(5p)/`   ← re-run same source, 5 pages (auto-bumped minor)
- `output/2026AI數據自動化行銷規劃_v2.0_(5p)/`   ← re-run with `--major-bump` flag
- `output/2026AI數據自動化行銷規劃_v1.0_(15p)/`  ← same title, different page count = new series

Use `--major-bump` when making a structural change you want to mark:

```bash
npx tsx src/cli.ts ppt file.pptx --pages 5 --major-bump
```

## Brand Profiles

Pick a production profile (visual style + narrator personality + voice settings) via:

```bash
# Per-command flag
npx tsx src/cli.ts --brand 跨域版 narrate output/...
npx tsx src/cli.ts --brand 跨域版 voice output/...

# Or env var (persists across commands in a shell)
export AUTO_SPEECH_BRAND=跨域版
npx tsx src/cli.ts narrate output/...
```

Available profiles: `default`, `跨域版`. Each is a folder under `brands/` containing `brand.yaml` + optional `music/` + `sfx/`. Create a new profile by copying an existing folder and editing `brand.yaml`.

## Subcommands

| Command | What it does |
|---------|-------------|
| `slides <url> --pages N` | Extract Google Slides + generate Traditional Chinese script |
| `ppt <file.pptx> --pages N` | Extract a local PowerPoint file (requires LibreOffice + poppler) |
| `narrate <dir>` | Rewrite script narration with personality dials (`--humor 0-10 --liveliness 0-10 --formality 0-10`), inserts voice direction markers |
| `voice <dir>` | TTS synthesis — provider from `brand.voice.provider`: `voxcpm` (**default** — Vin's own voice, requires `voxcpm-service/` daemon at `127.0.0.1:8765`), `edge-tts` (free fallback, YunJhe male voice), or `google-tts` (WaveNet, 1M chars/mo free). Auto-normalizes H1/H2→上半年/下半年; Edge-only: letter-spaces English acronyms for natural Chinese pronunciation |
| `content <dir>` | Generate title + bullet cards via Claude CLI |
| `highlights <dir>` | Auto-mark keywords for subtitle emphasis |
| `pollinations <dir>` | Generate AI background images via Pollinations.ai (free) |
| `illustrations <dir>` | Generate cinematic scene illustrations (replaces slide text images) |
| `slides-md <dir>` | Build scenes/manifest from a `plan.md` outline (skips Google Slides extract). Used by adog Stage 4 `produce`. |
| `manifest <dir>` | Build manifest.json from existing assets |
| `merge-subs <dir>` | Merge per-scene karaoke JSON into single `merged.srt` (absolute timestamps) |
| `render <dir> [--preview]` | Render final video via Remotion |
| `review <dir>` | QA: Claude-CLI graders + 3-persona test audience → quality-report.json (1-10 per stage) |
| `iterate <dir> [--target N] [--max-rounds N]` | Loop: review → auto-regenerate weak stages with critique → re-review until target score |
| `append-slides <dir> <url> --pages <range>` | Extend an existing folder with new scenes from a Google Slides page range (preserves existing scenes, skip-existing on downstream steps) |
| `summary <dir>` | Print run summary: video metrics + per-stage token/time stats (auto-printed after `render`) |
| `detect-regions <dir> --scenes <range>` | OCR diagram labels (tesseract chi_tra+eng) + match karaoke segments to regions. Tags scenes with `layout: "slide-full"` so Remotion shows slide big with per-sentence region-glow highlights instead of content-card overlay. Requires `brew install tesseract tesseract-lang`. |
| `all <url>` | Run full pipeline end-to-end (slides input only) |
| `youtube-login` | Authenticate with YouTube via OAuth (one-time) |
| `youtube-logout` | Remove cached YouTube token |
| `publish-youtube <dir>` | Upload `final.mp4` to YouTube (requires login) |

`render --preview` produces a 10-second low-quality preview for fast iteration.

### PPT requirements

The `ppt` subcommand requires:
- **LibreOffice** (`brew install --cask libreoffice` on macOS) — converts pptx → pdf
- **poppler** (`brew install poppler` on macOS) — provides `pdftoppm` to split pdf → png

### YouTube upload setup

1. Visit https://console.cloud.google.com/apis/credentials
2. Create OAuth 2.0 Client ID (type: **Desktop app**)
3. Download JSON, save to `~/.config/auto-speech/youtube-client.json`
4. Enable YouTube Data API v3 in your Google Cloud project
5. Run `npx auto-speech youtube-login` (browser opens for consent)
6. Upload with `npx auto-speech publish-youtube <output-dir>` (auto-uploads `merged.srt` as caption track if present)

## Architecture

```
Director → Voice → (Designer) → Content/Highlights → Manifest → Editor → Publisher
   │         │           │             │                   │         │         │
 Claude    Edge TTS   Pollinations   Claude CLI        builder   Remotion   YouTube/etc
   CLI                  / Slides
```

Each stage produces intermediate files in `output/<title>/`. Stages are idempotent — re-running one re-uses earlier outputs.

### Image source modes

| Mode | When | Behavior |
|------|------|----------|
| `slide` | Real Google Slides input | Show slide full-screen + small scene badge + subtitles only |
| `generated` | Pollinations or other AI provider | Show image background + content card overlay |
| `none` | No image | Full-screen content card with brand colors |

Auto-detected from `.image-source` marker file written by ingest scripts.

## Brand System

Each brand is a directory under `brands/` with `brand.yaml`. Defines colors, typography, hook/intro/outro style, watermark, etc.

Edit `brands/default/brand.yaml` to customize the look. Hook (cold open) is opt-in via `hook.enabled: true` — the director will auto-generate a 5–15s「賣關子」narration before the intro to win YouTube's first-10s retention.

## Cost

| Setup | 3-min video cost |
|-------|------------------|
| Claude CLI (subscription) + Edge TTS + Slides input | **$0** |
| Claude CLI + Edge TTS + Pollinations | **$0** |
| Anthropic API + Edge TTS + Pollinations | ~$0.06 |
| Anthropic API + Edge TTS + Gemini Imagen 3 | ~$0.27 |

## Output Structure

```
output/<title>/
├── script.json              # Generated script (Director output)
├── storyboard.json          # Visual storyboard (Director output)
├── content.json             # Title + bullets per scene (Claude CLI)
├── manifest.json            # Render input
├── .image-source            # slide | generated | none
├── scenes/                  # Background images
├── audio/<lang>/            # TTS MP3 + VTT
├── timing/<lang>/           # Sentence-level timing JSON
├── subs/<lang>/             # Karaoke subtitles + highlights
└── long/youtube/<lang>/
    └── final.mp4            # Final video
```

## Output location

Rendered videos and all intermediate files (audio, scenes, subs, manifest) are written to:

```
~/Documents/gen_video/<project-title>/
```

This default keeps outputs **outside** the git repo so they survive branch switches and worktree deletions.

Override in three ways (highest priority first):

| Method | Example |
|--------|---------|
| CLI flag | `npx auto-speech slides <url> --output-base /mnt/storage/videos` |
| Environment variable | `AUTO_SPEECH_OUTPUT_BASE=/mnt/storage/videos npx auto-speech ...` |
| `config.yaml` key | `output_base: /mnt/storage/videos` |

A leading `~` is expanded to your home directory at runtime.

To migrate existing outputs from the old `auto_speech/output/` location (including worktree copies), run:

```bash
bash scripts/migrate-output.sh
```

## Features

- **Slide region zoom** — dense slides automatically zoom into the area the narrator is referencing (table cell, diagram node, list item). AI auto-detected via Gemini 2.5 Flash Vision (configurable, requires word-level timing), with manual override JSON support per scene at `output/{title}/override/focus_regions/scene_NN.json`. Aspect-aware transform handles letterboxed slides; fail-closed when overrides or image dims are invalid.

## Tests

```bash
npm test                # vitest run, all tests
npm run test:watch      # watch mode
```

## TTS Providers

This pipeline supports three voice providers (set in `brand.voice.provider`):

- `edge-tts` (default, **recommended**) — Microsoft Edge TTS, free, default voice `zh-TW-YunJheNeural`
- `google-tts` — Google Cloud WaveNet, 1M chars/month free, requires `GOOGLE_APPLICATION_CREDENTIALS`
- `voxcpm` — Local voice-cloning daemon ([VoxCPM2](https://github.com/OpenBMB/VoxCPM)); requires a separately-hosted FastAPI service on `127.0.0.1:8765`. Not included.

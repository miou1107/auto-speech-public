export interface Scene {
  scene_number: number;
  scene_type: "title" | "content" | "summary" | "cta";
  narration: string;
  visual_description: string;
  duration_hint: number;
  notes: string;
  /** Optional layout override. "slide-full" = no content-card overlay, show raw slide + region highlights. */
  layout?: "slide-full";
}

export interface HookScript {
  narration: string;
  target_duration_sec: number;
  /** 3-5 short punch phrases (3-6 chars each) to display as big center-screen
   *  headlines during hook playback. Optional — if absent, headlines fall back
   *  to karaoke segment texts (which are longer). */
  headlines?: string[];
}

export interface Script {
  title: string;
  description: string;
  tags: string[];
  language: string;
  hook?: HookScript;
  scenes: Scene[];
}

export interface StoryboardFrame {
  scene_number: number;
  image_source: "original" | "generated";
  image_prompt: string;
  style_keywords: string[];
  text_overlay: string | null;
}

export interface Storyboard {
  frames: StoryboardFrame[];
}

export interface TimingEvent {
  word: string;
  offset_sec: number;
  duration_sec: number;
}

export interface KaraokeSegment {
  text: string;
  words: TimingEvent[];
  start_sec: number;
  end_sec: number;
  /** Keyword list for visual emphasis (added by `highlights` step). */
  highlights?: string[];
  /** ID of the diagram region this sentence refers to (added by `detect-regions` step). */
  active_region_id?: string;
}

/** A labeled rectangular region detected on a slide image (via OCR or manual annotation). */
export interface DiagramRegion {
  /** Stable ID — e.g. "p5" or "成效追蹤" or hash of text */
  id: string;
  /** Display label (the detected text) */
  label: string;
  /** Normalized bbox: [x, y, w, h] all in 0-1 relative to image dimensions */
  bbox: [number, number, number, number];
  /** OCR confidence 0-100 (omit if manually annotated) */
  confidence?: number;
}

/** Per-scene region map — written to scenes/scene-<N>.regions.json */
export interface SceneRegions {
  scene_number: number;
  image: string;       // image filename this was extracted from
  image_size: { w: number; h: number };
  regions: DiagramRegion[];
}

export type VisualType =
  | "list"        // default — bullets (current behavior)
  | "timeline"    // nodes along a horizontal line with labels
  | "comparison"  // left vs right split panel
  | "stats"       // big animated numbers with labels
  | "flow";       // A → B → C → D flow nodes with connecting arrows

/** Timeline node: a point in a chronological sequence. */
export interface TimelineNode {
  label: string;   // e.g. "Phase 1" or "2024"
  description: string; // short detail (< 20 chars)
}

/** Comparison side (left or right in a comparison layout). */
export interface ComparisonSide {
  heading: string;  // e.g. "Chatbot"
  points: string[]; // 2-4 short points
}

/** A single big-stat figure with label and optional suffix. */
export interface StatItem {
  value: string;   // displayed number text, e.g. "300%" or "80"
  label: string;   // e.g. "提升效率"
  suffix?: string; // e.g. "%", "倍", "小時"
}

/** Flow node in an A → B → C diagram. */
export interface FlowNode {
  label: string;   // short name
  description?: string; // optional detail
}

/** Structured visual data embedded in SceneContent. */
export interface SceneVisual {
  type: VisualType;
  bullets?: string[]; // when type=list
  timeline?: TimelineNode[];
  comparison?: { left: ComparisonSide; right: ComparisonSide };
  stats?: StatItem[];
  flow?: FlowNode[];
}

/** Bounding box on a slide image, in normalized coords (0..1 of image w/h). */
export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Timed focus region: zoom into bbox between start_sec and end_sec. */
export interface FocusRegion {
  start_sec: number;
  end_sec: number;
  bbox: BBox;
  /** Padding ratio expanded around bbox before zoom. Default 0.08. */
  padding?: number;
  /** Transition duration in seconds, applied half before / half after boundary. Default 0.6. */
  transition_sec?: number;
  /** Optional human-readable label for debugging. */
  label?: string;
}

export interface SceneContent {
  scene_type: "title" | "content" | "summary" | "cta";
  title: string;
  bullets?: string[];
  /** Optional rich visualization. When present, rendered instead of bullets. */
  visual?: SceneVisual;
  /** Timed zoom regions for slide-layout scenes. */
  focus_regions?: FocusRegion[];
}

export interface SceneAssets {
  scene_number: number;
  image_path: string;
  /** Source of the image: "slide" (from real PPT/Slides - skip overlay), "generated" (AI - overlay content), "none" (no image - fullscreen content). */
  image_source?: "slide" | "generated" | "none";
  /** Optional explicit layout override. When "slide-full", the image shows big without content-card overlay; karaoke + region highlights only. */
  layout?: "slide-full";
  audio_path: string | null;
  timing_path: string | null;
  karaoke_path: string | null;
  duration_sec: number;
  content?: SceneContent;
  /** Slide image intrinsic width in pixels. Required when focus_regions are present, optional otherwise. */
  image_width?: number;
  /** Slide image intrinsic height in pixels. Required when focus_regions are present, optional otherwise. */
  image_height?: number;
  /** Narration text actually spoken for this scene (sourced from Script.scenes[i].narration). Required for AI focus detection. */
  narration?: string;
  /** Image generation prompt — written by the slides-md adapter, consumed by the illustrations step. Optional. */
  image_prompt?: string;
  /** Detected or manually-annotated regions on the slide for per-sentence highlight (OCR pipeline). */
  regions?: DiagramRegion[];
  /** Alias of image_width/image_height as object — populated by OCR pipeline. */
  image_size?: { w: number; h: number };
}

export interface Manifest {
  title: string;
  description: string;
  tags: string[];
  language: string;
  brand: string;
  scenes: SceneAssets[];
  output_dir: string;
  hook_audio_path?: string | null;
  hook_karaoke_path?: string | null;
  hook_duration_sec?: number | null;
  hook_headlines?: string[] | null;
}

export type InputType = "slides" | "ppt" | "url" | "file" | "topic";

export interface ParsedInput {
  type: InputType;
  value: string;
}

export interface IngestedContent {
  type: InputType;
  raw_text: string;
  images: Array<{ scene_number: number; path: string }>;
  notes: string[];
}

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SceneAssets, SceneContent, Manifest, Script, Scene } from "./types.js";

export interface PlanSlide {
  title: string;
  bullets: string[];
  image_prompt: string;
  narration: string;
}

export interface PlanMarkdown {
  title: string;
  meta: Record<string, string>;
  /** Optional video description / 提要 from a `## Description` block. */
  description: string;
  slides: PlanSlide[];
}

export function parsePlanMarkdown(md: string): PlanMarkdown {
  const lines = md.split("\n");

  // H1 = video title
  const h1Idx = lines.findIndex((l) => l.startsWith("# "));
  if (h1Idx < 0) throw new Error("plan.md: missing H1 title");
  const title = lines[h1Idx].slice(2).trim();

  // Meta block
  const meta: Record<string, string> = {};
  const metaStart = lines.findIndex((l) => l.trim() === "## Meta");
  if (metaStart >= 0) {
    for (let i = metaStart + 1; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith("## ") || l.startsWith("# ")) break;
      const m = l.match(/^-\s*([^:]+):\s*(.+)$/);
      if (m) meta[m[1].trim()] = m[2].trim();
    }
  }

  // Optional `## Description` block — captured verbatim between `## Description`
  // and the next `## ` heading. Stripped of leading/trailing blank lines.
  let description = "";
  const descStart = lines.findIndex((l) => l.trim() === "## Description");
  if (descStart >= 0) {
    const buf: string[] = [];
    for (let i = descStart + 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith("## ") || l.startsWith("# ")) break;
      buf.push(l);
    }
    description = buf.join("\n").trim();
  }

  // Slides: split by /^### Slide N: /
  const slides: PlanSlide[] = [];
  const slideHeaders: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^### Slide \d+:/.test(lines[i])) slideHeaders.push(i);
  }
  if (slideHeaders.length === 0) throw new Error("plan.md: no slides found");

  for (let s = 0; s < slideHeaders.length; s++) {
    const start = slideHeaders[s];
    const end = s + 1 < slideHeaders.length ? slideHeaders[s + 1] : lines.length;
    const block = lines.slice(start, end);

    const slideTitle = block[0].replace(/^### Slide \d+:\s*/, "").trim();
    const bullets: string[] = [];
    let image_prompt = "";
    let narration = "";

    for (let i = 1; i < block.length; i++) {
      const l = block[i];
      if (l.startsWith("- ")) {
        bullets.push(l.slice(2).trim());
      } else if (l.startsWith("**Image prompt**:")) {
        image_prompt = l.replace(/^\*\*Image prompt\*\*:\s*/, "").trim();
      } else if (l.startsWith("**Narration**:")) {
        // narration can span multiple lines; capture until blank line or new ** marker
        const parts = [l.replace(/^\*\*Narration\*\*:\s*/, "").trim()];
        let j = i + 1;
        for (; j < block.length; j++) {
          const next = block[j];
          if (next.startsWith("**") || next.startsWith("### ")) break;
          if (next.trim() === "") break;
          parts.push(next.trim());
        }
        narration = parts.join(" ").trim();
        // Advance outer loop past consumed lines (outer i++ lands on j).
        i = j - 1;
      }
    }

    if (!narration) {
      throw new Error(`plan.md: slide "${slideTitle}" missing narration`);
    }
    slides.push({ title: slideTitle, bullets, image_prompt, narration });
  }

  return { title, meta, description, slides };
}

function deriveSceneType(
  index: number,
  total: number,
): SceneContent["scene_type"] {
  if (index === 0) return "title";
  if (index === total - 1 && total > 1) return "cta";
  return "content";
}

export async function writeSlidesFromPlan(
  md: string,
  outputDir: string,
): Promise<void> {
  const plan = parsePlanMarkdown(md);
  await mkdir(join(outputDir, "scenes"), { recursive: true });

  const scenes: SceneAssets[] = plan.slides.map((s, idx) => ({
    scene_number: idx + 1,
    image_path: "",
    image_source: "generated",
    audio_path: null,
    timing_path: null,
    karaoke_path: null,
    duration_sec: 0,
    narration: s.narration,
    content: {
      scene_type: deriveSceneType(idx, plan.slides.length),
      title: s.title,
      bullets: s.bullets,
    },
    image_prompt: s.image_prompt,
  }));

  for (const scene of scenes) {
    await writeFile(
      join(outputDir, `scenes/scene-${scene.scene_number}.json`),
      JSON.stringify(scene, null, 2),
      "utf8",
    );
  }

  const manifest: Manifest = {
    title: plan.title,
    // Prefer the explicit `## Description` block when present (full 提要 +
    // 重點 + hook). Fall back to the meta tldr line for older plans.
    description: plan.description || plan.meta.tldr || "",
    tags: plan.meta.vertical ? [plan.meta.vertical] : [],
    language: "zh-TW",
    brand: plan.meta.brand ?? "default",
    scenes,
    output_dir: outputDir,
  };

  await writeFile(
    join(outputDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );

  // Also emit script.json — downstream steps (illustrations, voice, content)
  // consume this canonical shape produced by the original ingestSlides path.
  // Stage 4 bypasses ingestSlides so we synthesize it here from the plan.
  const scriptScenes: Scene[] = plan.slides.map((s, idx) => ({
    scene_number: idx + 1,
    scene_type: deriveSceneType(idx, plan.slides.length),
    narration: s.narration,
    visual_description: s.image_prompt,
    // Chinese narration roughly 5 chars/second — provide a hint, voice step refines.
    duration_hint: Math.max(8, Math.ceil(s.narration.length / 5)),
    notes: "",
  }));

  const script: Script = {
    title: plan.title,
    description: plan.description || plan.meta.tldr || "",
    tags: plan.meta.vertical ? [plan.meta.vertical] : [],
    language: "zh-TW",
    scenes: scriptScenes,
  };

  await writeFile(
    join(outputDir, "script.json"),
    JSON.stringify(script, null, 2),
    "utf8",
  );

  // Match ingestSlides side-effects so the rest of the pipeline can pick this
  // dir up unchanged: empty storyboard (illustrations step populates it) and
  // image-source marker telling downstream renderers we have no real slide PNG.
  await writeFile(
    join(outputDir, "storyboard.json"),
    JSON.stringify({ frames: [] }, null, 2),
    "utf8",
  );
  await writeFile(join(outputDir, ".image-source"), "generated", "utf8");
}

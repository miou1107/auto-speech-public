import { describe, it, expect } from "vitest";
import { parsePlanMarkdown } from "../slides-md-loader.js";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("parsePlanMarkdown", () => {
  it("parses video title from H1", async () => {
    const md = await readFile(
      join(import.meta.dirname, "../../test-fixtures/plan-sample.md"),
      "utf8",
    );
    const result = parsePlanMarkdown(md);
    expect(result.title).toBe("GEO 時代 YouTube 提及成為 AI 引用關鍵指標");
  });

  it("parses meta fields", async () => {
    const md = await readFile(
      join(import.meta.dirname, "../../test-fixtures/plan-sample.md"),
      "utf8",
    );
    const result = parsePlanMarkdown(md);
    expect(result.meta.topic_id).toBe("ed4f003d-3363-418f-b437-fa76116c56b7");
    expect(result.meta.vertical).toBe("ai-tech");
    expect(result.meta.brand).toBe("default");
  });

  it("parses each slide with title, bullets, image_prompt, narration", async () => {
    const md = await readFile(
      join(import.meta.dirname, "../../test-fixtures/plan-sample.md"),
      "utf8",
    );
    const result = parsePlanMarkdown(md);
    expect(result.slides).toHaveLength(2);
    expect(result.slides[0].title).toBe("為什麼 YouTube 提及變重要");
    expect(result.slides[0].bullets).toHaveLength(3);
    expect(result.slides[0].bullets[0]).toBe(
      "生成式 AI 搜尋普及，傳統 SEO 排名失效",
    );
    expect(result.slides[0].image_prompt).toContain("cinematic split-screen");
    expect(result.slides[0].narration).toContain("過去你寫部落格");
  });

  it("throws when no slides found", () => {
    expect(() => parsePlanMarkdown("# title\n\n## Meta\n- topic_id: x\n")).toThrow(
      /no slides/i,
    );
  });

  it("parses ## Description block when present", () => {
    const md = `# t\n\n## Meta\n- topic_id: x\n\n## Description\n\n本片講 GEO 怎麼影響中小企業。\n\n▶ 重點\n- 重點一\n- 重點二\n\n## Slides\n\n### Slide 1: foo\n\n**Narration**: x\n`;
    const result = parsePlanMarkdown(md);
    expect(result.description).toContain("本片講 GEO");
    expect(result.description).toContain("▶ 重點");
    expect(result.description).toContain("重點一");
  });

  it("description is empty string when ## Description block missing", () => {
    const md = `# t\n\n## Meta\n- topic_id: x\n\n## Slides\n\n### Slide 1: foo\n\n**Narration**: x\n`;
    const result = parsePlanMarkdown(md);
    expect(result.description).toBe("");
  });

  it("throws when slide missing narration", () => {
    const bad = `# t\n\n## Meta\n- topic_id: x\n\n## Slides\n\n### Slide 1: foo\n\n- bullet\n\n**Image prompt**: x\n`;
    expect(() => parsePlanMarkdown(bad)).toThrow(/narration/i);
  });

  it("throws when H1 missing", () => {
    const bad = `## Meta\n- topic_id: x\n\n### Slide 1: foo\n\n**Narration**: x\n`;
    expect(() => parsePlanMarkdown(bad)).toThrow(/H1|title/i);
  });

  it("parses multi-line narration into a single string", () => {
    const md = `# t\n\n### Slide 1: foo\n\n**Narration**: line one\nline two\nline three\n`;
    const result = parsePlanMarkdown(md);
    expect(result.slides[0].narration).toBe("line one line two line three");
  });

  it("parses Slide 10 (multi-digit number)", () => {
    const md = `# t\n\n### Slide 10: foo\n\n**Narration**: hello\n`;
    const result = parsePlanMarkdown(md);
    expect(result.slides).toHaveLength(1);
    expect(result.slides[0].title).toBe("foo");
    expect(result.slides[0].narration).toBe("hello");
  });

  it("does not double-count bullets that appear after narration", () => {
    const md = `# t\n\n### Slide 1: x\n\n**Narration**: line one\n- looks like bullet\nline three\n`;
    const result = parsePlanMarkdown(md);
    expect(result.slides[0].bullets).not.toContain("looks like bullet");
    expect(result.slides[0].narration).toContain("looks like bullet");
  });
});

describe("writeSlidesFromPlan", () => {
  it("writes scene JSON files + manifest matching plan.md", async () => {
    const dir = await mkdtemp(join(tmpdir(), "slides-md-test-"));
    try {
      const md = await readFile(
        join(import.meta.dirname, "../../test-fixtures/plan-sample.md"),
        "utf8",
      );
      const { writeSlidesFromPlan } = await import("../slides-md-loader.js");
      await writeSlidesFromPlan(md, dir);

      const scene1 = JSON.parse(
        await readFile(join(dir, "scenes/scene-1.json"), "utf8"),
      );
      expect(scene1.scene_number).toBe(1);
      expect(scene1.narration).toContain("過去你寫部落格");
      expect(scene1.content.title).toBe("為什麼 YouTube 提及變重要");
      expect(scene1.content.bullets).toHaveLength(3);
      expect(scene1.image_prompt).toContain("cinematic split-screen");
      expect(scene1.image_path).toBe("");
      expect(scene1.audio_path).toBeNull();

      const scene2 = JSON.parse(
        await readFile(join(dir, "scenes/scene-2.json"), "utf8"),
      );
      expect(scene2.scene_number).toBe(2);

      const manifest = JSON.parse(
        await readFile(join(dir, "manifest.json"), "utf8"),
      );
      expect(manifest.title).toBe(
        "GEO 時代 YouTube 提及成為 AI 引用關鍵指標",
      );
      expect(manifest.brand).toBe("default");
      expect(manifest.language).toBe("zh-TW");
      expect(manifest.tags).toEqual(["ai-tech"]);
      expect(manifest.scenes).toHaveLength(2);
      expect(manifest.output_dir).toBe(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("assigns scene_type: title to first, cta to last, content to middle", async () => {
    const dir = await mkdtemp(join(tmpdir(), "slides-md-test-"));
    try {
      const md = `# x

## Meta
- topic_id: t
- vertical: v
- brand: b

## Slides

### Slide 1: A

- a

**Image prompt**: p

**Narration**: na

### Slide 2: B

- b

**Image prompt**: p

**Narration**: nb

### Slide 3: C

- c

**Image prompt**: p

**Narration**: nc
`;
      const { writeSlidesFromPlan } = await import("../slides-md-loader.js");
      await writeSlidesFromPlan(md, dir);
      const s1 = JSON.parse(await readFile(join(dir, "scenes/scene-1.json"), "utf8"));
      const s2 = JSON.parse(await readFile(join(dir, "scenes/scene-2.json"), "utf8"));
      const s3 = JSON.parse(await readFile(join(dir, "scenes/scene-3.json"), "utf8"));
      expect(s1.content.scene_type).toBe("title");
      expect(s2.content.scene_type).toBe("content");
      expect(s3.content.scene_type).toBe("cta");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("single-slide plan: that slide is scene_type title (degenerate but legal)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "slides-md-test-"));
    try {
      const md = `# x

## Meta
- topic_id: t

## Slides

### Slide 1: only

- p

**Image prompt**: p

**Narration**: n
`;
      const { writeSlidesFromPlan } = await import("../slides-md-loader.js");
      await writeSlidesFromPlan(md, dir);
      const s = JSON.parse(await readFile(join(dir, "scenes/scene-1.json"), "utf8"));
      expect(s.content.scene_type).toBe("title");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("2-slide plan: first is title, second is cta", async () => {
    const dir = await mkdtemp(join(tmpdir(), "slides-md-test-"));
    try {
      const md = `# x

## Meta
- topic_id: t

## Slides

### Slide 1: A

- a

**Image prompt**: p

**Narration**: na

### Slide 2: B

- b

**Image prompt**: p

**Narration**: nb
`;
      const { writeSlidesFromPlan } = await import("../slides-md-loader.js");
      await writeSlidesFromPlan(md, dir);
      const s1 = JSON.parse(await readFile(join(dir, "scenes/scene-1.json"), "utf8"));
      const s2 = JSON.parse(await readFile(join(dir, "scenes/scene-2.json"), "utf8"));
      expect(s1.content.scene_type).toBe("title");
      expect(s2.content.scene_type).toBe("cta");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Iteration loop: review → identify weak stages → regenerate with feedback → re-review.
 *
 * Triggers targeted regeneration based on scores in quality-report.json:
 *   - Script score < threshold → Claude rewrites script using critique as guidance
 *   - Narration score < threshold → narrator step re-runs with scene-specific critique
 *   - Content score < threshold → extract-content re-runs with critique
 *   - Subtitle score < threshold → highlights re-runs with critique
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { callClaudeJson } from "../director/claude-cli.js";
import {
  extractContent,
  addHighlights,
  narratorRewrite,
  runVoiceStep,
  buildManifestStep,
  mergeSubtitles,
  renderVideo,
} from "../pipeline.js";
import { runReview, type QualityReport } from "./review.js";
import type { Script } from "../types.js";

const SCRIPT_REWRITE_PROMPT = `You previously wrote a video script that received critique.
Rewrite the script incorporating the feedback. Return the FULL updated script in the same JSON shape.

Rules:
- Keep the overall structure (same scene count, same scene_types)
- Address every critique point in the feedback
- Preserve scene_number ordering
- Keep narration lengths similar per scene (don't balloon or shrink dramatically)

FACTS (critical — no invention):
- 🚫 DO NOT invent numbers, percentages, KPIs, dates, or brand names that are not
  already in the source script. If critique says "add concrete numbers" and the
  source has none, write "[待補：具體數字]" as a placeholder — ask the user, don't guess.
- 🚫 DO NOT add fabricated case studies, customer quotes, or success stories.
- 🚫 DO NOT mention costs / budgets / monthly spending even if source mentions them
  (unless user-provided critique explicitly says to).
- ✅ OK to: restructure, tighten sentences, move key points earlier, add clarifying
  phrases using ONLY facts already in the source.

TERMINOLOGY:
- 「AI KOL」在這份腳本脈絡裡 = 用 AI 自動化經營多個 KOL 帳號，不是「與網紅合作 / KOL 協作」。
  禁止寫成「KOL 協作」「與意見領袖合作」「網紅合作」。
  正確：「AI 自動化經營 KOL 帳號」「一人管理多個 KOL 帳號」「AI KOL 自動化」。

TONE (正式講者 + 有感情 + 一點幽默；TED / 紀錄片風格):
- 像主持人 / 講者在台上講話，有信心、有熱情，但不閒聊、不冰冷
- 帶一點幽默或自嘲讓觀眾會心一笑（每場景最多 1 處，不要變成脫口秀）
- 結尾帶期待感 / 信心感，不要用官方報告口吻
- Keep inline voice markers like [pause], [warm], [emphasis], [soft], [bright] etc.

Output JSON matching this shape:
{
  "title": "...",
  "description": "...",
  "tags": [...],
  "language": "zh-TW",
  "scenes": [
    { "scene_number": 1, "scene_type": "title", "narration": "...", "visual_description": "...", "duration_hint": 5, "notes": "" },
    ...
  ]
}`;

async function rewriteScript(script: Script, critique: string): Promise<Script> {
  const updated = await callClaudeJson<Script>({
    systemPrompt: SCRIPT_REWRITE_PROMPT,
    userMessage: [
      `Critique to address:\n${critique}`,
      "",
      "Current script:",
      JSON.stringify(script, null, 2),
    ].join("\n"),
    maxTokens: 8192,
  });
  return updated;
}

export interface IterateOptions {
  targetScore?: number;    // default 7
  maxRounds?: number;      // default 3
  skipRender?: boolean;    // skip expensive render between rounds
}

export async function iterate(
  outputDir: string,
  opts: IterateOptions = {},
): Promise<void> {
  const targetScore = opts.targetScore ?? 7;
  const maxRounds = opts.maxRounds ?? 3;

  console.log(`\n╔════════════════════════════════════════════════════════════╗`);
  console.log(`║  ITERATE: target ≥${targetScore}/10, max ${maxRounds} rounds`);
  console.log(`╚════════════════════════════════════════════════════════════╝\n`);

  for (let round = 1; round <= maxRounds; round++) {
    console.log(`\n─── Round ${round}/${maxRounds} ───`);

    // 1. Review
    const report = await runReview(outputDir);

    if (report.overall_score >= targetScore) {
      console.log(
        `\n✅ Target reached: ${report.overall_score}/10 ≥ ${targetScore}. Stopping iteration.`,
      );
      return;
    }

    // 2. Identify weak stages + collect critique
    const scriptWeak = report.stages.script.score < targetScore;
    const narrationWeakScenes = report.stages.narration
      .filter((g) => g.result.score < targetScore)
      .map((g) => g.scene);
    const contentWeakScenes = report.stages.content_cards
      .filter((g) => g.result.score < targetScore)
      .map((g) => g.scene);
    const subtitleWeakScenes = report.stages.subtitles
      .filter((g) => g.result.score < targetScore)
      .map((g) => g.scene);

    console.log(`[iterate] Current overall: ${report.overall_score}/10 — need ≥${targetScore}`);
    console.log(`[iterate] Weak stages:`);
    if (scriptWeak) console.log(`  • script (${report.stages.script.score}/10)`);
    if (narrationWeakScenes.length) console.log(`  • narration scenes: ${narrationWeakScenes.join(", ")}`);
    if (contentWeakScenes.length) console.log(`  • content scenes: ${contentWeakScenes.join(", ")}`);
    if (subtitleWeakScenes.length) console.log(`  • subtitle scenes: ${subtitleWeakScenes.join(", ")}`);

    // 3. Apply fixes (whole-stage regeneration — simpler + Claude sees full context)
    const scriptPath = join(outputDir, "script.json");

    if (scriptWeak) {
      console.log(`\n[fix] Rewriting script with critique...`);
      const critique = [
        report.stages.script.notes,
        ...(report.top_improvements ?? []),
        ...report.test_audience.flatMap((v) => v.top_improvements ?? []),
      ]
        .filter(Boolean)
        .join("\n- ");
      const currentScript: Script = JSON.parse(await readFile(scriptPath, "utf-8"));
      const rewritten = await rewriteScript(currentScript, `- ${critique}`);
      await writeFile(scriptPath, JSON.stringify(rewritten, null, 2));

      // Script changed → re-run all downstream stages
      console.log(`[fix] Re-running narrator...`);
      await narratorRewrite(outputDir);
      console.log(`[fix] Re-running voice...`);
      await runVoiceStep(outputDir);
      console.log(`[fix] Re-running content...`);
      await extractContent(outputDir);
      console.log(`[fix] Re-running highlights...`);
      await addHighlights(outputDir);
    } else {
      // Script OK, narrow regeneration
      if (narrationWeakScenes.length) {
        console.log(`\n[fix] Rewriting narration (partial is not supported yet) — re-running whole narrator...`);
        await narratorRewrite(outputDir);
        await runVoiceStep(outputDir);
      }
      if (contentWeakScenes.length) {
        console.log(`[fix] Re-running content extraction...`);
        await extractContent(outputDir);
      }
      if (subtitleWeakScenes.length) {
        console.log(`[fix] Re-running highlights...`);
        await addHighlights(outputDir);
      }
    }

    // 4. Rebuild manifest + merge subs (always, since something changed)
    console.log(`[fix] Rebuilding manifest + merged subs...`);
    await mergeSubtitles(outputDir);
    await buildManifestStep(outputDir);

    // 5. Optionally re-render so the next review reflects actual output
    if (!opts.skipRender) {
      console.log(`[fix] Re-rendering video...`);
      await renderVideo(outputDir);
    }
  }

  // Final review
  console.log(`\n─── Final review after ${maxRounds} rounds ───`);
  const finalReport = await runReview(outputDir);
  if (finalReport.overall_score >= targetScore) {
    console.log(`\n✅ Target reached on final review: ${finalReport.overall_score}/10`);
  } else {
    console.log(
      `\n⚠️  Max rounds reached. Final: ${finalReport.overall_score}/10 (target was ${targetScore}). See quality-report.json for remaining issues.`,
    );
  }
}

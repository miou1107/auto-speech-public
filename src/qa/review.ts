/**
 * Pipeline review: runs all graders + test audience personas and
 * produces a quality-report.json with overall + per-stage scores.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Script, Manifest, KaraokeSegment, SceneContent } from "../types.js";
import {
  gradeScript,
  gradeNarration,
  gradeContent,
  gradeSubtitles,
  runTestAudience,
  type GradeResult,
  type ViewerFeedback,
} from "./graders.js";

export interface QualityReport {
  overall_score: number;
  generated_at: string;
  stages: {
    script: GradeResult;
    narration: Array<{ scene: number; result: GradeResult }>;
    content_cards: Array<{ scene: number; result: GradeResult }>;
    subtitles: Array<{ scene: number; result: GradeResult }>;
  };
  test_audience: ViewerFeedback[];
  top_improvements: string[];
  retakes_needed: string[];
}

const DEFAULT_PERSONAS = [
  "科技業 30 歲產品經理，工作忙碌，通勤時用手機看影片，會快轉無聊部分",
  "40 歲行銷主管，希望快速掌握策略重點，偏好結構清楚、有具體案例的內容",
  "AI 初學者，剛接觸這個領域，聽到術語會困惑，需要平易近人的解釋",
];

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export async function runReview(outputDir: string): Promise<QualityReport> {
  console.log("[qa] Loading artifacts...");
  const script: Script = JSON.parse(
    await readFile(join(outputDir, "script.json"), "utf-8"),
  );
  const manifest: Manifest = JSON.parse(
    await readFile(join(outputDir, "manifest.json"), "utf-8"),
  );

  let content: Record<number, SceneContent> = {};
  try {
    content = JSON.parse(await readFile(join(outputDir, "content.json"), "utf-8"));
  } catch { /* skip if missing */ }

  // ---- Script grader (whole-script assessment) ----
  console.log("[qa] Grading script...");
  const scriptGrade = await gradeScript(script).catch((e) => ({
    score: 0,
    notes: `grader failed: ${e}`,
    retake: false,
  }));

  // ---- Per-scene narration grader ----
  console.log("[qa] Grading narration per scene...");
  const narrationGrades: Array<{ scene: number; result: GradeResult }> = [];
  for (const scene of script.scenes) {
    const result = await gradeNarration(scene.narration, scene.scene_type).catch((e) => ({
      score: 0,
      notes: `grader failed: ${e}`,
      retake: false,
    }));
    narrationGrades.push({ scene: scene.scene_number, result });
  }

  // ---- Per-scene content card grader ----
  console.log("[qa] Grading content cards...");
  const contentGrades: Array<{ scene: number; result: GradeResult }> = [];
  for (const scene of script.scenes) {
    const sceneContent = content[scene.scene_number];
    if (!sceneContent) continue;
    const result = await gradeContent(sceneContent).catch((e) => ({
      score: 0,
      notes: `grader failed: ${e}`,
      retake: false,
    }));
    contentGrades.push({ scene: scene.scene_number, result });
  }

  // ---- Per-scene subtitle grader ----
  console.log("[qa] Grading subtitles...");
  const subtitleGrades: Array<{ scene: number; result: GradeResult }> = [];
  for (const scene of script.scenes) {
    const karaokePath = join(
      outputDir, "subs", script.language, `scene-${scene.scene_number}.json`,
    );
    try {
      const segs: (KaraokeSegment & { highlights?: string[] })[] = JSON.parse(
        await readFile(karaokePath, "utf-8"),
      );
      const result = await gradeSubtitles(segs).catch((e) => ({
        score: 0,
        notes: `grader failed: ${e}`,
        retake: false,
      }));
      subtitleGrades.push({ scene: scene.scene_number, result });
    } catch { /* no subtitles for this scene */ }
  }

  // ---- Test Audience personas ----
  console.log("[qa] Running test audience (3 personas)...");
  const totalDuration = manifest.scenes.reduce((s, sc) => s + sc.duration_sec, 0);
  const summary = {
    title: manifest.title,
    description: manifest.description,
    total_duration_sec: totalDuration,
    scenes: script.scenes.map((s) => ({
      scene_number: s.scene_number,
      scene_type: s.scene_type,
      title: content[s.scene_number]?.title ?? s.narration.slice(0, 20),
      narration: s.narration,
      visual_type: content[s.scene_number]?.visual?.type,
    })),
  };
  const viewerFeedback: ViewerFeedback[] = [];
  for (const persona of DEFAULT_PERSONAS) {
    try {
      viewerFeedback.push(await runTestAudience(persona, summary));
    } catch (e) {
      console.warn(`[qa] test audience persona failed: ${e}`);
    }
  }

  // ---- Aggregate ----
  const stageScores = [
    scriptGrade.score,
    avg(narrationGrades.map((g) => g.result.score)),
    avg(contentGrades.map((g) => g.result.score)),
    avg(subtitleGrades.map((g) => g.result.score)),
    avg(viewerFeedback.map((v) => v.overall_score)),
  ].filter((n) => n > 0);
  const overall = Number(avg(stageScores).toFixed(1));

  const topImprovements = new Set<string>();
  for (const v of viewerFeedback) {
    for (const s of v.top_improvements ?? []) topImprovements.add(s);
  }
  const retakesNeeded: string[] = [];
  if (scriptGrade.retake) retakesNeeded.push(`script overall (${scriptGrade.score}/10)`);
  for (const g of narrationGrades) {
    if (g.result.retake) retakesNeeded.push(`scene ${g.scene} narration (${g.result.score}/10)`);
  }
  for (const g of contentGrades) {
    if (g.result.retake) retakesNeeded.push(`scene ${g.scene} content (${g.result.score}/10)`);
  }
  for (const g of subtitleGrades) {
    if (g.result.retake) retakesNeeded.push(`scene ${g.scene} subtitles (${g.result.score}/10)`);
  }

  const report: QualityReport = {
    overall_score: overall,
    generated_at: new Date().toISOString(),
    stages: {
      script: scriptGrade,
      narration: narrationGrades,
      content_cards: contentGrades,
      subtitles: subtitleGrades,
    },
    test_audience: viewerFeedback,
    top_improvements: Array.from(topImprovements).slice(0, 5),
    retakes_needed: retakesNeeded,
  };

  const outPath = join(outputDir, "quality-report.json");
  await writeFile(outPath, JSON.stringify(report, null, 2));

  // Pretty print summary
  console.log("\n╔════════════════════════════════════════════════════════════╗");
  console.log(`║  QUALITY REPORT                          OVERALL: ${overall.toFixed(1)}/10  ║`);
  console.log("╠════════════════════════════════════════════════════════════╣");
  console.log(`║  Script:           ${scriptGrade.score.toFixed(1)}/10`);
  console.log(`║  Narration avg:    ${avg(narrationGrades.map((g) => g.result.score)).toFixed(1)}/10`);
  console.log(`║  Content cards:    ${avg(contentGrades.map((g) => g.result.score)).toFixed(1)}/10`);
  console.log(`║  Subtitles:        ${avg(subtitleGrades.map((g) => g.result.score)).toFixed(1)}/10`);
  console.log(`║  Test audience:    ${avg(viewerFeedback.map((v) => v.overall_score)).toFixed(1)}/10 (${viewerFeedback.filter((v) => v.would_share).length}/${viewerFeedback.length} would share)`);
  console.log("╠════════════════════════════════════════════════════════════╣");
  if (topImprovements.size > 0) {
    console.log("║  Top improvements:");
    for (const imp of Array.from(topImprovements).slice(0, 5)) {
      console.log(`║   • ${imp.slice(0, 60)}`);
    }
  }
  if (retakesNeeded.length > 0) {
    console.log("║  Retakes suggested:");
    for (const r of retakesNeeded) console.log(`║   • ${r}`);
  }
  console.log("╚════════════════════════════════════════════════════════════╝");
  console.log(`\n[qa] Full report: ${outPath}`);

  return report;
}

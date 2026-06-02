/**
 * Produce a run summary for an output folder.
 * Reads script.json, manifest.json, and .stats.json to produce:
 *   - Video length, scene count, source pages, word count
 *   - Per-stage table: runs, duration, approx tokens, items processed
 *   - Rendered video file paths + history
 *
 * CLI: `auto-speech summary <outputDir>`
 */
import { readFile, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Script, Manifest } from "./types.js";
import type { StageStats } from "./logger.js";

function secondsToClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function extractPagesFromFolderName(dir: string): number | null {
  // Match _(5p) or _(15p) or _(7p→9p) patterns
  const m = dir.match(/_\((\d+)p\)/);
  return m ? parseInt(m[1], 10) : null;
}

function countChineseChars(text: string): number {
  // Count only real content chars: Chinese + alphanumeric (skip markers/whitespace/punctuation)
  const clean = text.replace(/\[[^\]]*\]/g, "").replace(/[\s\p{P}]/gu, "");
  return Array.from(clean).length;
}

export async function buildSummaryReport(outputDir: string): Promise<string> {
  // Load script
  const scriptRaw = await readFile(join(outputDir, "script.json"), "utf-8").catch(() => null);
  const script: Script | null = scriptRaw ? JSON.parse(scriptRaw) : null;

  // Load manifest
  const manifestRaw = await readFile(join(outputDir, "manifest.json"), "utf-8").catch(() => null);
  const manifest: Manifest | null = manifestRaw ? JSON.parse(manifestRaw) : null;

  // Load stats
  const statsRaw = await readFile(join(outputDir, ".stats.json"), "utf-8").catch(() => null);
  const stats: StageStats[] = statsRaw ? JSON.parse(statsRaw) : [];

  // Compute derived metrics
  const sceneCount = script?.scenes.length ?? 0;
  const totalChars = script?.scenes.reduce((sum, s) => sum + countChineseChars(s.narration), 0) ?? 0;
  const totalDurationSec = manifest?.scenes.reduce((sum, s) => sum + s.duration_sec, 0) ?? 0;
  const pages = extractPagesFromFolderName(outputDir);

  // Rendered video
  const finalPath = join(outputDir, "long", "youtube", script?.language ?? "zh-TW", "final.mp4");
  const finalStat = await stat(finalPath).catch(() => null);

  // History archive
  const historyDir = join(outputDir, "long", "youtube", script?.language ?? "zh-TW", "history");
  let historyCount = 0;
  try {
    const entries = await readdir(historyDir);
    historyCount = entries.filter((e) => e.endsWith(".mp4")).length;
  } catch { /* no history yet */ }

  // Group stats by stage
  const stageAgg = new Map<string, { runs: number; totalMs: number; calls: number; inTok: number; outTok: number; items: number }>();
  for (const s of stats) {
    if (!stageAgg.has(s.stage)) {
      stageAgg.set(s.stage, { runs: 0, totalMs: 0, calls: 0, inTok: 0, outTok: 0, items: 0 });
    }
    const agg = stageAgg.get(s.stage)!;
    agg.runs++;
    agg.totalMs += s.durationMs ?? 0;
    agg.calls += s.claudeCalls;
    agg.inTok += s.approxInputTokens;
    agg.outTok += s.approxOutputTokens;
    agg.items += s.itemsProcessed;
  }

  // Build the markdown report
  const lines: string[] = [];
  lines.push("┌─────────────────────────────────────────────────────────────────────────┐");
  lines.push("│  📊 AUTO-SPEECH RUN SUMMARY                                             │");
  lines.push("└─────────────────────────────────────────────────────────────────────────┘");
  lines.push("");
  lines.push(`📂 Project:      ${outputDir.split("/").pop()}`);
  lines.push(`📄 Title:        ${script?.title ?? "(no script.json)"}`);
  lines.push("");

  // Basic metrics as an ASCII chart
  lines.push("▓▓▓ VIDEO METRICS ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓");
  lines.push(`  🎬 Video length        ${totalDurationSec > 0 ? `${secondsToClock(totalDurationSec)} (${totalDurationSec.toFixed(1)}s)` : "(not rendered)"}`);
  lines.push(`  📑 Source pages        ${pages ?? "?"}p`);
  lines.push(`  🎞️  Scene count         ${sceneCount}`);
  lines.push(`  📝 Narration chars     ${totalChars.toLocaleString()} (字/chars, markers/spaces excluded)`);
  lines.push(`  📦 Final.mp4 size      ${finalStat ? `${(finalStat.size / 1024 / 1024).toFixed(1)} MB` : "(none)"}`);
  lines.push(`  🗄️  History versions    ${historyCount}`);
  lines.push("");

  // Per-stage table
  lines.push("▓▓▓ PIPELINE STAGES (aggregated across runs) ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓");
  lines.push("");
  const header = "  Stage          │ Runs │ Duration  │ Claude Calls │ Tokens (in/out)    │ Items";
  const sep    = "  ───────────────┼──────┼───────────┼──────────────┼────────────────────┼──────";
  lines.push(header);
  lines.push(sep);

  // Order stages in pipeline sequence
  const stageOrder = [
    "ingest-slides", "ingest-ppt", "append-slides",
    "narrate", "voice", "content", "highlights",
    "merge-subs", "manifest", "render", "review", "iterate",
  ];
  const orderedStages = [...stageAgg.keys()].sort((a, b) => {
    const ai = stageOrder.indexOf(a);
    const bi = stageOrder.indexOf(b);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  for (const stage of orderedStages) {
    const agg = stageAgg.get(stage)!;
    const dur = (agg.totalMs / 1000).toFixed(1);
    const tok = `${agg.inTok.toLocaleString()}/${agg.outTok.toLocaleString()}`;
    lines.push(
      `  ${stage.padEnd(14)} │ ${String(agg.runs).padStart(4)} │ ${`${dur}s`.padStart(9)} │ ${String(agg.calls).padStart(12)} │ ${tok.padEnd(18)} │ ${String(agg.items).padStart(5)}`,
    );
  }
  if (orderedStages.length === 0) {
    lines.push("  (no recorded runs — stats.json empty)");
  }

  lines.push("");
  // Totals row
  const total = [...stageAgg.values()].reduce(
    (acc, s) => ({
      runs: acc.runs + s.runs,
      totalMs: acc.totalMs + s.totalMs,
      calls: acc.calls + s.calls,
      inTok: acc.inTok + s.inTok,
      outTok: acc.outTok + s.outTok,
      items: acc.items + s.items,
    }),
    { runs: 0, totalMs: 0, calls: 0, inTok: 0, outTok: 0, items: 0 },
  );
  const totalDur = (total.totalMs / 1000).toFixed(1);
  const totalTok = `${total.inTok.toLocaleString()}/${total.outTok.toLocaleString()}`;
  lines.push(`  ${"TOTAL".padEnd(14)} │ ${String(total.runs).padStart(4)} │ ${`${totalDur}s`.padStart(9)} │ ${String(total.calls).padStart(12)} │ ${totalTok.padEnd(18)} │ ${String(total.items).padStart(5)}`);
  lines.push("");

  // Recent runs (last 5)
  if (stats.length > 0) {
    lines.push("▓▓▓ RECENT RUNS (last 5, chronological) ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓");
    const recent = stats.slice(-5);
    for (const r of recent) {
      const when = r.startedAt.replace("T", " ").slice(0, 19);
      const dur = r.durationMs ? `${(r.durationMs / 1000).toFixed(1)}s` : "running";
      const errMark = r.error ? " ❌" : " ✓";
      lines.push(`  ${when}  ${r.stage.padEnd(14)}  ${dur.padStart(8)}${errMark}`);
    }
    lines.push("");
  }

  lines.push("─────────────────────────────────────────────────────────────────────────");
  lines.push(`Stats source: ${join(outputDir, ".stats.json")}`);
  lines.push(`Log files:    ${join(outputDir, "logs")}/`);

  return lines.join("\n");
}

export async function printSummary(outputDir: string): Promise<void> {
  const report = await buildSummaryReport(outputDir);
  console.log(report);
}

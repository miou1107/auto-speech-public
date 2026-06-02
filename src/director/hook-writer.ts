import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { HookScript, Script } from "../types.js";
import { callClaudeJson } from "./claude-cli.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export type ThreatLevel = "mild" | "moderate" | "fierce";

/**
 * Per-threat-level guide appended to the base hook-system.md prompt.
 * Steers tone without rewriting the whole prompt for each level.
 */
const THREAT_LEVEL_GUIDE: Record<ThreatLevel, string> = {
  mild: `
# ACTIVE THREAT LEVEL: mild (溫和提醒)

**降低**威脅強度。語氣是「提醒」「點出盲點」，不是「攻擊」「淘汰」。
- 用「值得注意」「不可忽視」「容易被忽略」 替代 「毀掉」「淘汰」「殺死」
- 損失語境用「錯過」「沒看到」 替代 「被刪除」「被淘汰」
- Headlines 用問句或溫和警示，不用攻擊性短句
- 範例：「有一件事，多數人沒注意到 — 你的競爭優勢正在悄悄消失。」

適用：教育、生活、健康、心靈成長類觀眾。
`,
  moderate: `
# ACTIVE THREAT LEVEL: moderate (中等緊迫)

**平衡**威脅與好奇。指出損失要具體，但避免過度誇張。
- 動詞可以略帶緊迫（「正在發生」「已經改變」），但避免暴力詞彙（「殺」「毀滅」）
- 一句揭威脅、一句留懸念，比例平衡
- Headlines 中性偏緊：「你沒發現」「正在改變」「該重看」
- 範例：「你以為的常識，其實已經過時。今天就看到底發生了什麼。」

適用：大多 YouTube 知識內容（預設）。
`,
  fierce: `
# ACTIVE THREAT LEVEL: fierce (高壓威脅)

**威脅感拉滿**。觀眾要感覺「再不看就完了」。
- 攻擊性動詞：「正在毀掉」、「悄悄殺死」、「已被淘汰」、「正被刪除」
- 數字 + 對手語境最佳：「九成」、「對手已經」、「你還在...」
- Headlines 短促兇狠：「SEO 已死」、「對手在動手」、「悄悄毀品牌」
- 範例：「你還在用 SEO 拼排名？你的對手正用 AI 把你從搜尋結果裡刪掉。」

適用：商業、投資、科技焦慮、競爭力等高壓主題。
`,
};

function buildUserMessage(script: Script, targetDurationSec: number): string {
  const minChars = Math.ceil(targetDurationSec * 4.5);
  const lines: string[] = [
    `Target hook duration: ${targetDurationSec} seconds`,
    `MINIMUM narration length: ${minChars} zh-TW characters (寫不到這個字數就會冷場)`,
    `Target language: ${script.language}`,
    `\n--- MAIN SCRIPT TITLE ---\n${script.title}`,
    `\n--- ALL SCENE NARRATIONS ---`,
  ];
  for (const scene of script.scenes) {
    lines.push(`Scene ${scene.scene_number} (${scene.scene_type}): ${scene.narration}`);
  }
  lines.push(
    `\nWrite the hook narration now. Narration MUST be at least ${minChars} chars.`,
    `Output JSON only.`,
  );
  return lines.join("\n");
}

export async function writeHook(
  script: Script,
  targetDurationSec: number,
  threatLevel: ThreatLevel = "moderate",
): Promise<HookScript | null> {
  let raw: { narration?: string; target_duration_sec?: number; headlines?: string[] };
  try {
    const baseSystemPrompt = await readFile(
      join(__dirname, "prompts", "hook-system.md"),
      "utf-8",
    );
    const systemPrompt = baseSystemPrompt + "\n" + THREAT_LEVEL_GUIDE[threatLevel];
    raw = await callClaudeJson<{ narration?: string; target_duration_sec?: number; headlines?: string[] }>({
      systemPrompt,
      userMessage: buildUserMessage(script, targetDurationSec),
      maxTokens: 512,
    });
  } catch (err) {
    console.warn(`[hook-writer] LLM call failed: ${(err as Error).message}`);
    return null;
  }

  const narration = (raw.narration ?? "").trim();
  if (!narration) {
    console.warn(`[hook-writer] LLM returned empty narration; skipping hook`);
    return null;
  }

  const rawDur = typeof raw.target_duration_sec === "number"
    ? raw.target_duration_sec
    : targetDurationSec;
  const target_duration_sec = Math.max(5, Math.min(30, rawDur));

  // Headlines are optional. Clamp to 3–5 entries and trim each. Empty array
  // means "no big-text overlay" — HookSequence will fall back to karaoke text.
  let headlines: string[] | undefined;
  if (Array.isArray(raw.headlines)) {
    headlines = raw.headlines
      .filter((h): h is string => typeof h === "string")
      .map((h) => h.trim())
      .filter((h) => h.length >= 4 && h.length <= 16)
      .slice(0, 5);
    if (headlines.length === 0) headlines = undefined;
  }

  return { narration, target_duration_sec, headlines };
}

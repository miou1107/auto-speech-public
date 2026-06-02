/**
 * Quality-control graders for each pipeline stage.
 * Each grader uses Claude CLI to evaluate an artifact against a rubric
 * and returns a structured score + notes.
 */
import { callClaudeJson } from "../director/claude-cli.js";
import type { Script, SceneContent, KaraokeSegment } from "../types.js";

export interface GradeResult {
  score: number; // 1-10
  notes: string;
  retake?: boolean;
}

const scriptRubric = `Evaluate this video script against these dimensions (1-10 each):
- Clarity: Is the core message clear?
- Flow: Does the narrative build naturally scene-to-scene?
- Audience fit: Does it speak to the stated target viewer?
- Engagement: Would a viewer want to keep watching?
- Brevity: Is every sentence earning its place? No fluff?

Return JSON:
{
  "score": <overall 1-10>,
  "notes": "<2-3 sentence critique>",
  "retake": <true if score < 7>
}`;

export async function gradeScript(script: Script, targetAudience?: string): Promise<GradeResult> {
  return callClaudeJson<GradeResult>({
    systemPrompt: scriptRubric,
    userMessage: [
      `Target audience: ${targetAudience ?? "general tech-savvy professional"}`,
      `Title: ${script.title}`,
      `Description: ${script.description}`,
      "",
      "Scenes:",
      ...script.scenes.map((s) => `[${s.scene_number}] (${s.scene_type}) ${s.narration}`),
    ].join("\n"),
    maxTokens: 512,
  });
}

const narrationRubric = `Evaluate this scene narration for spoken delivery (1-10 each):
- Conversational: reads naturally when spoken (not stiff written style)?
- Rhythm: good sentence-length variation?
- Emphasis: key terms stand out?
- Emotional fit: tone matches the scene purpose?

Return JSON: { "score": <1-10>, "notes": "<critique>", "retake": <bool> }`;

export async function gradeNarration(narration: string, sceneType: string): Promise<GradeResult> {
  return callClaudeJson<GradeResult>({
    systemPrompt: narrationRubric,
    userMessage: `Scene type: ${sceneType}\n\nNarration:\n${narration}`,
    maxTokens: 384,
  });
}

const contentRubric = `Evaluate this scene content card (1-10 each):
- Title punch: Is the title memorable and precise?
- Visual type fit: Is the chosen visual (list/timeline/comparison/stats/flow) right for the content?
- Structure clarity: bullets/segments concise and parallel?
- Density: not overloaded nor underwhelming?

Return JSON: { "score": <1-10>, "notes": "<critique>", "retake": <bool> }`;

export async function gradeContent(content: SceneContent): Promise<GradeResult> {
  return callClaudeJson<GradeResult>({
    systemPrompt: contentRubric,
    userMessage: JSON.stringify(content, null, 2),
    maxTokens: 384,
  });
}

const subtitleRubric = `Evaluate these video subtitles for broadcast quality (1-10):
- Length: each cue under ~25 chars (readable in one glance)?
- Timing: start/end feel natural (not too quick, not lingering)?
- Break points: at natural clause boundaries?
- Highlights: key terms marked?

Return JSON: { "score": <1-10>, "notes": "<critique>", "retake": <bool> }`;

export async function gradeSubtitles(
  segments: (KaraokeSegment & { highlights?: string[] })[],
): Promise<GradeResult> {
  return callClaudeJson<GradeResult>({
    systemPrompt: subtitleRubric,
    userMessage: JSON.stringify(
      segments.slice(0, 6).map((s) => ({
        text: s.text,
        duration_sec: +(s.end_sec - s.start_sec).toFixed(2),
        highlights: s.highlights,
      })),
      null,
      2,
    ),
    maxTokens: 384,
  });
}

const illustrationRubric = `Evaluate the likely quality of an AI-generated scene illustration
based on the prompt used. Judge:
- Clarity: does the prompt describe a clear, singular scene?
- Specificity: enough detail for coherent generation?
- Style consistency: fits cream/burnt-sienna literary documentary aesthetic?
- No-text guard: explicit about excluding text/logos/UI?

Return JSON: { "score": <1-10>, "notes": "<critique>", "retake": <bool> }`;

export async function gradeIllustrationPrompt(prompt: string): Promise<GradeResult> {
  return callClaudeJson<GradeResult>({
    systemPrompt: illustrationRubric,
    userMessage: `Illustration prompt:\n${prompt}`,
    maxTokens: 256,
  });
}

export interface ViewerFeedback {
  persona: string;
  first_impression: number; // 1-10
  clarity: number;
  engagement: number;
  emotional_impact: number;
  production_quality: number;
  would_share: boolean;
  would_skip_anywhere: string; // "none" or scene number
  top_improvements: string[];
  overall_score: number;
}

const testAudiencePrompt = `You are a simulated target viewer watching a video.
Your persona is provided. React AS THAT PERSONA honestly.

Score each dimension 1-10:
- first_impression (opening 10 seconds — did it hook me?)
- clarity (did I understand what was said?)
- engagement (did I want to keep watching?)
- emotional_impact (did it make me feel something?)
- production_quality (visuals/audio/pacing feel professional?)

Also answer:
- would_share: true/false (would I send this to someone?)
- would_skip_anywhere: "none" OR scene number where I'd hit skip
- top_improvements: [array of 3 concrete suggestions]
- overall_score (1-10)

Return JSON only, no prose.`;

export async function runTestAudience(
  persona: string,
  videoSummary: {
    title: string;
    description: string;
    total_duration_sec: number;
    scenes: Array<{
      scene_number: number;
      scene_type: string;
      title: string;
      narration: string;
      visual_type?: string;
    }>;
  },
): Promise<ViewerFeedback> {
  const result = await callClaudeJson<Omit<ViewerFeedback, "persona">>({
    systemPrompt: testAudiencePrompt,
    userMessage: [
      `Your persona: ${persona}`,
      "",
      `Video: ${videoSummary.title}`,
      `Description: ${videoSummary.description}`,
      `Duration: ${videoSummary.total_duration_sec.toFixed(0)}s`,
      "",
      "Scenes you watched:",
      ...videoSummary.scenes.map(
        (s) =>
          `[${s.scene_number}] (${s.scene_type}, ${s.visual_type ?? "list"}) ${s.title}\n  Narration: ${s.narration.slice(0, 150)}${s.narration.length > 150 ? "..." : ""}`,
      ),
    ].join("\n"),
    maxTokens: 1024,
  });
  return { persona, ...result };
}

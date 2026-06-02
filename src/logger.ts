/**
 * Per-run logger + stats tracker.
 *
 * Each pipeline command (narrate / voice / content / highlights / append-slides / render)
 * wraps its action in `withRunLogger()` which:
 *   - Creates a timestamped log file at <outputDir>/logs/<ts>_<stage>.log
 *   - Tee's console output to both terminal and log file
 *   - Tracks Claude CLI calls + approx token usage
 *   - Records duration (start/end times)
 *   - Appends a compact JSON stats entry to <outputDir>/.stats.json
 *
 * The stats file is read by `auto-speech summary <dir>` to render the run report.
 */
import { mkdir, appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { format } from "node:util";

export interface StageStats {
  stage: string;
  startedAt: string;     // ISO UTC
  endedAt?: string;
  durationMs?: number;
  claudeCalls: number;
  approxInputTokens: number;   // rough: chars/3 for Chinese, chars/4 for English
  approxOutputTokens: number;
  itemsProcessed: number;      // e.g. scenes synth'd, segments highlighted
  error?: string;
}

let current: RunLogger | null = null;
export function getLogger(): RunLogger | null {
  return current;
}

export class RunLogger {
  private logPath: string = "";
  private statsPath: string;
  private stats: StageStats;
  private outputDir: string;

  constructor(outputDir: string, stage: string) {
    this.outputDir = outputDir;
    this.statsPath = join(outputDir, ".stats.json");
    this.stats = {
      stage,
      startedAt: new Date().toISOString(),
      claudeCalls: 0,
      approxInputTokens: 0,
      approxOutputTokens: 0,
      itemsProcessed: 0,
    };
  }

  async init(): Promise<void> {
    const logsDir = join(this.outputDir, "logs");
    await mkdir(logsDir, { recursive: true });
    const ts = this.stats.startedAt.replace(/[:.]/g, "-").replace(/Z$/, "");
    this.logPath = join(logsDir, `${ts}_${this.stats.stage}.log`);
    await this.write(`=== [${this.stats.stage}] started at ${this.stats.startedAt} ===\n`);
  }

  private async write(line: string): Promise<void> {
    if (this.logPath) {
      try {
        await appendFile(this.logPath, line);
      } catch { /* log write failures never block the run */ }
    }
  }

  async log(msg: string): Promise<void> {
    await this.write(msg.endsWith("\n") ? msg : `${msg}\n`);
  }

  trackClaudeCall(inputChars: number, outputChars: number): void {
    this.stats.claudeCalls++;
    // Chinese-heavy input → chars/3 approximates tokens closer
    this.stats.approxInputTokens += Math.ceil(inputChars / 3);
    this.stats.approxOutputTokens += Math.ceil(outputChars / 3);
  }

  incrementItems(n = 1): void {
    this.stats.itemsProcessed += n;
  }

  async end(error?: Error): Promise<StageStats> {
    this.stats.endedAt = new Date().toISOString();
    this.stats.durationMs = new Date(this.stats.endedAt).getTime() - new Date(this.stats.startedAt).getTime();
    if (error) this.stats.error = error.message;

    const summary =
      `\n=== [${this.stats.stage}] ended at ${this.stats.endedAt} ===\n` +
      `duration: ${(this.stats.durationMs / 1000).toFixed(1)}s\n` +
      `Claude calls: ${this.stats.claudeCalls}\n` +
      `approx tokens: in=${this.stats.approxInputTokens.toLocaleString()} out=${this.stats.approxOutputTokens.toLocaleString()}\n` +
      `items processed: ${this.stats.itemsProcessed}\n` +
      (error ? `ERROR: ${error.message}\n` : "");
    await this.write(summary);

    // Append to master stats file (JSON array)
    try {
      let statsArr: StageStats[] = [];
      try {
        const existing = await readFile(this.statsPath, "utf-8");
        statsArr = JSON.parse(existing);
      } catch { /* new file */ }
      statsArr.push(this.stats);
      await writeFile(this.statsPath, JSON.stringify(statsArr, null, 2));
    } catch { /* non-critical */ }

    return this.stats;
  }
}

/**
 * Wrap an async operation with logging. Sets the current logger so that
 * `callClaudeJson()` can transparently track calls.
 */
export async function withRunLogger<T>(
  outputDir: string,
  stage: string,
  fn: () => Promise<T>,
): Promise<T> {
  const logger = new RunLogger(outputDir, stage);
  await logger.init();
  const prev = current;
  current = logger;

  // Tee console output to the stage log file so post-mortems don't face a
  // blank log (historically only start/end timestamps landed there).
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  const tee = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    orig(...args);
    logger.log(format(...args)).catch(() => {});
  };
  console.log = tee(origLog);
  console.warn = tee(origWarn);
  console.error = tee(origErr);

  try {
    const result = await fn();
    await logger.end();
    return result;
  } catch (err) {
    await logger.end(err as Error);
    throw err;
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
    current = prev;
  }
}

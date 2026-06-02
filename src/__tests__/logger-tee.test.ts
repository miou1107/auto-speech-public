import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { withRunLogger } from "../logger.js";

describe("withRunLogger", () => {
  let dir: string;
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "logger-tee-"));
  });

  afterEach(async () => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
    await rm(dir, { recursive: true, force: true });
  });

  it("tees console.log/warn/error into the stage log file", async () => {
    await withRunLogger(dir, "test", async () => {
      console.log("hello from log");
      console.warn("hello from warn");
      console.error("hello from error");
    });

    const logsDir = join(dir, "logs");
    const files = readdirSync(logsDir).filter((f) => f.endsWith("_test.log"));
    expect(files).toHaveLength(1);
    const contents = await readFile(join(logsDir, files[0]), "utf-8");
    expect(contents).toContain("hello from log");
    expect(contents).toContain("hello from warn");
    expect(contents).toContain("hello from error");
  });

  it("restores console methods after run (even on throw)", async () => {
    const before = { log: console.log, warn: console.warn, error: console.error };
    await expect(
      withRunLogger(dir, "test", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(console.log).toBe(before.log);
    expect(console.warn).toBe(before.warn);
    expect(console.error).toBe(before.error);
  });

  it("formats args using util.format (objects stringified)", async () => {
    await withRunLogger(dir, "test", async () => {
      console.log("obj:", { a: 1, b: [2, 3] });
    });
    const logsDir = join(dir, "logs");
    const files = readdirSync(logsDir).filter((f) => f.endsWith("_test.log"));
    const contents = await readFile(join(logsDir, files[0]), "utf-8");
    expect(contents).toContain("obj:");
    expect(contents).toContain("{ a: 1, b: [ 2, 3 ] }");
  });
});

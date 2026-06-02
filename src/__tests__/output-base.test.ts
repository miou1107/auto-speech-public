import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveOutputBase } from "../output-base.js";

const DEFAULT = join(homedir(), "Documents", "gen_video");

describe("resolveOutputBase", () => {
  let savedEnv: string | undefined;

  beforeEach(() => {
    savedEnv = process.env.AUTO_SPEECH_OUTPUT_BASE;
    delete process.env.AUTO_SPEECH_OUTPUT_BASE;
  });

  afterEach(() => {
    if (savedEnv === undefined) {
      delete process.env.AUTO_SPEECH_OUTPUT_BASE;
    } else {
      process.env.AUTO_SPEECH_OUTPUT_BASE = savedEnv;
    }
  });

  it("returns default when nothing is set", () => {
    expect(resolveOutputBase()).toBe(DEFAULT);
  });

  it("CLI flag wins over env and config", () => {
    process.env.AUTO_SPEECH_OUTPUT_BASE = "/from-env";
    const result = resolveOutputBase({
      cliFlag: "/from-cli",
      config: { output_base: "/from-config" } as any,
    });
    expect(result).toBe("/from-cli");
  });

  it("env wins over config when no CLI flag", () => {
    process.env.AUTO_SPEECH_OUTPUT_BASE = "/from-env";
    const result = resolveOutputBase({
      config: { output_base: "/from-config" } as any,
    });
    expect(result).toBe("/from-env");
  });

  it("config wins over default when no CLI flag and no env", () => {
    const result = resolveOutputBase({
      config: { output_base: "/from-config" } as any,
    });
    expect(result).toBe("/from-config");
  });

  it("expands ~ in CLI flag", () => {
    const result = resolveOutputBase({ cliFlag: "~/my-videos" });
    expect(result).toBe(join(homedir(), "my-videos"));
  });

  it("expands ~ in env var", () => {
    process.env.AUTO_SPEECH_OUTPUT_BASE = "~/env-videos";
    const result = resolveOutputBase();
    expect(result).toBe(join(homedir(), "env-videos"));
  });

  it("expands ~ in config value", () => {
    const result = resolveOutputBase({
      config: { output_base: "~/config-videos" } as any,
    });
    expect(result).toBe(join(homedir(), "config-videos"));
  });

  it("absolute path passes through unchanged from CLI flag", () => {
    const abs = "/absolute/path/to/videos";
    expect(resolveOutputBase({ cliFlag: abs })).toBe(abs);
  });

  it("empty string CLI flag falls through to env", () => {
    process.env.AUTO_SPEECH_OUTPUT_BASE = "/from-env";
    const result = resolveOutputBase({ cliFlag: "" });
    expect(result).toBe("/from-env");
  });

  it("returns default when config has no output_base", () => {
    const result = resolveOutputBase({ config: {} as any });
    expect(result).toBe(DEFAULT);
  });
});

// src/__tests__/voice/voxcpm.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// vi.mock() is hoisted above all imports by Vitest, so this mock is applied
// before the dynamic import below resolves voxcpm.js → undici. If a future
// refactor adds a TOP-LEVEL (non-dynamic) import of voxcpm elsewhere in the
// test file ABOVE this mock call, the mock won't apply and tests will hit
// the real service. Keep the dynamic import below to stay safe.
const mockFetch = vi.fn();
vi.mock("undici", () => ({
  Agent: class {
    constructor(_opts?: unknown) {}
  },
  fetch: mockFetch,
}));

const { callVoxCPMService, parseToChunks } = await import("../../voice/voxcpm.js");

const wavBytes = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
]); // "RIFF....WAVE" header stub

function mockOk(body: Uint8Array, headers: Record<string, string> = {}) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "x-audio-duration-sec": "4.480", ...headers }),
    arrayBuffer: async () => body.buffer,
  } as Response;
}

beforeEach(() => {
  mockFetch.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("callVoxCPMService", () => {
  it("POSTs text with defaults to the configured service URL", async () => {
    mockFetch.mockResolvedValue(mockOk(wavBytes));

    await callVoxCPMService("大家好，我是 Vin。", {
      serviceUrl: "http://127.0.0.1:8765",
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8765/synthesize");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body);
    expect(body.text).toBe("大家好，我是 Vin。");
    // denoise MUST default to false — it's the 20x speed win we benchmarked
    expect(body.denoise).toBe(false);
  });

  it("forwards opts (cfg_value, inference_timesteps, reference_wav_path)", async () => {
    mockFetch.mockResolvedValue(mockOk(wavBytes));

    await callVoxCPMService("測試", {
      serviceUrl: "http://127.0.0.1:8765",
      cfgValue: 2.5,
      inferenceTimesteps: 6,
      referenceWavPath: "/tmp/other.wav",
    });

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.cfg_value).toBe(2.5);
    expect(body.inference_timesteps).toBe(6);
    expect(body.reference_wav_path).toBe("/tmp/other.wav");
  });

  it("returns WAV buffer + duration parsed from X-Audio-Duration-Sec header", async () => {
    mockFetch.mockResolvedValue(mockOk(wavBytes, { "x-audio-duration-sec": "7.125" }));

    const result = await callVoxCPMService("測試", {
      serviceUrl: "http://127.0.0.1:8765",
    });

    expect(result.durationSec).toBe(7.125);
    expect(result.wavBuffer).toBeInstanceOf(Buffer);
    expect(result.wavBuffer.length).toBe(wavBytes.length);
  });

  it("throws on non-200 response with status + body in message", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers(),
      text: async () => "model load failed",
    } as Response);

    await expect(
      callVoxCPMService("測試", { serviceUrl: "http://127.0.0.1:8765" }),
    ).rejects.toThrow(/500.*model load failed/);
  });

  it("throws on network error", async () => {
    mockFetch.mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(
      callVoxCPMService("測試", { serviceUrl: "http://127.0.0.1:8765" }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });

  it("returns 0 duration when X-Audio-Duration-Sec header missing", async () => {
    // The client does NOT parse the WAV header itself — callers that need a
    // precise duration use ffprobe on the transcoded MP3 (see synthesize()).
    // The returned durationSec is a convenience/debug field only.
    const longerBuf = new Uint8Array(1000);
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(), // no duration header
      arrayBuffer: async () => longerBuf.buffer,
    } as Response);

    const result = await callVoxCPMService("測試", {
      serviceUrl: "http://127.0.0.1:8765",
    });
    expect(result.durationSec).toBe(0);
    expect(result.wavBuffer.length).toBe(1000);
  });
});

describe("parseToChunks", () => {
  it("returns a single speech chunk when no pause markers present", () => {
    const chunks = parseToChunks("這是一段完整的旁白，沒有任何停頓標記。");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toEqual({
      kind: "speech",
      text: "這是一段完整的旁白，沒有任何停頓標記。",
    });
  });

  it("splits at [pause] and inserts a short silence (0.2s)", () => {
    const chunks = parseToChunks("開場白。[pause]第二段開始。");
    expect(chunks).toEqual([
      { kind: "speech", text: "開場白。" },
      { kind: "silence", silence_sec: 0.2 },
      { kind: "speech", text: "第二段開始。" },
    ]);
  });

  it("uses 0.4s silence for [pause:long]", () => {
    const chunks = parseToChunks("第一段。[pause:long]第二段。");
    expect(chunks[1]).toEqual({ kind: "silence", silence_sec: 0.4 });
  });

  it("strips style markers (slow/fast/soft/warm/bright/awe/emphasis) before splitting", () => {
    const chunks = parseToChunks("[warm]大家好[/warm]。[pause][emphasis]重點在這[/emphasis]。");
    expect(chunks).toEqual([
      { kind: "speech", text: "大家好。" },
      { kind: "silence", silence_sec: 0.2 },
      { kind: "speech", text: "重點在這。" },
    ]);
  });

  it("returns an empty chunk array for text with only markers", () => {
    expect(parseToChunks("[slow][/slow]")).toEqual([]);
  });

  // Regression guard: auto-splitter inserts [pause:soft] to mean "chunk
  // boundary only, don't insert dramatic silence". Previous behavior treated
  // every chunk boundary the same as [pause] (0.2s silence) which made
  // long auto-split scenes sound like "fade out → silence → fade in" at
  // every internal join. [pause:soft] must produce a softbreak chunk (no
  // silence) so the concat step can crossfade instead.
  it("[pause:soft] produces a softbreak chunk (no silence)", () => {
    const chunks = parseToChunks("第一段。[pause:soft]第二段。");
    expect(chunks).toEqual([
      { kind: "speech", text: "第一段。" },
      { kind: "softbreak" },
      { kind: "speech", text: "第二段。" },
    ]);
    // Softbreak must NOT be a silence chunk — asserting both shape and absence
    // of a silence_sec so a future change can't silently regress.
    expect(chunks[1]).not.toHaveProperty("silence_sec");
  });

  it("distinguishes [pause] (0.2s silence) from [pause:soft] in the same narration", () => {
    const chunks = parseToChunks("A[pause]B[pause:soft]C[pause:long]D");
    expect(chunks).toEqual([
      { kind: "speech", text: "A" },
      { kind: "silence", silence_sec: 0.2 },
      { kind: "speech", text: "B" },
      { kind: "softbreak" },
      { kind: "speech", text: "C" },
      { kind: "silence", silence_sec: 0.4 },
      { kind: "speech", text: "D" },
    ]);
  });
});

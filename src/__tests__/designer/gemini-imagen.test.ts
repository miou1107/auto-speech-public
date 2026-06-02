// src/__tests__/designer/gemini-imagen.test.ts
import { describe, it, expect, vi } from "vitest";
import { generateImage } from "../../designer/gemini-imagen.js";

// Set a dummy API key so the env var check passes (actual API is mocked)
process.env.GEMINI_API_KEY = "test-api-key";

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    constructor() {}
    getGenerativeModel() {
      return {
        generateContent: vi.fn().mockResolvedValue({
          response: {
            candidates: [{
              content: {
                parts: [{ inlineData: { data: "base64imagedata", mimeType: "image/png" } }],
              },
            }],
          },
        }),
      };
    }
  },
}));

describe("generateImage", () => {
  it("generates an image from a prompt", async () => {
    const result = await generateImage("A cinematic shot of a Docker container", "/tmp/test-scene.png");
    expect(result).toBe("/tmp/test-scene.png");
  });
});

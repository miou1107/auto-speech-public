// src/designer/gemini-imagen.ts
import { GoogleGenerativeAI } from "@google/generative-ai";
import fs from "fs/promises";
import path from "path";

/**
 * Gemini image generation. Tries in order:
 *   1. imagen-4.0-generate-001 via :predict REST (best quality, needs paid tier
 *      OR the GEMINI_API_KEY's free quota — actually available on free per 2026).
 *   2. gemini-3.1-flash-image-preview via SDK :generateContent (fallback,
 *      slightly lower quality but proven on free tier).
 *
 * First model that produces image bytes wins; errors from each attempt are
 * concatenated only if ALL fail.
 */

async function tryImagen4(
  prompt: string,
  outputPath: string,
  apiKey: string,
): Promise<void> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict?key=${apiKey}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      instances: [{ prompt }],
      parameters: { sampleCount: 1, aspectRatio: "9:16" },
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Imagen 4 HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  const data = (await resp.json()) as {
    predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
  };
  const b64 = data.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) throw new Error("Imagen 4 returned no image bytes");
  const imageBuffer = Buffer.from(b64, "base64");
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, imageBuffer);
}

async function tryGeminiFlashImage(
  prompt: string,
  outputPath: string,
  apiKey: string,
): Promise<void> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: "gemini-3.1-flash-image-preview",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    generationConfig: { responseModalities: ["IMAGE"] } as any,
  });
  const result = await model.generateContent(prompt);
  const candidate = result.response.candidates?.[0];
  if (!candidate) throw new Error("no candidate");
  const part = candidate.content.parts.find(
    (p: { inlineData?: { data: string; mimeType: string } }) => p.inlineData,
  );
  if (!part || !part.inlineData) throw new Error("no inline image data in parts");
  const imageBuffer = Buffer.from(part.inlineData.data, "base64");
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, imageBuffer);
}

export async function generateImage(
  prompt: string,
  outputPath: string,
  negativePrompt?: string,
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }
  const fullPrompt = negativePrompt
    ? `${prompt}\n\nAvoid: ${negativePrompt}`
    : prompt;

  const errors: string[] = [];
  try {
    await tryImagen4(fullPrompt, outputPath, apiKey);
    return outputPath;
  } catch (err) {
    errors.push(`imagen-4.0: ${(err as Error).message}`);
  }
  try {
    await tryGeminiFlashImage(fullPrompt, outputPath, apiKey);
    return outputPath;
  } catch (err) {
    errors.push(`gemini-3.1-flash-image: ${(err as Error).message}`);
  }
  throw new Error(`All Gemini image models failed:\n  - ${errors.join("\n  - ")}`);
}

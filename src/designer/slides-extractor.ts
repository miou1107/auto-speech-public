// src/designer/slides-extractor.ts
import { google } from "googleapis";
import fs from "fs/promises";
import path from "path";
import https from "https";

export interface SlidesExtractionResult {
  images: Array<{ scene_number: number; path: string }>;
  notes: string[];
}

function extractPresentationId(url: string): string {
  // Handles formats:
  // https://docs.google.com/presentation/d/PRESENTATION_ID/...
  // https://docs.google.com/presentation/d/PRESENTATION_ID
  const match = url.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (!match) {
    throw new Error(`Could not extract presentation ID from URL: ${url}`);
  }
  return match[1];
}

async function downloadImage(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = require("fs").createWriteStream(destPath);
    https.get(url, (response) => {
      response.pipe(file);
      file.on("finish", () => {
        file.close();
        resolve();
      });
    }).on("error", (err) => {
      require("fs").unlink(destPath, () => {});
      reject(err);
    });
  });
}

export async function extractSlides(
  presentationUrl: string,
  outputDir: string
): Promise<SlidesExtractionResult> {
  const presentationId = extractPresentationId(presentationUrl);

  // Initialize Google Slides API with application default credentials
  const auth = new google.auth.GoogleAuth({
    scopes: [
      "https://www.googleapis.com/auth/presentations.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  });

  const slides = google.slides({ version: "v1", auth });
  const drive = google.drive({ version: "v3", auth });

  // Get presentation metadata
  const presentation = await slides.presentations.get({
    presentationId,
  });

  const slideList = presentation.data.slides ?? [];
  const scenesDir = path.join(outputDir, "scenes");
  await fs.mkdir(scenesDir, { recursive: true });

  const images: Array<{ scene_number: number; path: string }> = [];
  const notes: string[] = [];

  for (let i = 0; i < slideList.length; i++) {
    const slide = slideList[i];
    const sceneNumber = i + 1;
    const scenePadded = String(sceneNumber).padStart(2, "0");
    const imagePath = path.join(scenesDir, `scene_${scenePadded}.png`);

    // Get thumbnail at LARGE size (1600px)
    const thumbnailResponse = await slides.presentations.pages.getThumbnail({
      presentationId,
      pageObjectId: slide.objectId!,
      "thumbnailProperties.thumbnailSize": "LARGE",
    });

    const thumbnailUrl = thumbnailResponse.data.contentUrl;
    if (thumbnailUrl) {
      await downloadImage(thumbnailUrl, imagePath);
      images.push({ scene_number: sceneNumber, path: imagePath });
    }

    // Extract speaker notes
    const notesPage = slide.slideProperties?.notesPage;
    let noteText = "";
    if (notesPage?.pageElements) {
      for (const element of notesPage.pageElements) {
        const textRuns = element.shape?.text?.textElements ?? [];
        for (const textElement of textRuns) {
          if (textElement.textRun?.content) {
            noteText += textElement.textRun.content;
          }
        }
      }
    }
    notes.push(noteText.trim());
  }

  return { images, notes };
}

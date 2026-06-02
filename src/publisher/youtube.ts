import { google } from "googleapis";
import { createReadStream } from "fs";
import type { Manifest } from "../types.js";
import type { BrandKit } from "../brand/schema.js";
import { getYouTubeAuth } from "./oauth.js";
import { loadBrand, resolveBrandDir } from "../brand/loader.js";

export interface YouTubeMetadata {
  title: string;
  description: string;
  tags: string[];
  privacyStatus: string;
  categoryId: string;
  language: string;
  /**
   * Optional ISO timestamp. When set, the video uploads as `private` and
   * YouTube auto-publishes it publicly at this exact time. Overrides
   * privacyStatus (must be private for scheduled publishing).
   */
  publishAt?: string;
}

/**
 * Build a UTC Date for "today's date in `tz` + dayOffset, at local time HH:MM"
 * in the brand's timezone. Pure function.
 *
 * Strategy: format `base` in `tz` to get YYYY-MM-DD (treating it as the
 * "today" in tz), then construct `Date.UTC(yyyy, mm-1, dd+dayOffset, hh-tzOffset, mm)`.
 *
 * Currently only Asia/Taipei (UTC+8, no DST) is supported via constant offset.
 * Other tz names throw — extend with proper offset detection if/when needed.
 */
function buildSlotInTz(
  base: Date,
  dayOffset: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  if (tz !== "Asia/Taipei") {
    throw new Error(
      `[publish] Only Asia/Taipei timezone is supported (got "${tz}"). ` +
      `Extend buildSlotInTz() to add others.`,
    );
  }
  // Parse "today's date in tz" via Intl en-CA (ISO YYYY-MM-DD format).
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [yyyy, mm, dd] = fmt.format(base).split("-").map(Number);
  // Asia/Taipei = UTC+8. Local hour → UTC = hour - 8. Date.UTC normalizes
  // negative hours (e.g. 07:00 Taipei → UTC -1 → rolls back to previous day 23:00).
  return new Date(Date.UTC(yyyy, mm - 1, dd + dayOffset, hour - 8, minute, 0));
}

/**
 * Get the slot HH:MM string for a candidate UTC date. If `weekly_slots` is
 * configured, looks up by weekday in the brand timezone (Mon=0 .. Sun=6).
 * Otherwise returns `daily_slot`. Returns null when weekly_slots[weekday]
 * is null (don't publish that day).
 */
function getSlotForDay(
  candidate: Date,
  tz: string,
  dailySlot: string,
  weeklySlots: ReadonlyArray<string | null> | undefined,
): string | null {
  if (!weeklySlots) return dailySlot;
  // Get weekday in tz (en-US → "Mon" .. "Sun"). Map to 0..6 (Mon=0).
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
  }).format(candidate);
  const map: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  const idx = map[wd] ?? 0;
  return weeklySlots[idx] ?? null;
}

/**
 * Return the next publish slot strictly after `after`, based on brand schedule.
 * Backward-compat: if brand omitted, falls back to the legacy 19:45 Asia/Taipei.
 *
 * Walks day-by-day for up to 14 days (handles weekly_slots with mostly nulls).
 */
export function nextSlotAfter(after: Date, brand?: BrandKit | null): Date {
  const schedule = brand?.publish?.schedule;
  const dailySlot = schedule?.daily_slot ?? "19:45";
  const weeklySlots = schedule?.weekly_slots;
  const tz = schedule?.timezone ?? "Asia/Taipei";

  // Look up to 14 days ahead — enough for weekly_slots with up to 6 null days.
  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    // Build a tentative slot for this day (using daily_slot as placeholder
    // to construct the candidate date; we re-fetch the real slot for that
    // weekday below).
    const tentative = buildSlotInTz(after, dayOffset, 0, 0, tz);
    const slotStr = getSlotForDay(tentative, tz, dailySlot, weeklySlots);
    if (!slotStr) continue; // weekly null → skip this day
    const [h, m] = slotStr.split(":").map(Number);
    const slot = buildSlotInTz(after, dayOffset, h, m, tz);
    if (slot.getTime() > after.getTime()) return slot;
  }
  throw new Error(
    "[publish] Failed to find a publish slot within 14 days. " +
    "Check brand.publish.schedule.weekly_slots — at least one day must be non-null.",
  );
}

/**
 * Scan the channel's own uploads for already-scheduled private videos, find
 * the latest publishAt, then return the next 19:45 Taipei slot strictly
 * after that. If no scheduled videos exist, returns the next slot from now.
 * Used by `publish-youtube --auto-schedule` to drip-publish 1 video / day.
 */
export async function findNextScheduleSlot(
  now: Date = new Date(),
  brand?: BrandKit | null,
): Promise<Date> {
  const resolvedBrand = brand !== undefined
    ? brand
    : await loadBrand(resolveBrandDir()).catch(() => null);

  const auth = await getYouTubeAuth();
  const youtube = google.youtube({ version: "v3", auth });

  const channels = await youtube.channels.list({
    part: ["contentDetails"],
    mine: true,
  });
  const uploadsId =
    channels.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsId) return nextSlotAfter(now, resolvedBrand);

  const playlist = await youtube.playlistItems.list({
    part: ["contentDetails"],
    playlistId: uploadsId,
    maxResults: 50,
  });
  const videoIds = (playlist.data.items ?? [])
    .map((i) => i.contentDetails?.videoId)
    .filter((v): v is string => Boolean(v));
  if (videoIds.length === 0) return nextSlotAfter(now, resolvedBrand);

  const videos = await youtube.videos.list({
    part: ["status"],
    id: videoIds,
  });
  let latest = 0;
  for (const v of videos.data.items ?? []) {
    if (v.status?.privacyStatus !== "private") continue;
    const pub = v.status.publishAt ? Date.parse(v.status.publishAt) : 0;
    if (pub > now.getTime() && pub > latest) latest = pub;
  }
  return latest === 0
    ? nextSlotAfter(now, resolvedBrand)
    : nextSlotAfter(new Date(latest), resolvedBrand);
}

/**
 * Format seconds as M:SS for YouTube chapter markers.
 * YouTube requires integer seconds (no decimals) and ≥10s between chapters.
 */
function formatTimestamp(totalSec: number): string {
  const floored = Math.floor(totalSec);
  const minutes = Math.floor(floored / 60);
  const seconds = floored % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export async function buildYouTubeMetadata(
  manifest: Manifest,
  sceneNames: string[],
  privacy: string,
  category: string,
  /** Optional brand override — for tests + programmatic callers. Falls back to
   *  `loadBrand(resolveBrandDir())` when omitted. */
  brandOverride?: BrandKit | null,
): Promise<YouTubeMetadata> {
  const brand = brandOverride !== undefined
    ? brandOverride
    : await loadBrand(resolveBrandDir()).catch(() => null);

  // Chapter timestamps must align with the actual video timeline:
  //   Hook → Intro → Scenes... → Outro
  // (each enabled flag respected; hook duration probed from manifest.)
  const chapters: string[] = [];
  let elapsed = 0;

  const hookDur = manifest.hook_audio_path && manifest.hook_duration_sec
    ? manifest.hook_duration_sec : 0;
  const introDur = brand?.intro.enabled ? (brand.intro.duration ?? 0) : 0;
  const outroDur = brand?.outro.enabled ? (brand.outro.duration ?? 0) : 0;

  // Hook + Intro merge into one "0:00 開場" chapter — viewers want to jump
  // to main content, not subdivide the lead-in.
  if (hookDur > 0 || introDur > 0) {
    chapters.push(`${formatTimestamp(elapsed)} 開場`);
    elapsed += hookDur + introDur;
  }

  for (let i = 0; i < manifest.scenes.length; i++) {
    const scene = manifest.scenes[i];
    const name = sceneNames[i] ?? `Scene ${scene.scene_number}`;
    chapters.push(`${formatTimestamp(elapsed)} ${name}`);
    elapsed += scene.duration_sec;
  }

  if (outroDur > 0) {
    chapters.push(`${formatTimestamp(elapsed)} 結尾`);
  }

  const chaptersText = chapters.join("\n");

  // Build credits block from brand: music credit goes here if set
  const creditLines: string[] = [];
  if (brand?.background_music?.credit) {
    creditLines.push("─────────");
    creditLines.push("🎵 Music");
    creditLines.push(brand.background_music.credit);
    creditLines.push("─────────");
  }
  const creditsBlock = creditLines.length ? `\n\n${creditLines.join("\n")}` : "";

  const description = (manifest.description
    ? `${manifest.description}\n\n${chaptersText}`
    : chaptersText) + creditsBlock;

  return {
    title: manifest.title,
    description,
    tags: manifest.tags,
    privacyStatus: privacy,
    categoryId: category,
    language: manifest.language,
  };
}

export async function uploadToYouTube(
  videoPath: string,
  meta: YouTubeMetadata,
  srtPath?: string,
  /** Optional path to a 1920×1080 PNG; uploaded as the video's thumbnail when present. */
  thumbnailPath?: string,
): Promise<string> {
  // Use OAuth (user-authenticated) — service accounts can't upload to YouTube
  const auth = await getYouTubeAuth();
  const youtube = google.youtube({ version: "v3", auth });

  const uploadResponse = await youtube.videos.insert({
    part: ["snippet", "status"],
    requestBody: {
      snippet: {
        title: meta.title,
        description: meta.description,
        tags: meta.tags,
        categoryId: meta.categoryId,
        defaultLanguage: meta.language,
      },
      status: meta.publishAt
        ? {
            // YouTube requires private + publishAt for scheduled publishing.
            privacyStatus: "private",
            publishAt: meta.publishAt,
            // COPPA: 非兒童專屬。不設的話 YouTube 會把影片標記為「需要聲明」
            // 狀態並停用部分功能（個人化廣告、留言等）。
            selfDeclaredMadeForKids: false,
          }
        : {
            privacyStatus: meta.privacyStatus,
            selfDeclaredMadeForKids: false,
          },
    },
    media: {
      body: createReadStream(videoPath),
    },
  });

  const videoId = uploadResponse.data.id;
  if (!videoId) {
    throw new Error("YouTube upload failed: no videoId returned");
  }

  if (srtPath) {
    await youtube.captions.insert({
      part: ["snippet"],
      requestBody: {
        snippet: {
          videoId,
          language: meta.language,
          name: "Auto-generated",
        },
      },
      media: {
        body: createReadStream(srtPath),
      },
    });
  }

  if (thumbnailPath) {
    try {
      await youtube.thumbnails.set({
        videoId,
        media: { body: createReadStream(thumbnailPath) },
      });
      console.log(`[publish-youtube] thumbnail uploaded: ${thumbnailPath}`);
    } catch (err) {
      // Thumbnail upload requires YouTube account verification. Failure is
      // non-fatal — video upload itself already succeeded.
      console.warn(
        `[publish-youtube] thumbnail upload failed (video itself OK): ${(err as Error).message}`,
      );
    }
  }

  return videoId;
}

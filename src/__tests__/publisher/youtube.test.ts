import { describe, it, expect } from "vitest";
import {
  buildYouTubeMetadata,
  nextSlotAfter,
} from "../../publisher/youtube.js";
import type { Manifest } from "../../types.js";

describe("buildYouTubeMetadata", () => {
  // Pass brand: null to disable hook/intro/outro chapters and get the simple
  // "scenes-only" chapter list (the pre-hook behavior).
  it("builds metadata with chapters (brand=null → scenes only)", async () => {
    const manifest: Manifest = {
      title: "Docker Tutorial",
      description: "Learn Docker",
      tags: ["docker"],
      language: "zh-TW",
      brand: "default",
      scenes: [
        { scene_number: 1, image_path: "", audio_path: null, timing_path: null, karaoke_path: null, duration_sec: 5 },
        { scene_number: 2, image_path: "", audio_path: null, timing_path: null, karaoke_path: null, duration_sec: 30 },
        { scene_number: 3, image_path: "", audio_path: null, timing_path: null, karaoke_path: null, duration_sec: 20 },
      ],
      output_dir: "/output",
    };
    const sceneNames = ["Introduction", "What is Docker?", "Summary"];
    const meta = await buildYouTubeMetadata(manifest, sceneNames, "unlisted", "27", null);
    expect(meta.title).toBe("Docker Tutorial");
    expect(meta.description).toContain("0:00 Introduction");
    expect(meta.description).toContain("0:05 What is Docker?");
    expect(meta.description).toContain("0:35 Summary");
    expect(meta.privacyStatus).toBe("unlisted");
  });

  it("prepends 開場 chapter + appends 結尾 chapter when intro/outro enabled", async () => {
    const manifest: Manifest = {
      title: "Test", description: "", tags: [], language: "zh-TW", brand: "default",
      scenes: [
        { scene_number: 1, image_path: "", audio_path: null, timing_path: null, karaoke_path: null, duration_sec: 10 },
        { scene_number: 2, image_path: "", audio_path: null, timing_path: null, karaoke_path: null, duration_sec: 20 },
      ],
      output_dir: "/output",
      hook_audio_path: "/audio/hook.mp3",
      hook_duration_sec: 21,
    };
    const brand = {
      name: "test",
      intro: { enabled: true, duration: 6, style: "minimal" },
      outro: { enabled: true, duration: 15, style: "minimal", subscribe_text: "", social_links: [] },
      hook: { enabled: true, duration: 25, cut_interval: 1.8, threat_level: "moderate" as const },
      background_music: {},
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const meta = await buildYouTubeMetadata(manifest, ["Scene A", "Scene B"], "unlisted", "27", brand);
    // 開場 spans 0..27s (hook 21 + intro 6)
    expect(meta.description).toContain("0:00 開場");
    // Scene A starts at 0:27
    expect(meta.description).toContain("0:27 Scene A");
    // Scene B starts at 0:37
    expect(meta.description).toContain("0:37 Scene B");
    // 結尾 starts at 0:57 (after scene B's 20s)
    expect(meta.description).toContain("0:57 結尾");
  });
});

describe("nextSlotAfter — 算下一個 19:45 (Asia/Taipei) slot", () => {
  // Asia/Taipei is UTC+8 (no DST). 19:45 Taipei = 11:45 UTC.

  it("returns same-day 11:45 UTC when given an earlier UTC time", () => {
    // 06:00 UTC = 14:00 Taipei — slot is still ahead today
    const after = new Date("2026-05-13T06:00:00Z");
    const slot = nextSlotAfter(after);
    expect(slot.toISOString()).toBe("2026-05-13T11:45:00.000Z");
  });

  it("returns next-day 11:45 UTC when given a later UTC time", () => {
    // 14:00 UTC = 22:00 Taipei — past 19:45 today, jump to tomorrow
    const after = new Date("2026-05-13T14:00:00Z");
    const slot = nextSlotAfter(after);
    expect(slot.toISOString()).toBe("2026-05-14T11:45:00.000Z");
  });

  it("returns next-day slot when given exactly 11:45 UTC (edge: strict after)", () => {
    const after = new Date("2026-05-13T11:45:00Z");
    const slot = nextSlotAfter(after);
    expect(slot.toISOString()).toBe("2026-05-14T11:45:00.000Z");
  });

  it("handles crossing month boundary", () => {
    const after = new Date("2026-05-31T20:00:00Z");
    const slot = nextSlotAfter(after);
    expect(slot.toISOString()).toBe("2026-06-01T11:45:00.000Z");
  });
});

describe("nextSlotAfter — brand-driven schedule (publish.schedule.daily_slot)", () => {
  const makeBrand = (slot: string, weekly?: (string | null)[]) => ({
    publish: {
      schedule: {
        daily_slot: slot,
        timezone: "Asia/Taipei",
        ...(weekly ? { weekly_slots: weekly } : {}),
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);

  it("07:00 Taipei = 23:00 UTC previous day (next-day slot when given midday UTC)", () => {
    // 03:00 UTC May 20 = 11:00 Taipei May 20 → next 07:00 is May 21
    // 07:00 Taipei May 21 = 23:00 UTC May 20
    const after = new Date("2026-05-20T03:00:00Z");
    const slot = nextSlotAfter(after, makeBrand("07:00"));
    expect(slot.toISOString()).toBe("2026-05-20T23:00:00.000Z");
  });

  it("21:30 Taipei = 13:30 UTC same day (slot still ahead today)", () => {
    const after = new Date("2026-05-20T06:00:00Z");  // 14:00 Taipei
    const slot = nextSlotAfter(after, makeBrand("21:30"));
    expect(slot.toISOString()).toBe("2026-05-20T13:30:00.000Z");
  });

  it("weekly_slots: skips null days", () => {
    // 2026-05-20 is Wednesday. weekly_slots[0]=Mon … [6]=Sun.
    // Set Wed=null Thu=null Fri="07:00" → from Wed should land on Fri 07:00.
    const weekly = ["07:00", "07:00", null, null, "07:00", null, null];
    const after = new Date("2026-05-20T06:00:00Z");  // Wed 14:00 Taipei
    const slot = nextSlotAfter(after, makeBrand("19:45", weekly));
    // Fri 2026-05-22 07:00 Taipei = Thu 2026-05-21 23:00 UTC
    expect(slot.toISOString()).toBe("2026-05-21T23:00:00.000Z");
  });

  it("throws when all 7 weekly_slots are null (no valid day)", () => {
    const weekly = [null, null, null, null, null, null, null];
    expect(() => nextSlotAfter(new Date(), makeBrand("19:45", weekly)))
      .toThrow(/Failed to find a publish slot/);
  });

  it("backward-compat: omitting brand uses legacy 19:45 Taipei", () => {
    const after = new Date("2026-05-13T06:00:00Z");
    const slot = nextSlotAfter(after);
    expect(slot.toISOString()).toBe("2026-05-13T11:45:00.000Z");
  });
});

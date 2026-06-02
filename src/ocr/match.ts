/**
 * Match karaoke subtitle segments to detected diagram regions.
 *
 * For each segment:
 *   1. Combine segment.text + segment.highlights keywords
 *   2. Score each region by keyword-overlap (Chinese substring match)
 *   3. Pick the best-scoring region (above threshold)
 *   4. Annotate segment with active_region_id
 */
import type { KaraokeSegment, DiagramRegion } from "../types.js";

/** Count how much a region's label appears in the segment text. */
function matchScore(
  segmentText: string,
  highlights: string[],
  region: DiagramRegion,
): number {
  const label = region.label;
  let score = 0;

  // Strong: label appears verbatim in text
  if (segmentText.includes(label)) score += 10;

  // Medium: label appears in a keyword highlight
  for (const h of highlights) {
    if (h.length < 2) continue;
    if (label.includes(h) || h.includes(label)) score += 5;
  }

  // Weak: Chinese substring overlap (for longer labels)
  if (label.length >= 2 && score === 0) {
    // Sliding 2-char substrings
    for (let i = 0; i <= label.length - 2; i++) {
      const gram = label.slice(i, i + 2);
      if (segmentText.includes(gram)) score += 1;
    }
  }

  // Confidence weight: prefer higher-conf OCR matches
  if (region.confidence) score *= 0.5 + (region.confidence / 100);

  return score;
}

export function matchSegmentsToRegions(
  segments: KaraokeSegment[],
  regions: DiagramRegion[],
  opts: { minScore?: number } = {},
): void {
  const minScore = opts.minScore ?? 3;
  for (const seg of segments) {
    let best: { region: DiagramRegion; score: number } | null = null;
    for (const r of regions) {
      const score = matchScore(seg.text, seg.highlights ?? [], r);
      if (score >= minScore && (!best || score > best.score)) {
        best = { region: r, score };
      }
    }
    if (best) {
      seg.active_region_id = best.region.id;
    }
  }
}

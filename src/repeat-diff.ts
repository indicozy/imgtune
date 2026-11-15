// Repeat comparison: two scan runs of the same URLs, page by page. A run's wasted total per page is the image part
// (exact + est., the arithmetic of pageNumbers), the video part (the saveable bytes per view, as videoTotalsLine sums
// them over each file once) and the resources part (the saved bytes of the resource findings). Pure functions: no files.
import type { PageResult } from "./remote.js";
import { onePerFile, videoSavingOf } from "./hints.js";

/** One page of one run: its wasted total per view and its three parts, and the set of image URLs it loads. */
export interface PageSummary {
  url: string;
  total: number;
  image: number;
  video: number;
  resources: number;
  imageUrls: string[];
  /** The page's image URL set hash (see imageUrlSetHashOf), when the page JSON has one. */
  imageUrlSetHash?: string;
}

/** Bytes per view of one part, in run A, run B and their absolute difference. */
export interface PartDiff {
  a: number;
  b: number;
  diff: number;
}

/** One page present in both runs. `relDiff` is the absolute difference as a percentage of the larger total (0 when both are 0). */
export interface PageDiff {
  url: string;
  total: PartDiff;
  image: PartDiff;
  video: PartDiff;
  resources: PartDiff;
  relDiff: number;
  /** The set of image URLs differs between the runs: the page is served differently, so its difference is not a repeat error. */
  variant: boolean;
}

export interface RepeatReport {
  pages: PageDiff[];
  onlyInA: string[];
  onlyInB: string[];
  summary: {
    /** Pages present in both runs. */
    pages: number;
    /** Pages whose wasted totals are equal. */
    exactRepeats: number;
    /** The 90th percentile of relDiff over the pages that are not variants (interpolated); null when there is none. */
    p90RelativeDiff: number | null;
    /** Pages flagged page-variant. */
    variants: number;
  };
}

const sum = (values: number[]): number => values.reduce((total, v) => total + v, 0);

/**
 * The summary of one page JSON as scan --out wrote it. The image part is meanImageBytes x exactEstPct / 100 (the same
 * arithmetic as siteNumbers); the video part is the saveable bytes per view of each file; the resources part is the sum of
 * savedBytes. A page without a measurement has zero parts.
 */
export function summarizePage(page: PageResult): PageSummary {
  const measured = page.page;
  const image = measured === undefined ? 0 : (measured.meanImageBytes * measured.exactEstPct) / 100;
  const video = sum(onePerFile(page.videos ?? []).map((v) => videoSavingOf(v).view));
  const resources = sum((page.resources ?? []).map((r) => r.savedBytes));
  // The <img> URLs only: the hash (imageUrlSetHashOf) leaves out CSS background layers, so the fallback does too.
  const imageUrls = [
    ...new Set((page.images ?? []).filter((img) => img.kind !== "css-background").map((img) => img.current.src).filter((src): src is string => typeof src === "string")),
  ].sort();
  return {
    url: page.url,
    total: image + video + resources,
    image,
    video,
    resources,
    imageUrls,
    ...(page.imageUrlSetHash !== undefined ? { imageUrlSetHash: page.imageUrlSetHash } : {}),
  };
}

/** The 90th percentile, linearly interpolated between the two values around its rank (as check-report does). */
function p90(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = 0.9 * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

const partOf = (a: number, b: number): PartDiff => ({ a, b, diff: Math.abs(b - a) });

/** Compares two runs, matching pages by URL. Pages in one run only are listed apart and are not compared. */
export function compareRuns(a: PageSummary[], b: PageSummary[]): RepeatReport {
  const inB = new Map(b.map((p) => [p.url, p]));
  const urlsA = new Set(a.map((p) => p.url));
  const pages: PageDiff[] = [];
  for (const pa of a) {
    const pb = inB.get(pa.url);
    if (pb === undefined) continue;
    const total = partOf(pa.total, pb.total);
    const larger = Math.max(pa.total, pb.total);
    // The hashes decide when both pages have one; otherwise the two sorted URL lists are compared.
    const variant =
      pa.imageUrlSetHash !== undefined && pb.imageUrlSetHash !== undefined
        ? pa.imageUrlSetHash !== pb.imageUrlSetHash
        : pa.imageUrls.join("\n") !== pb.imageUrls.join("\n");
    pages.push({
      url: pa.url,
      total,
      image: partOf(pa.image, pb.image),
      video: partOf(pa.video, pb.video),
      resources: partOf(pa.resources, pb.resources),
      relDiff: larger > 0 ? (total.diff / larger) * 100 : 0,
      variant,
    });
  }
  const onlyInA = a.filter((p) => !inB.has(p.url)).map((p) => p.url);
  const onlyInB = b.filter((p) => !urlsA.has(p.url)).map((p) => p.url);
  return {
    pages,
    onlyInA,
    onlyInB,
    summary: {
      pages: pages.length,
      exactRepeats: pages.filter((p) => p.total.diff === 0).length,
      p90RelativeDiff: p90(pages.filter((p) => !p.variant).map((p) => p.relDiff)),
      variants: pages.filter((p) => p.variant).length,
    },
  };
}

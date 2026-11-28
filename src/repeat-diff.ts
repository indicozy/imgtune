// Repeat comparison: two scan runs of the same URLs, page by page. A run's wasted total per page is the image part
// (exact + est., the arithmetic of pageNumbers), the video part (the saveable bytes per view, as videoTotalsLine sums
// them over each file once) and the resources part (the saved bytes of the resource findings). Pure functions: no files.
import type { PageResult } from "./remote.js";
import { onePerFile, videoSavingOf } from "./hints.js";
import { isOncePerSite } from "./resources/report.js";

/**
 * A time-limited asset of a page: a video file or an animated image whose encode the scan's time limit stopped
 * (notEncoded "time-limit"). The time limit depends on the machine's speed, so it can hit one run and not the other.
 */
export interface TimeLimitedAsset {
  kind: "video" | "image";
  url: string;
}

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
  /** Per video file of the page (see onePerFile), by URL: its saveable bytes per view. Absent when the summary is made by hand. */
  videoFileViews?: Record<string, number>;
  /** The page's time-limited assets in this run (see TimeLimitedAsset). Absent when the summary is made by hand. */
  timeLimited?: TimeLimitedAsset[];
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
  /** The time-limited assets of the page, in either run (union, each once). */
  timeLimited: TimeLimitedAsset[];
  /** Video files of the page whose saving was left out of both totals (a time limit in either run). */
  timeLimitedCut: number;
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
    /** Pages with at least one time-limited asset (listed under timeLimitedList; their totals are cut, see compareRuns). */
    timeLimited: number;
    /** Time-limited assets listed over the pages, videos and animated images alike. */
    timeLimitedAssets: number;
    /** Video files whose saving was left out of both totals of their page. Animated images have no saving in the totals, so none is cut for them. */
    timeLimitedCut: number;
    /** The pages with time-limited assets, with the assets' URLs. */
    timeLimitedList: { url: string; assets: TimeLimitedAsset[] }[];
  };
}

const sum = (values: number[]): number => values.reduce((total, v) => total + v, 0);

const assetKey = (asset: TimeLimitedAsset): string => `${asset.kind}\n${asset.url}`;

/** The assets without repeats, sorted by kind and URL. */
function uniqueAssets(list: TimeLimitedAsset[]): TimeLimitedAsset[] {
  const byKey = new Map(list.map((asset) => [assetKey(asset), asset]));
  return [...byKey.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([, asset]) => asset);
}

/**
 * The summary of one page JSON as scan --out wrote it. The image part is meanImageBytes x exactEstPct / 100 (the same
 * arithmetic as siteNumbers); the video part is the saveable bytes per view of each file; the resources part is the sum of
 * savedBytes. A page without a measurement has zero parts. A file is time-limited when any of its records is (checked
 * before onePerFile keeps one record per file); an image is time-limited when its animated encode is.
 */
export function summarizePage(page: PageResult): PageSummary {
  const measured = page.page;
  const image = measured === undefined ? 0 : (measured.meanImageBytes * measured.exactEstPct) / 100;
  const videoFiles = onePerFile(page.videos ?? []);
  const videoFileViews: Record<string, number> = {};
  for (const v of videoFiles) videoFileViews[v.src] = videoSavingOf(v).view;
  const video = sum(videoFiles.map((v) => videoSavingOf(v).view));
  // Favicons are per first visit (resources/report.ts), so they are not in the per-view resource sum.
  const resources = sum((page.resources ?? []).filter((r) => !isOncePerSite(r)).map((r) => r.savedBytes));
  // The <img> URLs only: the hash (imageUrlSetHashOf) leaves out CSS background layers, so the fallback does too.
  const imageUrls = [
    ...new Set((page.images ?? []).filter((img) => img.kind !== "css-background").map((img) => img.current.src).filter((src): src is string => typeof src === "string")),
  ].sort();
  const timeLimited = uniqueAssets([
    ...(page.videos ?? []).filter((v) => v.notEncoded === "time-limit").map((v): TimeLimitedAsset => ({ kind: "video", url: v.src })),
    ...(page.images ?? []).flatMap((img): TimeLimitedAsset[] => {
      const src = img.current.src;
      return img.fix?.animated?.notEncoded === "time-limit" && typeof src === "string" ? [{ kind: "image", url: src }] : [];
    }),
  ]);
  return {
    url: page.url,
    total: image + video + resources,
    image,
    video,
    resources,
    imageUrls,
    ...(page.imageUrlSetHash !== undefined ? { imageUrlSetHash: page.imageUrlSetHash } : {}),
    videoFileViews,
    timeLimited,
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

/**
 * The video part of one run with the cut files left out. Without a cut the page's own video total is kept. With a cut the
 * kept files are re-summed in URL order, so two runs with the same kept files give the same bytes (no float residue).
 */
function videoPartOf(p: PageSummary, cut: Set<string>): number {
  if (p.videoFileViews === undefined || cut.size === 0) return p.video;
  const views = p.videoFileViews;
  return sum(
    Object.keys(views)
      .filter((url) => !cut.has(url))
      .sort()
      .map((url) => views[url]),
  );
}

/**
 * Compares two runs, matching pages by URL. Pages in one run only are listed apart and are not compared. A time-limited
 * video file (in either run) has its saving left out of both runs' video parts for that page, so a time limit cannot read
 * as a mismatch; the page is still compared and listed under timeLimitedList. Images are listed the same way, but their
 * animated encodes are not in the totals, so nothing is cut for them.
 */
export function compareRuns(a: PageSummary[], b: PageSummary[]): RepeatReport {
  const inB = new Map(b.map((p) => [p.url, p]));
  const urlsA = new Set(a.map((p) => p.url));
  const pages: PageDiff[] = [];
  for (const pa of a) {
    const pb = inB.get(pa.url);
    if (pb === undefined) continue;
    const timeLimited = uniqueAssets([...(pa.timeLimited ?? []), ...(pb.timeLimited ?? [])]);
    const cut = new Set(timeLimited.filter((asset) => asset.kind === "video").map((asset) => asset.url));
    const videoA = videoPartOf(pa, cut);
    const videoB = videoPartOf(pb, cut);
    const totalA = pa.image + videoA + pa.resources;
    const totalB = pb.image + videoB + pb.resources;
    const total = partOf(totalA, totalB);
    const larger = Math.max(totalA, totalB);
    // The hashes decide when both pages have one; otherwise the two sorted URL lists are compared.
    const variant =
      pa.imageUrlSetHash !== undefined && pb.imageUrlSetHash !== undefined
        ? pa.imageUrlSetHash !== pb.imageUrlSetHash
        : pa.imageUrls.join("\n") !== pb.imageUrls.join("\n");
    const hasView = (p: PageSummary, url: string): boolean => p.videoFileViews !== undefined && url in p.videoFileViews;
    pages.push({
      url: pa.url,
      total,
      image: partOf(pa.image, pb.image),
      video: partOf(videoA, videoB),
      resources: partOf(pa.resources, pb.resources),
      relDiff: larger > 0 ? (total.diff / larger) * 100 : 0,
      variant,
      timeLimited,
      timeLimitedCut: [...cut].filter((url) => hasView(pa, url) || hasView(pb, url)).length,
    });
  }
  const onlyInA = a.filter((p) => !inB.has(p.url)).map((p) => p.url);
  const onlyInB = b.filter((p) => !urlsA.has(p.url)).map((p) => p.url);
  const limitedPages = pages.filter((p) => p.timeLimited.length > 0);
  return {
    pages,
    onlyInA,
    onlyInB,
    summary: {
      pages: pages.length,
      exactRepeats: pages.filter((p) => p.total.diff === 0).length,
      p90RelativeDiff: p90(pages.filter((p) => !p.variant).map((p) => p.relDiff)),
      variants: pages.filter((p) => p.variant).length,
      timeLimited: limitedPages.length,
      timeLimitedAssets: sum(limitedPages.map((p) => p.timeLimited.length)),
      timeLimitedCut: sum(pages.map((p) => p.timeLimitedCut)),
      timeLimitedList: limitedPages.map((p) => ({ url: p.url, assets: p.timeLimited })),
    },
  };
}

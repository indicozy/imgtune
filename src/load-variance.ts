// `imgtune run` re-checks the outlier pages of the survey once more, and marks the pages whose image weight changes between
// two loads (a banner that shows on some loads and not on others). The survey loads each page once, so one such page moves
// the site mean without anyone seeing why. The marked page keeps its first load's numbers; the summary leaves it out of the
// route-type ranking and the site mean. Pure: the scan itself is in run.ts.
import type { PageNumbers, PageResult } from "./remote.js";

/** The most pages re-checked in one run, largest first. */
export const RECHECK_CAP = 20;
/** A page of a route type with at least this many measured pages is an outlier above RECHECK_FACTOR x the type's median. */
export const RECHECK_MIN_TYPE_PAGES = 3;
export const RECHECK_FACTOR = 2;
/** A page where one image is at least this share of its image bytes (in one viewport) and at least RECHECK_IMAGE_MIN_BYTES. */
export const RECHECK_IMAGE_SHARE = 0.5;
export const RECHECK_IMAGE_MIN_BYTES = 500 * 1024;
/** Two loads whose image bytes differ by more than this share of the larger one are marked as varying. */
export const VARY_SHARE = 0.2;
/** The most image URLs a mark names. */
export const VARY_IMAGES_MAX = 5;

/** A page whose image weight changed between two loads: the bytes per view of each load, and the images in one load only. */
export interface VariesBetweenLoads {
  loads: [number, number];
  images: string[];
}

/** A survey page measured with its numbers (status ok). */
type Measured = PageResult & { page: PageNumbers };
function measured(result: PageResult): result is Measured {
  return result.status === "ok" && result.page !== undefined;
}

/** The median of a non-empty list of numbers. */
export function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Whether one image is most of a viewport's image bytes: at least RECHECK_IMAGE_SHARE of them and RECHECK_IMAGE_MIN_BYTES. */
function singleImageDominates(result: PageResult): boolean {
  return Object.values(result.perViewport).some((view) => {
    const largest = Math.max(0, ...view.images.map((image) => image.bytes));
    return view.imageBytes > 0 && largest >= view.imageBytes * RECHECK_IMAGE_SHARE && largest >= RECHECK_IMAGE_MIN_BYTES;
  });
}

/**
 * The pages to re-check: measured pages above RECHECK_FACTOR x the median of their route type (a type with at least
 * RECHECK_MIN_TYPE_PAGES measured pages), and any page where one image dominates. Largest image bytes per view first, at most
 * RECHECK_CAP. Empty when there is none.
 */
export function recheckUrls(results: PageResult[], typeOf: (url: string) => string): string[] {
  const ok = results.filter(measured);
  const byType = new Map<string, Measured[]>();
  for (const result of ok) byType.set(typeOf(result.url), [...(byType.get(typeOf(result.url)) ?? []), result]);
  const outliers = new Set<string>();
  for (const pages of byType.values()) {
    if (pages.length < RECHECK_MIN_TYPE_PAGES) continue;
    const median = medianOf(pages.map((p) => p.page.meanImageBytes));
    for (const page of pages) if (page.page.meanImageBytes > RECHECK_FACTOR * median) outliers.add(page.url);
  }
  for (const page of ok) if (singleImageDominates(page)) outliers.add(page.url);
  const bytesOf = new Map(ok.map((p) => [p.url, p.page.meanImageBytes]));
  return [...outliers].sort((a, b) => (bytesOf.get(b) ?? 0) - (bytesOf.get(a) ?? 0) || a.localeCompare(b)).slice(0, RECHECK_CAP);
}

/** The image URLs of a page, with the largest bytes each has in any viewport. */
function imageBytesOf(result: PageResult): Map<string, number> {
  const bytes = new Map<string, number>();
  for (const view of Object.values(result.perViewport)) {
    for (const image of view.images) bytes.set(image.url, Math.max(bytes.get(image.url) ?? 0, image.bytes));
  }
  return bytes;
}

/**
 * The mark of a page measured twice: null when the two loads' image bytes per view differ by no more than VARY_SHARE of the
 * larger one, or when the second load did not measure. Otherwise the two bytes per view and the images that appear in one load
 * only (the largest first, at most VARY_IMAGES_MAX).
 */
export function variesBetweenLoads(first: PageResult, second: PageResult): VariesBetweenLoads | null {
  if (!measured(first) || !measured(second)) return null;
  const a = first.page.meanImageBytes;
  const b = second.page.meanImageBytes;
  const larger = Math.max(a, b);
  if (larger <= 0 || Math.abs(a - b) <= VARY_SHARE * larger) return null;
  const inFirst = imageBytesOf(first);
  const inSecond = imageBytesOf(second);
  const oneLoadOnly = [...new Set([...inFirst.keys(), ...inSecond.keys()])].filter((url) => inFirst.has(url) !== inSecond.has(url));
  const bytesOf = (url: string) => Math.max(inFirst.get(url) ?? 0, inSecond.get(url) ?? 0);
  oneLoadOnly.sort((x, y) => bytesOf(y) - bytesOf(x) || x.localeCompare(y));
  return { loads: [a, b], images: oneLoadOnly.slice(0, VARY_IMAGES_MAX) };
}

/** The first load's page with the mark added (the numbers are the first load's, unchanged). */
export function markVaries(first: PageResult, mark: VariesBetweenLoads): PageResult {
  return { ...first, variesBetweenLoads: mark };
}

/** Whether a page is marked as varying between loads (see variesBetweenLoads). */
export function variesOf(result: PageResult): boolean {
  return result.variesBetweenLoads !== undefined;
}

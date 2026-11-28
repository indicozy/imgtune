// The join between a measured scan (a built server or a preview: realistic bytes) and a dev page (React owner data: the
// source file and line). Records join on the page's image URL pattern and alt text, then on their order in the document:
// two elements join only when the measured side and the dev side hold the same number of them, in the same order. A
// count that differs joins nothing and is reported; a guess is never made. Pure: the caller reads the pages.

import { stat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DEFAULT_VIEWPORTS } from "./config.js";
import type { ImageLocator, ImagePerViewport, ImageRecord, ResolvedSource } from "./images.js";
import { cleanOwnerChain, COMPONENT_NAME, projectPath, sanitizeText, urlPattern, type LocatorKind, type LocatorVia, type OwnerSource } from "./locate.js";
import { ID_PATTERN } from "./recheck.js";
import { textSourcePath } from "./locate-text.js";
import { parseSrcset } from "./srcset-parse.js";
import type { ObservedImage, ObservedVideo, PageResult, ViewportObservation } from "./remote.js";
import type { VideoRecord } from "./video-analysis.js";
import { safeText } from "./text.js";

/** Largest measured scan file read: a scan is one page, so this is generous. */
export const MAX_MEASURED_BYTES = 64 * 1024 * 1024;
/** Most image records a measured scan may hold. */
export const MAX_MEASURED_IMAGES = 20_000;

/** What a locate run recorded about itself, in the page's `locate` field. */
export interface LocateSummary {
  /** The dev page the sources were read from. */
  url: string;
  viewport: string;
  scannedAt: string;
  imgtuneVersion: string;
  seconds: number;
  /** Images the measured scan flagged (a saving or sharpness growth): the only ones located. */
  flagged: number;
  joined: number;
  /** Flagged images with no dev partner. */
  notJoined: number;
  /** Dev images of a flagged URL with no measured partner. */
  devLeft: number;
  /** Measured elements at the viewport that have no element order (the scan is older than this feature). */
  noOrder: number;
  /** How many flagged images were not joined, by reason. */
  reasons: Record<string, number>;
  /**
   * Flagged images that a text search located although their dev element did not join, by the join reason (the reason the dev
   * page did not match them). Kept visible: a mismatched dev page is still a mismatch, even when the text search finds the file.
   */
  textNotJoined?: Record<string, number>;
}

/** An image element of the dev page at the locate viewport, with its source when the dev build resolved one. */
export interface DevImage {
  /** Document order among the page's <img> elements, as observed. */
  index: number;
  /** The join key of the element (see joinKeyOfImage). */
  pattern: string;
  alt: string;
  renderedCssPx: number;
  currentSrc: string;
  srcset: string;
  sizes?: string;
  component: string[];
  file?: string;
  line?: number;
  kind?: LocatorKind;
  via?: LocatorVia;
  /** The project owner chain above the element (see OwnerSource). */
  ownerChain?: OwnerSource[];
  /** The framework's own component files above the element, as the dev build gives them (absolute paths; Vue's type.__file). */
  frameworkFiles?: string[];
}

/** Why a flagged record did not join: a code for the summary, and the text for the reader. */
export interface Reason {
  code: "not-measured" | "no-dev-image" | "count-differs" | "alt-differs" | "no-order";
  text: string;
}

/** Joined flagged record and its dev element; `by` says which rule joined them. */
export interface Joined {
  dev: DevImage;
  by: "alt-order" | "url-unique";
}

export interface LocateJoin {
  /** The joined flagged records. */
  pairs: Map<ImageRecord, Joined>;
  /** Why each flagged record did not join. */
  reasons: Map<ImageRecord, Reason>;
  /** Dev images of a flagged URL that no measured record joined. */
  devLeft: DevImage[];
  /** Measured elements at the viewport with no element order. */
  noOrder: number;
}

/** A record is flagged when the measured scan found a saving on it, or sharpness growth to undo. */
export function isFlagged(record: ImageRecord): boolean {
  // A CSS background is not an <img>: the dev page's images cannot join it, so it is never located.
  if (record.kind === "css-background") return false;
  // A poster is a video's image: no <img> of the dev page is its element, so it is never located (its evidence names the video).
  if (record.poster === true) return false;
  return record.fix.bytes.saved > 0 || record.fix.bytes.addedForSharpness > 0;
}

/** A video costs bytes per view, so a locate asks for it. Posters are image records and follow isFlagged. */
export function isFlaggedVideo(record: VideoRecord): boolean {
  return record.bytes.perView > 0;
}

/** A `<video>` of the dev page, with its source when the dev build resolved one (the video counterpart of DevImage). */
export interface DevVideo {
  /** Document order among the page's <video> elements, as observed. */
  index: number;
  /** The join key of the video's URL (see joinKeyOfUrls). */
  pattern: string;
  currentSrc: string;
  component: string[];
  file?: string;
  line?: number;
  kind?: LocatorKind;
  via?: LocatorVia;
  ownerChain?: OwnerSource[];
}

/** The videos of a locate: the pairs, the flagged videos with no unique partner, and the dev videos with no partner. */
export interface VideoJoin {
  pairs: Map<VideoRecord, DevVideo>;
  notJoined: number;
  devLeft: number;
}

/**
 * Joins the flagged measured videos to the dev page's videos by URL (each side's URLs are keyed against its own page, see
 * devVideosOf). A pair is made only when the URL is on exactly one measured video and exactly one dev video; a URL on
 * several is not guessed at (the videos count as not joined). Videos have no element order to fall back on, so there is
 * no second rule.
 */
export function joinVideos(records: VideoRecord[], devVideos: DevVideo[], flagged: (record: VideoRecord) => boolean): VideoJoin {
  const measured = records.filter(flagged).map((record) => ({ record, key: joinKeyOfUrls([record.src], record.page) }));
  const measuredCount = new Map<string, number>();
  for (const { key } of measured) measuredCount.set(key, (measuredCount.get(key) ?? 0) + 1);
  const devCount = new Map<string, DevVideo[]>();
  for (const dev of devVideos) {
    const list = devCount.get(dev.pattern);
    if (list) list.push(dev);
    else devCount.set(dev.pattern, [dev]);
  }
  const pairs = new Map<VideoRecord, DevVideo>();
  let notJoined = 0;
  for (const { record, key } of measured) {
    const devs = devCount.get(key) ?? [];
    if (key !== "" && measuredCount.get(key) === 1 && devs.length === 1) pairs.set(record, devs[0]);
    else notJoined++;
  }
  return { pairs, notJoined, devLeft: devVideos.length - pairs.size };
}

/** The videos of a dev page's viewport, keyed by URL against that page, with the source the dev build resolved for each. */
export function devVideosOf(observation: ViewportObservation, pageUrl: string, resolved: Map<ObservedVideo, ResolvedSource>): DevVideo[] {
  return (observation.videos ?? []).map((video) => {
    const source = resolved.get(video);
    const dev: DevVideo = { index: video.index, pattern: joinKeyOfUrls([video.currentSrc], pageUrl), currentSrc: video.currentSrc, component: source?.component ?? [] };
    if (source?.file !== undefined) {
      dev.file = source.file;
      dev.line = source.line;
      dev.kind = source.check;
      dev.via = source.via;
      dev.ownerChain = source.ownerChain;
    }
    return dev;
  });
}

/**
 * The located videos: each paired record's locator takes the dev video's file:line and its source check, and its component.
 * The record's id and bytes do not change: a locate only says where the element is in the source.
 */
export function applyLocateVideos(records: VideoRecord[], join: VideoJoin): VideoRecord[] {
  return records.map((record) => {
    const dev = join.pairs.get(record);
    if (dev === undefined) return record;
    const locator: ImageLocator = { ...record.locator };
    delete locator.file;
    delete locator.line;
    delete locator.kind;
    delete locator.verified;
    delete locator.via;
    delete locator.ownerChain;
    if (dev.file !== undefined && dev.line !== undefined) {
      locator.file = dev.file;
      locator.line = dev.line;
      if (dev.via !== undefined) locator.via = dev.via;
      locator.kind = dev.kind ?? "unchecked";
      locator.verified = locator.kind === "image";
      if (dev.ownerChain?.length) locator.ownerChain = dev.ownerChain;
    }
    if (dev.component.length > 0) locator.component = dev.component;
    return { ...record, locator };
  });
}

/** A URL with the page's own origin taken out, so a built server and a dev server give the same pattern. */
export function joinUrl(url: string, pageUrl: string): string {
  let origin: string;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return url;
  }
  return url.startsWith(origin) ? url.slice(origin.length) : url;
}

/** The image extensions an Astro build names its assets with (the ones a locate joins). */
// The hashes are base64url: they may hold "-" and "_" (an 8-character hash, then an optional second part after "_").
const ASTRO_BUILT_IMAGE = /^\/_astro\/(.+?)\.[A-Za-z0-9_-]{8}(?:_[A-Za-z0-9_-]+)?\.(?:avif|webp|png|jpe?g|gif|svg)$/i;

/**
 * The join key of an Astro image, by its source file's base name, or undefined for any other URL. The dev server serves an image
 * as /_image/?href=<source path>&w=..&h=..&f=..; the production build names it /_astro/<name>.<hash>[_<hash2>].<ext>. Both carry the
 * source's base name (its file name without the extension), so the dev element and the built one share the key.
 */
export function astroImageKey(url: string, pageUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url, pageUrl);
  } catch {
    return undefined;
  }
  if (parsed.pathname === "/_image" || parsed.pathname === "/_image/") {
    const href = parsed.searchParams.get("href");
    if (href === null) return undefined;
    const file = href.split("?")[0].split("/").filter((s) => s !== "").pop() ?? "";
    const base = file.replace(/\.[^./]+$/, "");
    return base === "" ? undefined : `astro-image:${base}`;
  }
  const built = ASTRO_BUILT_IMAGE.exec(parsed.pathname);
  return built === null ? undefined : `astro-image:${built[1]}`;
}

/**
 * The join key of a set of image URLs: each URL's pattern (origin taken out), without repeats, sorted. The key is of the
 * whole srcset, not of the file the browser chose: a sizes edit makes the browser choose another candidate, and the element
 * is still the same one. A next/image srcset collapses to one pattern (its widths and qualities are taken out). An Astro
 * image (dev /_image/ or built /_astro/) is keyed by its source's base name (astroImageKey).
 */
export function joinKeyOfUrls(urls: string[], pageUrl: string): string {
  const patterns = new Set<string>();
  for (const url of urls) {
    const astro = astroImageKey(url, pageUrl);
    if (astro !== undefined) {
      patterns.add(astro);
      continue;
    }
    const pattern = urlPattern(url, pageUrl);
    if (pattern !== undefined) patterns.add(joinUrl(sanitizeText(pattern, 300), pageUrl));
  }
  return [...patterns].sort().join(" | ");
}

/** The join key of a rendered element: its srcset candidates, else the URL it loaded. */
export function joinKeyOfImage(img: { currentSrc: string; srcset: string }, pageUrl: string): string {
  const candidates = parseSrcset(img.srcset, pageUrl).map((c) => c.url);
  return joinKeyOfUrls(candidates.length > 0 ? candidates : img.currentSrc ? [img.currentSrc] : [], pageUrl);
}

/** The join key of a measured record: the candidates the scan read from the page's srcset, else the URL it loaded. */
export function joinKeyOfRecord(record: ImageRecord): string {
  const candidates = (record.current.srcsetCandidates ?? []).map((c) => c.url);
  if (candidates.length > 0) return joinKeyOfUrls(candidates, record.page);
  if (record.current.src) return joinKeyOfUrls([record.current.src], record.page);
  return joinUrl(record.locator.urlPattern ?? "", record.page);
}

/** The elements of one observed viewport, as join candidates. Only the elements in `resolved` carry a source. */
export function devImagesOf(
  observation: ViewportObservation,
  pageUrl: string,
  resolved: Map<ObservedImage, ResolvedSource>,
): DevImage[] {
  return observation.images.map((img) => {
    const source = resolved.get(img);
    return {
      index: img.index,
      pattern: joinKeyOfImage(img, pageUrl),
      alt: sanitizeText(img.locator?.alt ?? "", 120),
      renderedCssPx: Math.round(img.renderedWidth * 10) / 10,
      currentSrc: img.currentSrc,
      srcset: img.srcset,
      sizes: img.sizes,
      component: source?.component ?? [],
      file: source?.file,
      line: source?.line,
      kind: source?.check,
      via: source?.via,
      ownerChain: source?.ownerChain,
      ...(img.locator?.frameworkFiles?.length ? { frameworkFiles: img.locator.frameworkFiles } : {}),
    };
  });
}

interface Entry<T> {
  item: T;
  order: number;
  pattern: string;
  alt: string;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(key(item));
    if (list) list.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const byOrder = <T>(a: Entry<T>, b: Entry<T>): number => a.order - b.order;

/**
 * The join at one viewport. Level 1: the measured and dev elements with the same URL pattern and alt text pair in document
 * order, when their counts are equal. Level 2: a URL that is unique on both sides, left over after level 1, pairs even when
 * its alt text differs. Everything else is left unjoined, with its reason. `flagged` says which records are located.
 */
export function joinLocate(
  records: ImageRecord[],
  viewport: string,
  devImages: DevImage[],
  flagged: (record: ImageRecord) => boolean,
): LocateJoin {
  const measured: Entry<ImageRecord>[] = [];
  const notMeasured: ImageRecord[] = [];
  let noOrder = 0;
  const noOrderFlagged: ImageRecord[] = [];
  for (const record of records) {
    // A poster never joins an <img> (see isFlagged): skipped, so it can never take another element's file:line.
    if (record.poster === true) continue;
    // A CSS background is no <img> of the dev page and has no element order (it is never located, see isFlagged): not counted.
    if (record.kind === "css-background") continue;
    const entry: ImagePerViewport | undefined = record.perViewport.find((p) => p.viewport === viewport);
    if (!entry) {
      if (flagged(record)) notMeasured.push(record);
      continue;
    }
    if (entry.domIndex === undefined) {
      noOrder++;
      if (flagged(record)) noOrderFlagged.push(record);
      continue;
    }
    measured.push({
      item: record,
      order: entry.domIndex,
      pattern: joinKeyOfRecord(record),
      alt: record.locator.alt ?? "",
    });
  }
  const dev: Entry<DevImage>[] = devImages.map((d) => ({ item: d, order: d.index, pattern: d.pattern, alt: d.alt }));
  const pairs = new Map<ImageRecord, Joined>();
  const matchedMeasured = new Set<ImageRecord>();
  const matchedDev = new Set<DevImage>();

  const altKey = <T>(e: Entry<T>): string => JSON.stringify([e.pattern, e.alt]);
  const measuredByAlt = groupBy(measured, altKey);
  const devByAlt = groupBy(dev, altKey);
  for (const [key, ms] of measuredByAlt) {
    const ds = devByAlt.get(key) ?? [];
    if (ds.length === 0 || ds.length !== ms.length) continue;
    ms.sort(byOrder);
    ds.sort(byOrder);
    ms.forEach((m, i) => {
      matchedMeasured.add(m.item);
      matchedDev.add(ds[i].item);
      pairs.set(m.item, { dev: ds[i].item, by: "alt-order" });
    });
  }

  const leftMeasured = measured.filter((m) => !matchedMeasured.has(m.item));
  const leftDev = dev.filter((d) => !matchedDev.has(d.item));
  const leftByUrl = groupBy(leftMeasured, (e) => e.pattern);
  const devLeftByUrl = groupBy(leftDev, (e) => e.pattern);
  for (const [pattern, ms] of leftByUrl) {
    const ds = devLeftByUrl.get(pattern) ?? [];
    if (ms.length === 1 && ds.length === 1) {
      matchedMeasured.add(ms[0].item);
      matchedDev.add(ds[0].item);
      pairs.set(ms[0].item, { dev: ds[0].item, by: "url-unique" });
    }
  }

  const reasons = new Map<ImageRecord, Reason>();
  for (const record of notMeasured) reasons.set(record, { code: "not-measured", text: `not measured at ${viewport}` });
  for (const record of noOrderFlagged) reasons.set(record, { code: "no-order", text: "no element order: the scan is older than this feature (scan again)" });
  const measuredByUrl = groupBy(measured, (e) => e.pattern);
  const devByUrlAll = groupBy(dev, (e) => e.pattern);
  for (const m of measured) {
    if (matchedMeasured.has(m.item) || !flagged(m.item)) continue;
    const measuredHere = measuredByUrl.get(m.pattern)?.length ?? 0;
    const devHere = devByUrlAll.get(m.pattern)?.length ?? 0;
    if (devHere === 0) {
      reasons.set(m.item, { code: "no-dev-image", text: `no image with this URL at ${viewport} on the dev page` });
    } else if (devByAlt.has(altKey(m))) {
      reasons.set(m.item, {
        code: "count-differs",
        text: `${measuredHere} measured and ${devHere} on the dev page with this URL: the counts differ`,
      });
    } else {
      reasons.set(m.item, {
        code: "alt-differs",
        text: `${measuredHere} measured and ${devHere} on the dev page with this URL: the alt text differs and the URL is not unique`,
      });
    }
  }

  const flaggedPatterns = new Set(measured.filter((m) => flagged(m.item)).map((m) => m.pattern));
  const devLeft = dev.filter((d) => !matchedDev.has(d.item) && flaggedPatterns.has(d.pattern)).map((d) => d.item);
  const flaggedPairs = new Map([...pairs].filter(([record]) => flagged(record)));
  return { pairs: flaggedPairs, reasons, devLeft, noOrder };
}

/** The reasons of a join, counted by code, for the summary. */
export function reasonCounts(join: LocateJoin): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const reason of join.reasons.values()) counts[reason.code] = (counts[reason.code] ?? 0) + 1;
  return counts;
}

/**
 * The reasons a flagged image is not located, by code: the joins' reasons, plus "joined-no-file" for an image whose dev element
 * matched but whose dev build gave no project file and line. Together they add up to the flagged images that are not located.
 */
export function locateReasons(join: LocateJoin, resolved: number, found: ReadonlySet<string> = new Set()): Record<string, number> {
  // A record the text search located (`found`, by id) is no longer not located: its join reason does not count.
  const counts: Record<string, number> = {};
  for (const [record, reason] of join.reasons) {
    if (found.has(record.id)) continue;
    counts[reason.code] = (counts[reason.code] ?? 0) + 1;
  }
  const noFile = join.pairs.size - resolved;
  if (noFile > 0) counts["joined-no-file"] = noFile;
  return counts;
}

/** The flagged videos with a resolved project file and line (the video counterpart of resolvedCountOf). */
export function resolvedVideoCountOf(videos: VideoRecord[]): number {
  return videos.filter((v) => isFlaggedVideo(v) && v.locator.file !== undefined && v.locator.line !== undefined).length;
}

/** The records with the dev page's source written on the joined ones. The rest are returned unchanged. */
export function applyLocate(records: ImageRecord[], join: LocateJoin, viewport: string): ImageRecord[] {
  return records.map((record) => {
    const joined = join.pairs.get(record);
    if (joined === undefined) return record;
    const { dev, by } = joined;
    const locator: ImageLocator = { ...record.locator };
    delete locator.file;
    delete locator.line;
    delete locator.kind;
    delete locator.verified;
    delete locator.via;
    delete locator.ownerChain;
    if (dev.file !== undefined && dev.line !== undefined) {
      delete locator.searchHints;
      locator.file = dev.file;
      locator.line = dev.line;
      if (dev.via !== undefined) locator.via = dev.via;
      locator.kind = dev.kind ?? "unchecked";
      locator.verified = locator.kind === "image";
      if (dev.ownerChain?.length) locator.ownerChain = dev.ownerChain;
    }
    if (dev.component.length > 0) locator.component = dev.component;
    const notes = record.evidence.notes.filter((note) => !/^(source|component): /.test(note));
    const how = by === "alt-order" ? "URL, alt and order" : "unique URL";
    const where = dev.via === "prod-sourcemap" ? `the built page's source map at ${viewport}` : `the dev page at ${viewport}`;
    notes.push(
      dev.file !== undefined
        ? `source: ${dev.file}:${dev.line ?? 0} (located on ${where}, joined by ${how})`
        : `located on ${where} (joined by ${how}): no project file resolved`,
    );
    return { ...record, locator, locate: { viewport, by, devIndex: dev.index }, evidence: { ...record.evidence, notes } };
  });
}

/**
 * The flagged images with a resolved project file and line: the only ones that count as "located" in a text line or header.
 * A joined element whose dev build gave no file is joined, not located.
 */
export function resolvedCountOf(images: ImageRecord[]): number {
  return images.filter((r) => isFlagged(r) && r.locator.file !== undefined && r.locator.line !== undefined).length;
}

const VIEWPORT_NAMES: readonly string[] = DEFAULT_VIEWPORTS.map((v) => v.name);
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const LOCATE_REASON_CODES: readonly string[] = ["not-measured", "no-dev-image", "count-differs", "alt-differs", "no-order", "joined-no-file"];
const LOCATE_BY: readonly string[] = ["alt-order", "url-unique"];
const LOCATOR_KINDS: readonly string[] = ["image", "owner", "unread", "unchecked", "text"];
/** Short labels from the scan file (dates, versions): printable, bounded, nothing that could format or inject text. */
const SAFE_LABEL = /^[A-Za-z0-9 ._:+-]{1,40}$/;
const MAX_URL_LENGTH = 2048;

/** The URL as text when it parses and is http or https; undefined otherwise (javascript:, file:, data:, malformed). */
export function httpUrl(text: unknown): string | undefined {
  if (typeof text !== "string" || text.length > MAX_URL_LENGTH) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `locate` block of a measured scan (written by scan --locate-only), checked as a whole: the dev URL must be http or
 * https, the viewport a known name, the labels short and plain, and every count a non-negative integer (joined no more
 * than flagged). Undefined when any part is wrong: the block is then dropped, never printed or navigated.
 */
export function cleanLocate(raw: unknown): LocateSummary | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const block = raw as Record<string, unknown>;
  const url = httpUrl(block.url);
  if (url === undefined) return undefined;
  if (typeof block.viewport !== "string" || !VIEWPORT_NAMES.includes(block.viewport)) return undefined;
  if (typeof block.scannedAt !== "string" || !SAFE_LABEL.test(block.scannedAt)) return undefined;
  if (typeof block.imgtuneVersion !== "string" || !SAFE_LABEL.test(block.imgtuneVersion)) return undefined;
  if (!isFiniteNumber(block.seconds) || block.seconds < 0) return undefined;
  for (const key of ["flagged", "joined", "notJoined", "devLeft", "noOrder"] as const) {
    if (!isCount(block[key])) return undefined;
  }
  const flagged = block.flagged as number;
  const joined = block.joined as number;
  if (joined > flagged) return undefined;
  if (block.reasons === null || typeof block.reasons !== "object" || Array.isArray(block.reasons)) return undefined;
  const reasons: Record<string, number> = {};
  for (const [code, count] of Object.entries(block.reasons as Record<string, unknown>)) {
    if (!LOCATE_REASON_CODES.includes(code) || !isCount(count)) return undefined;
    reasons[code] = count;
  }
  let textNotJoined: Record<string, number> | undefined;
  if (block.textNotJoined !== undefined) {
    if (block.textNotJoined === null || typeof block.textNotJoined !== "object" || Array.isArray(block.textNotJoined)) return undefined;
    textNotJoined = {};
    for (const [code, count] of Object.entries(block.textNotJoined as Record<string, unknown>)) {
      if (!LOCATE_REASON_CODES.includes(code) || !isCount(count)) return undefined;
      textNotJoined[code] = count;
    }
  }
  return {
    url,
    viewport: block.viewport,
    scannedAt: block.scannedAt,
    imgtuneVersion: block.imgtuneVersion,
    seconds: block.seconds,
    flagged,
    joined,
    notJoined: block.notJoined as number,
    devLeft: block.devLeft as number,
    noOrder: block.noOrder as number,
    reasons,
    ...(textNotJoined !== undefined ? { textNotJoined } : {}),
  };
}

export { cleanOwnerChain } from "./locate.js";

/**
 * One record of a measured scan, checked and cleaned: the fields the join and the sizes check read must be the right
 * type, and a source (file, line, component) must be a project path, an integer and an identifier. Undefined when the
 * record is not usable. The scan file is untrusted: nothing else from it is trusted.
 */
export function cleanRecord(raw: unknown): ImageRecord | undefined {
  const record = raw as ImageRecord | null;
  if (record === null || typeof record !== "object" || typeof record.id !== "string" || !ID_PATTERN.test(record.id)) return undefined;
  if (typeof record.page !== "string" || !Array.isArray(record.perViewport) || record.perViewport.length > 12) return undefined;
  const bytes = record.fix?.bytes;
  if (!bytes || !isFiniteNumber(bytes.saved) || !isFiniteNumber(bytes.addedForSharpness)) return undefined;
  if (typeof record.locator !== "object" || record.locator === null) return undefined;
  const perViewport: ImagePerViewport[] = [];
  for (const p of record.perViewport as ImagePerViewport[]) {
    if (!p || typeof p !== "object" || !VIEWPORT_NAMES.includes(p.viewport)) continue;
    if (!isFiniteNumber(p.renderedCssPx) || !isFiniteNumber(p.servedBytes)) continue;
    const entry: ImagePerViewport = { ...p };
    if (!(isFiniteNumber(p.domIndex) && Number.isInteger(p.domIndex) && p.domIndex >= 0)) delete entry.domIndex;
    perViewport.push(entry);
  }
  const locator: ImageLocator = { ...record.locator };
  if (locator.file !== undefined) {
    const file = typeof locator.file !== "string" ? undefined : locator.via === "text-search" ? textSourcePath(locator.file) : projectPath(locator.file);
    if (file === undefined || file !== locator.file) {
      delete locator.file;
      delete locator.line;
      delete locator.kind;
      delete locator.verified;
      delete locator.via;
    }
  }
  if (locator.file === undefined) delete locator.ownerChain;
  if (locator.ownerChain !== undefined) {
    const chain = cleanOwnerChain(locator.ownerChain);
    if (chain.length > 0) locator.ownerChain = chain;
    else delete locator.ownerChain;
  }
  if (locator.via !== undefined && locator.via !== "react-dev" && locator.via !== "prod-sourcemap" && locator.via !== "text-search") delete locator.via;
  if (locator.line !== undefined && !(Number.isInteger(locator.line) && locator.line >= 0)) {
    delete locator.line;
  }
  if (locator.kind !== undefined && !LOCATOR_KINDS.includes(locator.kind)) delete locator.kind;
  if (locator.verified !== undefined && typeof locator.verified !== "boolean") delete locator.verified;
  locator.component = Array.isArray(locator.component)
    ? locator.component.filter((c): c is string => typeof c === "string" && COMPONENT_NAME.test(c)).slice(0, 8)
    : [];
  if (typeof locator.urlPattern !== "string") delete locator.urlPattern;
  if (typeof locator.alt !== "string") delete locator.alt;
  if (typeof locator.loader !== "string") locator.loader = "unknown";
  // The record's own locate mark (which dev element joined it): a known viewport, a known rule and an index.
  const mark = record.locate as unknown;
  const locate =
    mark !== null && typeof mark === "object" && VIEWPORT_NAMES.includes((mark as { viewport?: string }).viewport as string) &&
    LOCATE_BY.includes((mark as { by?: string }).by as string) && isCount((mark as { devIndex?: unknown }).devIndex)
      ? { viewport: (mark as { viewport: string }).viewport, by: (mark as { by: "alt-order" | "url-unique" }).by, devIndex: (mark as { devIndex: number }).devIndex }
      : undefined;
  const { locate: _dropped, ...rest } = record;
  return { ...rest, perViewport, locator, ...(locate ? { locate } : {}) };
}

/**
 * Reads a measured scan file and returns its page with only the usable records. A file that is not a finished page scan
 * is refused; records that are not usable are dropped and counted (the caller prints the count).
 */
export interface MeasuredPage extends PageResult {
  images: ImageRecord[];
}

export async function readMeasuredScan(file: string, cwd: string): Promise<{ page: MeasuredPage; dropped: number; locateDropped: boolean }> {
  const path = resolve(cwd, file);
  let size: number;
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error("not a file");
    size = info.size;
  } catch {
    throw new Error(`cannot read ${safeText(file)} as a scan file`);
  }
  if (size > MAX_MEASURED_BYTES) throw new Error(`${safeText(file)} is larger than ${MAX_MEASURED_BYTES / (1024 * 1024)} MB`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error(`cannot read ${safeText(file)} as a scan file`);
  }
  const page = parsed as PageResult | null;
  if (page === null || typeof page !== "object" || typeof page.url !== "string" || !Array.isArray(page.images)) {
    throw new Error(`${safeText(file)} has no image records: scan it with this version of imgtune`);
  }
  if (page.images.length > MAX_MEASURED_IMAGES) throw new Error(`${safeText(file)} has more than ${MAX_MEASURED_IMAGES} image records`);
  try {
    const url = new URL(page.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("scheme");
  } catch {
    throw new Error(`${safeText(file)} names a page that is not an http or https URL`);
  }
  if (page.status !== "ok") throw new Error(`${safeText(file)} is a page scan with status ${safeText(String(page.status))}: only an ok page can be located or rechecked`);
  const images: ImageRecord[] = [];
  let dropped = 0;
  for (const raw of page.images) {
    const record = cleanRecord(raw);
    if (record === undefined) dropped++;
    else images.push(record);
  }
  const locate = page.locate === undefined ? undefined : cleanLocate(page.locate);
  return { page: { ...page, images, locate }, dropped, locateDropped: page.locate !== undefined && locate === undefined };
}

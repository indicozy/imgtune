/// <reference lib="dom" />
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, BrowserContextOptions, CDPSession, Page, Response as BrowserResponse } from "playwright";
import { launchChromium } from "./browser.js";
import { trackContext } from "./scan-scope.js";
import sharp, { type Sharp } from "sharp";
import { writeFileAtomic, sha1 } from "./atomic.js";
import { MAX_INPUT_PIXELS, openImage } from "./image-open.js";
import { errorLine, mdCode, mdText, safeText } from "./text.js";
import { hiddenPagesLine, hiddenVideoPagesLine, commentHints, hiddenSummaryLine, videoRowOf, videoTotalsLine } from "./hints.js";
import { lcpLinesOf } from "./lcp.js";
import { documentBaseOf, loadingFindingsOf, loadingViewOf, normalizedUrlKey, notInDocument, servedImagePreloadsOf, servedPreloadsOf, servedScriptsOf, withoutDoubleClaims } from "./loading.js";
import type { EmbedVendor } from "./embeds.js";
import { MAX_MAX_QUALITIES, MIN_MAX_QUALITIES, planQualityCap, qualitiesLine } from "./qualities-cap.js";
import type { LocateSummary } from "./locate-join.js";
export { mdCode, mdText, safeText };
export { MAX_INPUT_PIXELS, openImage };
import { isLocalTarget, systemResolver, type Resolver } from "./address.js";
import { loadVectorizer, stillFlatness, type Flatness } from "./vector-art.js";
import { applyVector, FlatBuffers, runVectorPhase, vectorLine } from "./vector-phase.js";
import { startEgressProxy, type EgressPolicy, type EgressProxy } from "./egress-proxy.js";
import { makeFetcher, MAX_IMAGE_BYTES, type Fetcher, type FetchOptions } from "./fetch.js";
import { sameSite } from "./site.js";
import { confirmMatch, matchLocalQuality, type SizeAt } from "./calibrate.js";
import { DEFAULT_THIRD_PARTY, isThirdPartyBlocked, parseAllowHosts, thirdPartyFromFlags, type ThirdPartyPolicy } from "./third-party.js";
import { DEFAULT_VIEWPORTS } from "./config.js";
import { createHash } from "node:crypto";
import { encode, encodedBytes, ENCODE_THREADS, ENCODER_ID, FAST_AVIF_EFFORT, type EncoderProfile } from "./encode.js";
import { adapterFor, formatAutoOf, originalOf, type QualityParam } from "./loaders.js";
import type { LayoutChainData, LayoutNode } from "./layout.js";
import type { LocatorKind, LocatorVia, OwnerSource, OwnerTrace, SourceMapData, StackFrame } from "./locate.js";
import { COMPONENT_NAME, MAX_SOURCE_READ, imageAtLine, parseSourceMap, resolveFunctionLocations, resolveOwnerChain, resolveOwners } from "./locate.js";
import { INDEX_CAPS, chunkFilesOf, dependencyNamesOf, digestOfBody, isFontResponse, ownerFilesOf, readOwnerFilesInPage, type PageIndex, type PageOwnerRead } from "./diff/index-read.js";
import { attributeHiddenBytes, buildImageRecords, hasFix, hiddenTotalsOf, isPlainNoSrcset, rungOfPage, type HiddenPage, type ImageRecord, type ResolvedSource } from "./images.js";
import { animationOf, type AnimationInfo } from "./animated.js";
import { fullBytesOf, SCAN_MAX_VIDEO_WIDTHS, videoRecordsOf, withPosterImages, type VideoRecord } from "./video-analysis.js";
import {
  backgroundPage,
  backgroundTotals,
  buildBackgroundRecords,
  layerCountOf,
  type BackgroundPage,
  type BackgroundTotals,
  displayedCssWidth,
  MAX_BACKGROUND_ELEMENTS,
  MAX_BACKGROUND_VALUE,
  backgroundTooLarge,
  neededDevicePixels,
  parseBackgroundImage,
  parseBackgroundSize,
  pickLoaded,
  type BackgroundInstance,
  type BackgroundLayer,
  type ObservedBackground,
} from "./backgrounds.js";
import { applySizesOutcome } from "./sizes-outcome.js";
import { sampleByPattern, urlsFromSource } from "./urls.js";
import { groupRoutes, parseRouteMap } from "./routes.js";
import { countDocumentNavigations, gotoParsed, NETWORK_IDLE_TIMEOUT_MS, settlePage, settleWithin, waitForLoadWithin, BODY_READ_TIMEOUT_MS } from "./measure.js";
import { makeScorer, type Scorer } from "./metric.js";
import { gpuNote, parseGpuDevice, startGpuScorer, type GpuScorer, GpuSetting, gpuSettingOf, gpuSettingOne } from "./gpu.js";
import { bisectQuality, confirmBisect, minPassingQuality } from "./search.js";
import { SURVEY_IDLE_TIMEOUT_MS, SURVEY_PAGE_CONCURRENCY, SURVEY_VIEWPORTS, surveyNote } from "./survey.js";
import { cacheScope, CACHE_DIR, CACHE_VERSION, contentHash, ResultCache, resizeScope } from "./result-cache.js";
import {
  attachMediaResults,
  mediaAssetsOf,
  NEVER_SHOWN,
  partitionByPolicy,
  probeLengths,
  refineAssetLength,
  runMediaPhase,
  skippedMedia,
  splitNeverShown,
  type MediaAsset,
  type MediaResults,
} from "./media-phase.js";
import { analyzeResources } from "./resources/phase.js";
import type { VariesBetweenLoads } from "./load-variance.js";
import { analyzersFor } from "./resources/index.js";
import type { RangeInfo } from "./media-encode.js";
import { noteRealSize, recordCachedResources, recordCachedSizes, type RealSize } from "./cached-sizes.js";
import { recordedBodiesOf, replayActive, replayFetcher, replayHarPath, REPLAY_RANDOM_SCRIPT, transferSizesOfHar, type RecordedBody } from "./replay.js";
import { installRejectionPolicy } from "./unhandled.js";
import { ResourcePool } from "./resources/pool.js";
import { RESOURCE_BODY_SETTLE_MS } from "./resources/capture.js";
import { DEFAULT_RESOURCE_BUDGET_MS, heavyValue, newResourceRun, withResourceScope, type ResourceRun } from "./resources/cache.js";
import { compareByRank, dedupeOncePerSite, distinctById, isOncePerSite, resourceLinesOf, savingOf, siteResourceTotalsLine } from "./resources/report.js";
import { sortFindings } from "./resources/phase.js";
import { startCoverage, stopCoverage, type CoverageRead } from "./js/capture.js";
import { loadTimingOf, markupOf, pageJsCssInput, type PageJsCssInput } from "./js/page-input.js";
import { moduleRootOf, readNextBuild } from "./js/next-modules.js";
import { isJsCss, jsCssLinesOf, mergeResources, prefetchSummaryOf, runJsCssFindings } from "./js/run-level.js";
import { isPrefetchFinding } from "./js/findings.js";
import { locateImports } from "./js/locate-imports.js";

/** Resource findings listed in the PR-comment Markdown (the JSON and the text output have more). */
const RESOURCE_MARKDOWN_ROWS = 5;
import { readPageContext, readResourceBody, resourceRecordOf, type PageContextData, type ResourceCapture } from "./resources/capture.js";
import type { ResourceFinding, ResourceRecord } from "./resources/types.js";
import { BROKEN_EXIT, withBroken, type BrokenInfo } from "./broken.js";
import { EstimateRegistry, hashOf, withEstimates, type EstimateStore } from "./estimate-jobs.js";
import { isFolder, projectRootFor, sourceRootOf, unreadSourceNote } from "./source-root.js";

import { MAX_WIDTH, parseSrcset, type Candidate } from "./srcset-parse.js";
import { isThemePair } from "./theme-pair.js";
import { deriveSizes, type SizePoint } from "./sizes.js";
import type { RawImage } from "./ssim.js";
import type { Viewport } from "./types.js";
import { IMGTUNE_VERSION } from "./version.js";
import { count, measure, renderTiming, resetTiming, TIMING_ENABLED } from "./timing.js";
import { mapLimit, settleLimit } from "./concurrency.js";
import { getBlob, getCoverage, putBlob, putCoverage, readStagedJson, removeStage, stageDirOf, writeStagedJson, type StagedCoverage } from "./stage.js";
import { loadGroups } from "./loads.js";
import { probeFfmpeg } from "./ffmpeg.js";
import { checksValueAt, parseChecks, type OptInCheck } from "./checks.js";

export { ipv6Bytes, isBlockedAddress, isLocalTarget, isPrivateAddress, refusedAddress, guardedLookup, type Resolver } from "./address.js";
export { makeFetcher, MAX_IMAGE_BYTES, type Fetcher, type FetchOptions } from "./fetch.js";
export { registrableDomain, sameSite } from "./site.js";

/** Thresholds of the report and the local search. */
const MIN_RENDERED_PX = 16;
/** A plain <img> wider than this multiple of what it needs is an estimated resize. */
const PLAIN_RESIZE_RATIO = 1.1;
/** At most this many images per group are scored for quality, at the reference viewport. */
const SAMPLES_PER_GROUP = 8;
/**
 * A served file below this size is not swept for quality: the sweep saves at most the file's own bytes, so the saving is
 * under 2 KB. Such an image gets its group's ratio (if the group has samples) and is marked sweep "skipped-small".
 */
export const SWEEP_MIN_BYTES = 2048;
/** Quality samples estimated at once: each encode runs ENCODE_THREADS libvips threads, so two pairs fill the CPUs without contention. */
const QUALITY_PARALLEL = Math.max(1, Math.min(2, Math.floor(availableParallelism() / ENCODE_THREADS)));
const TOP_GROUPS = 10;

/** How an image's quality was set: its own sample (sampled), its group's ratio, or no sweep (skipped-small). */
export interface QualityInfo {
  current: number;
  qualityAssumed: boolean;
  target?: number;
  format?: string;
  /** JPEG/PNG only: the lowest AVIF quality that meets the bar (see QualityEstimate.avifTarget). */
  avifTarget?: number;
  sampled: boolean;
  sweep?: "skipped-small";
}

/** Default output directory, relative to the working directory. */
export const DEFAULT_OUT = ".imgtune/scan";
/** How long a page may take to fire `load` after its document is parsed; the scan continues either way. */
export const LOAD_EVENT_CAP_MS = 30_000;
/** After load, a page that navigates (a reload, a script's location change) is observed again, at most this many times. */
export const MAX_POST_LOAD_NAVIGATIONS = 3;
/** Viewports of one page loaded at the same time (each in its own browser context). */
export const VIEWPORT_CONCURRENCY = 3;
/** Pages of one run in flight at once (--page-concurrency): the most a run may ask for. */
export const MAX_PAGE_CONCURRENCY = 6;
/** The longest --idle-timeout: ten minutes (a timer past 2^31 ms would fire at once). */
export const MAX_IDLE_TIMEOUT_MS = 600_000;
const CHALLENGE_STATUS: readonly number[] = [403, 429, 503];
const CHALLENGE_MARKERS: readonly string[] = ["cf-chl", "captcha", "just a moment", "captcha-delivery", "awswaf"];
/**
 * Response headers a WAF or CDN sends with its challenge page. They decide whatever the page has in it: a challenge page can
 * carry a few images (S071 had 3 of a page's 148), so the image count does not clear them.
 */
const CHALLENGE_HEADERS: readonly { name: string; values: readonly string[] }[] = [
  { name: "x-amzn-waf-action", values: ["challenge", "captcha"] },
  { name: "cf-mitigated", values: ["challenge"] },
];
/** Quality assumed for an image whose URL does not say (next/image's default). */
export const ASSUMED_QUALITY = 75;

// ---------------------------------------------------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------------------------------------------------

interface RobotsRule {
  allow: boolean;
  length: number;
  pattern: string;
}

/** Rules longer than this are ignored; a robots.txt is read up to MAX_ROBOTS_BYTES. */
const MAX_RULE_LENGTH = 1024;
export const MAX_ROBOTS_BYTES = 512 * 1024;

/**
 * Whether a robots path pattern matches the start of `path`, in linear-style time: the `*` parts are located greedily
 * from left to right (no backtracking), and a trailing `$` anchors the end of the path.
 */
export function ruleMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (parts.length === 1) return anchored ? path === parts[0] : path.startsWith(parts[0]);
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  const last = parts.length - 1;
  for (let i = 1; i < last; i++) {
    const found = path.indexOf(parts[i], pos);
    if (found === -1) return false;
    pos = found + parts[i].length;
  }
  const tail = parts[last];
  if (anchored) return path.length - tail.length >= pos && path.endsWith(tail);
  return path.indexOf(tail, pos) !== -1;
}

/** The Allow and Disallow rules of the `User-agent: *` group. Empty values allow everything, so they are no rule. */
function starRules(robotsTxt: string): RobotsRule[] {
  const rules: RobotsRule[] = [];
  let applies = false;
  let afterAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!afterAgent) applies = false;
      if (value === "*") applies = true;
      afterAgent = true;
      continue;
    }
    afterAgent = false;
    if (!applies || value === "" || value.length > MAX_RULE_LENGTH) continue;
    if (key === "allow" || key === "disallow") rules.push({ allow: key === "allow", length: value.length, pattern: value });
  }
  return rules;
}

/**
 * Whether robots.txt lets the `*` user agent fetch `target`. The longest matching rule decides; on a tie Allow wins;
 * no matching rule allows. `robotsTxt` is undefined when the site has no robots.txt.
 */
export function robotsAllows(robotsTxt: string | undefined, target: string): boolean {
  if (robotsTxt === undefined) return true;
  const best = decidingRule(robotsTxt, target);
  return best ? best.allow : true;
}

/** The rule that decides `target` for the `*` user agent, as robots.txt writes it ("Disallow: /cart"); undefined when none. */
export function robotsRuleFor(robotsTxt: string | undefined, target: string): string | undefined {
  if (robotsTxt === undefined) return undefined;
  const rule = decidingRule(robotsTxt, target);
  return rule ? `${rule.allow ? "Allow" : "Disallow"}: ${rule.pattern}` : undefined;
}

function decidingRule(robotsTxt: string, target: string): RobotsRule | undefined {
  const url = new URL(target);
  const path = url.pathname + url.search;
  let best: RobotsRule | undefined;
  for (const rule of starRules(robotsTxt)) {
    if (!ruleMatches(rule.pattern, path)) continue;
    if (!best || rule.length > best.length || (rule.length === best.length && rule.allow)) best = rule;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolution: srcset candidates and the right one
// ---------------------------------------------------------------------------------------------------------------------


import { UNDERSIZED_RATIO, belowNeedOf, isDerivativeUrl, isUndersized, neededWidth, origWidthOf, plainVariantNeed, allSrcsetOf, rightCandidate, servedCandidatesOf, srcsetWidthLabel, srcsetWidthsOf, undersizedProposal, upscaledBytesOf, type PictureSource } from "./candidates.js";
export { isUndersized, neededWidth, rightCandidate } from "./candidates.js";

// ---------------------------------------------------------------------------------------------------------------------
// References and the current quality of a URL
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The original an optimised image URL was made from, per its loader (`/_next/image?url=X`, a Cloudflare
 * `/cdn-cgi/image/<opts>/<path>`, a CDN's own original, ...). Any other URL has no known original.
 */
export function referenceUrl(src: string, pageUrl: string): string | undefined {
  try {
    return originalOf(src, pageUrl);
  } catch {
    return undefined;
  }
}

/**
 * The quality the URL asks for, per its loader. Without one in the URL, the loader's documented default (not assumed);
 * else ASSUMED_QUALITY, assumed.
 */
export function currentQuality(src: string, pageUrl = "http://localhost"): { quality: number; assumed: boolean } {
  try {
    const { adapter, url } = adapterFor(src, pageUrl);
    const fromUrl = adapter.quality(url);
    if (fromUrl !== undefined) return { quality: fromUrl, assumed: false };
    if (adapter.defaultQuality !== undefined) return { quality: adapter.defaultQuality, assumed: false };
  } catch {
    // An unparseable src has no quality: the assumed one below.
  }
  return { quality: ASSUMED_QUALITY, assumed: true };
}

/** The loader name and its quality parameter for one image URL; "generic" when the URL does not parse. */
export function loaderOf(src: string, pageUrl: string): { loader: string; qualityParam: QualityParam; formatAuto?: true } {
  try {
    const { adapter } = adapterFor(src, pageUrl);
    return { loader: adapter.name, qualityParam: adapter.qualityParam, ...(formatAutoOf(src, pageUrl) ? { formatAuto: true as const } : {}) };
  } catch {
    return { loader: "generic", qualityParam: "yes" };
  }
}

/**
 * One file's savings at one viewport, net of what the page would get instead: `exact` is the resolution saving (the
 * right candidate against the served file), `est` the quality or format saving on top of it, and `total` their sum.
 * The total never exceeds the served bytes, and a right file bigger than the served one saves nothing.
 */
export function netSavings(served: number, rightBytes: number, ratio: number): { exact: number; est: number; total: number } {
  const exact = Math.max(0, served - rightBytes);
  const total = Math.max(0, served - rightBytes * ratio);
  return { exact, est: Math.max(0, total - exact), total };
}

/**
 * A tracking beacon: an image element drawn at 2 by 2 CSS pixels or less whose file is a 2 by 2 pixel image, has no body, or was
 * never fetched (an ad tag's pixel, a fingerprint GIF). A beacon is not a page's picture: it is left out of the image list, its
 * findings and totals, and the page's image URL set hash. Judged by size only, never by host.
 */
export function isBeaconImage(img: { renderedWidth: number; renderedHeight: number }, record: ResponseRecord | undefined): boolean {
  if (img.renderedWidth > 2 || img.renderedHeight > 2) return false;
  // Never fetched: the element draws nothing at 2x2 or less (a tag that never loads its pixel, or a hidden one).
  if (record === undefined) return true;
  if (record.bytesKnown !== false && record.bytes === 0) return true;
  return record.pixels !== undefined && record.pixels.width <= 2 && record.pixels.height <= 2;
}

/**
 * The sha256 (hex) of a page's image URLs, query included: the sorted, unique currentSrc of every image element of every
 * viewport. Two runs that load the same images have the same hash, so a repeat comparison can flag a page whose images
 * differ (a page variant) without reading the image list. An empty page hashes the empty string.
 */
export function imageUrlSetHashOf(observations: { images: { currentSrc: string }[] }[]): string {
  const urls = [...new Set(observations.flatMap((o) => o.images.map((img) => img.currentSrc)).filter((url) => url !== ""))].sort();
  return createHash("sha256").update(urls.join("\n")).digest("hex");
}

/** Representative order: the wider element, then one with a srcset (it alone has a right candidate), then the first. */
function beats(a: { index: number; width: number; srcset: boolean }, b: { index: number; width: number; srcset: boolean }): boolean {
  if (a.width !== b.width) return a.width > b.width;
  if (a.srcset !== b.srcset) return a.srcset;
  return a.index < b.index;
}

/**
 * The elements of one viewport that repeat a URL already shown by another element (carousel clones, for one). Each URL
 * is downloaded once, so only one element per URL is measured: the one with the largest rendered width (its slot needs
 * the most), ties to the first in document order. The order of `images` does not matter: the rule is a total order on
 * the element index. Returns element index -> the index of the element measured instead.
 */
export function duplicatesOf(
  images: { index: number; currentSrc: string; renderedWidth: number; srcset?: string }[],
): Map<number, number> {
  const representative = new Map<string, { index: number; width: number; srcset: boolean }>();
  for (const img of images) {
    if (!img.currentSrc) continue;
    const candidate = { index: img.index, width: img.renderedWidth, srcset: Boolean(img.srcset?.trim()) };
    const current = representative.get(img.currentSrc);
    if (!current || beats(candidate, current)) representative.set(img.currentSrc, candidate);
  }
  const out = new Map<number, number>();
  for (const img of images) {
    if (!img.currentSrc) continue;
    const rep = representative.get(img.currentSrc);
    if (rep && rep.index !== img.index) out.set(img.index, rep.index);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Aggregation: per viewport, per page, per site
// ---------------------------------------------------------------------------------------------------------------------

/** What one image element (at one viewport) contributes. Bytes are its served file's. */
export interface ImageFinding {
  bytes: number;
  exact: number;
  est: number;
  /** Quality and format savings at delta 4 (`--aggressive`); never used for the claim. */
  estAggressive: number;
  /** The est. is an approximation (see Instance.estimate). */
  approx?: boolean;
  growth: number;
  /** The growth is an upscale estimate (see Instance.growthApprox). */
  growthApprox?: boolean;
}

export interface ViewportTotals {
  /** All image bytes of the page view: the denominator. */
  imageBytes: number;
  exact: number;
  est: number;
  estAggressive: number;
  /** Sharpness growth, reported separately and never netted against savings. */
  growth: number;
  /** Bytes of the images that have a saving (exact or est). */
  fixableBytes: number;
  /** An image's est. saving here is an approximation (see ImageFinding.approx). */
  estApprox?: true;
  /** Some image's sharpness growth here is an upscale estimate (see ImageFinding.growthApprox). */
  growthApprox?: true;
}

export function viewportTotals(images: ImageFinding[], imageBytes: number): ViewportTotals {
  const totals: ViewportTotals = { imageBytes, exact: 0, est: 0, estAggressive: 0, growth: 0, fixableBytes: 0 };
  for (const img of images) {
    totals.exact += img.exact;
    totals.est += img.est;
    totals.estAggressive += img.estAggressive;
    totals.growth += img.growth;
    if (img.exact + img.est > 0) totals.fixableBytes += img.bytes;
    if (img.approx === true && img.est > 0) totals.estApprox = true;
    if (img.growthApprox === true && img.growth > 0) totals.growthApprox = true;
  }
  return totals;
}

/**
 * A viewport's per-view totals read from the image records, so the headline and the hints print the same bytes (val4 review 3).
 * A record's saving is already its mean over the viewports, so every viewport row carries the same saving; the image bytes are
 * the viewport's own. Exact is a record's sizes saving, the estimate is the rest of its saving, growth its added bytes. The
 * aggressive estimate (--aggressive only) stays the per-copy sum.
 */
export function recordViewTotals(records: ImageRecord[], viewport: string, imageBytes: number, approx: boolean, estAggressive: number): ViewportTotals {
  const totals: ViewportTotals = { imageBytes, exact: 0, est: 0, estAggressive, growth: 0, fixableBytes: 0 };
  for (const r of records) {
    const sizes = r.fix.bytes.sizes ?? 0;
    const saved = r.fix.bytes.saved;
    totals.exact += sizes;
    totals.est += Math.max(0, saved - sizes);
    totals.growth += r.fix.bytes.addedForSharpness;
    if (saved > 0) totals.fixableBytes += r.perViewport.find((p) => p.viewport === viewport)?.servedBytes ?? 0;
  }
  if (approx) totals.estApprox = true;
  if (records.some((r) => r.fix.sharpnessApprox === true && r.fix.bytes.addedForSharpness > 0)) totals.growthApprox = true;
  return totals;
}

export interface PageNumbers {
  meanImageBytes: number;
  exactPct: number;
  exactEstPct: number;
  /** Savings as a share of the bytes of the images that have one. */
  fixablePct: number;
  sharpnessKB: number;
  /** Only with --aggressive. */
  aggressiveExactEstPct?: number;
  /** Some of the est. saving is an approximation (above MATCH_MAX_PIXELS): the page's exact + est. is marked approx. */
  estApprox?: true;
  /** Some of the sharpness growth is an upscale estimate: the sharpness figure is marked approx. */
  sharpnessApprox?: true;
}

const mean = (values: number[]): number => (values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length);
const share = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/** Page numbers: the mean over viewports of each viewport's share of its image bytes. */
export function pageNumbers(perViewport: ViewportTotals[]): PageNumbers {
  return {
    meanImageBytes: mean(perViewport.map((v) => v.imageBytes)),
    exactPct: mean(perViewport.map((v) => share(v.exact, v.imageBytes))),
    exactEstPct: mean(perViewport.map((v) => share(v.exact + v.est, v.imageBytes))),
    fixablePct: mean(perViewport.map((v) => share(v.exact + v.est, v.fixableBytes))),
    sharpnessKB: mean(perViewport.map((v) => v.growth / 1024)),
    aggressiveExactEstPct: mean(perViewport.map((v) => share(v.exact + v.estAggressive, v.imageBytes))),
    ...(perViewport.some((v) => v.estApprox === true) ? { estApprox: true as const } : {}),
    ...(perViewport.some((v) => v.growthApprox === true) ? { sharpnessApprox: true as const } : {}),
  };
}

export interface SiteNumbers extends PageNumbers {
  pages: number;
}

/** Site numbers: the mean of its pages. */
export function siteNumbers(pages: PageNumbers[]): SiteNumbers {
  const pick = (key: Exclude<keyof PageNumbers, "estApprox" | "sharpnessApprox">) => mean(pages.map((p) => p[key] ?? 0));
  return {
    pages: pages.length,
    meanImageBytes: pick("meanImageBytes"),
    exactPct: pick("exactPct"),
    exactEstPct: pick("exactEstPct"),
    fixablePct: pick("fixablePct"),
    sharpnessKB: pick("sharpnessKB"),
    aggressiveExactEstPct: pick("aggressiveExactEstPct"),
    ...(pages.some((p) => p.estApprox === true) ? { estApprox: true as const } : {}),
    ...(pages.some((p) => p.sharpnessApprox === true) ? { sharpnessApprox: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Grouping, challenges, file names
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The report group of an image: its `sizes`, its class list (order ignored) and its rendered width at the reference
 * viewport, bucketed to 10 px. Images of one component usually share it.
 */
export function groupKey(sizes: string | undefined, classes: string, refWidth: number | undefined): string {
  const cls = classes.split(/\s+/).filter(Boolean).sort().join(" ");
  const bucket = refWidth === undefined ? "-" : String(Math.round(refWidth / 10) * 10);
  return [sizes ?? "-", cls || "-", bucket].join("|");
}

/** A page is a challenge when the document is refused or throttled, or it has no image and shows a challenge marker. */
export function isChallenge(
  status: number | undefined,
  imageCount: number,
  html: string,
  headers: Record<string, string | undefined> = {},
): boolean {
  for (const { name, values } of CHALLENGE_HEADERS) {
    if (values.includes((headers[name] ?? "").toLowerCase())) return true;
  }
  if (status !== undefined && CHALLENGE_STATUS.includes(status)) return true;
  if (imageCount > 0) return false;
  const lower = html.toLowerCase();
  return CHALLENGE_MARKERS.some((marker) => lower.includes(marker));
}

/** `<host>-<path-slug>.json`; a query gets a short hash so two queries of one path stay apart. */
export function pageFileName(url: URL): string {
  const host = url.host.replace(/:/g, "-");
  const slug =
    url.pathname
      .split("/")
      .filter(Boolean)
      .join("-")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "index";
  const query = url.search ? `-${sha1(url.search).slice(0, 8)}` : "";
  return `${host}-${slug}${query}.json`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------------

export interface ScanArgs {
  urls: string[];
  /** --max-qualities: the most values the next/image quality list may have (see qualities-cap.ts). Undefined: the default. */
  maxQualities?: number;
  /** --root: the folder that project source files are read from. */
  root?: string;
  /** --no-cache: encode and score everything again, and keep nothing on disk. */
  noCache?: boolean;
  /** --no-resources: no resource capture and no resource analysis (see resources/). Undefined: on. */
  resources?: boolean;
  /** --resource-time: the heavy resource work per run, in seconds (see resources/cache.ts). */
  resourceTime?: number;
  /** --gpu-encode (experimental): the media is encoded on the GPUs (NVENC, CUDA VMAF). Off by default: CPU encodes. */
  gpuEncode?: boolean;
  out: string;
  aggressive: boolean;
  quality: boolean;
  /** Viewport names; undefined means all of them. */
  viewports?: string[];
  /** Where to write the PR-comment Markdown summary. */
  markdown?: string;
  /** Exit 3 when a page's exact + est. share is above this percentage. Undefined: never fail. */
  failOver?: number;
  /** Where to write one JSON file with every page's status and numbers. */
  summaryJson?: string;
  /** Scan a page even when robots.txt disallows it (the verdict is still recorded). */
  ignoreRobots?: boolean;
  /** Reuse the complete pages already in --out with the same options. */
  resume?: boolean;
  /** Stop after this many pages (scanned or resumed). */
  maxPages?: number;
  /** Stop after the page that brings the images counted so far to this number. */
  maxImages?: number;
  /** Pages scanned at once on the shared browser (--page-concurrency). Undefined: one at a time. */
  pageConcurrency?: number;
  /** The cap on the wait for network idle after scroll, in ms (--idle-timeout). Undefined: the default cap. */
  idleTimeoutMs?: number;
  /** --survey: the fast site-wide preset (see survey.ts and scanPlan). */
  survey?: boolean;
  /** --media-budget: the most animated images and videos sample-encoded per run (default 20). */
  mediaBudget?: number;
  /** --svg-budget: the most flat images traced to SVG per run (default DEFAULT_SVG_BUDGET; 0 traces none). */
  svgBudget?: number;
  /** --media-time: the time limit of the media encodes, in seconds (default 600). */
  mediaTime?: number;
  /** --video-bar: the minimum VMAF of a video or animated encode (default 93). */
  videoBar?: number;
  /** --video-still-bar: the minimum SSIMULACRA2 of the still-frame guard (default 65). */
  videoStillBar?: number;
  /** --max-video-widths: the most widths a video is served at (default 2). */
  maxVideoWidths?: number;
  /** --shared-loads: a class of viewports is one page load, the others resize its open page (see loadGroups). Off by default. */
  sharedLoads?: boolean;
  /** A text list, a local sitemap or a remote sitemap URL, read by --urls-from. */
  urlsFrom?: string;
  /** At most this many URLs per route type of the --urls-from list (see routes.ts). */
  samplePerPattern?: number;
  /** --route-map: a file of route rules that overrides the grouping of the sample (see routes.ts). */
  routeMap?: string;
  /** A Playwright storage state file (cookies and local storage) applied to every context. */
  storageState?: string;
  /** Score with the GPU scorer on this GPU index (--gpu, --gpu-device). Undefined: the CPU scores. */
  gpu?: GpuSetting;
  /** --harness: the pages are harness routes (Storybook, a temporary route): their records are measured-harness. */
  harness?: boolean;
  /** Third-party requests: allowed by default; --block-third-party turns blocking on, --allow-host keeps hosts while blocking. */
  thirdParty: ThirdPartyPolicy;
  /** --fail-on-broken: exit 4 when a page is broken (see broken.ts). */
  failOnBroken?: boolean;
  /** --checks: the opt-in checks (audio, vector) turned on. Undefined: none (see checks.ts). */
  checks?: Set<OptInCheck>;
}

/** The stderr warning for a page that robots.txt disallows and that is scanned anyway (--ignore-robots). */
export function robotsIgnoredWarning(url: string): string {
  return `robots.txt disallows ${safeText(url)}; scanning anyway (--ignore-robots). Only scan sites you own or are allowed to test.`;
}

function parseUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`Invalid URL ${text}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`URL must be http or https: ${text}`);
  return url.toString();
}

export function parseFailOver(text: string): number {
  const value = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text) || value > 100) throw new Error(`--fail-over needs a percentage from 0 to 100, not ${safeText(text)}`);
  return value;
}

export function parseViewports(text: string): string[] {
  const names = text.split(",").map((name) => name.trim()).filter((name) => name !== "");
  const known = DEFAULT_VIEWPORTS.map((viewport) => viewport.name);
  if (names.length === 0) throw new Error("--viewports needs at least one name");
  for (const name of names) {
    if (!known.includes(name)) throw new Error(`Unknown viewport ${name} (expected ${known.join(", ")})`);
  }
  return names;
}

const VALUE_OPTIONS: readonly string[] = [
  "--out",
  "--root",
  "--viewports",
  "--markdown",
  "--fail-over",
  "--summary-json",
  "--max-pages",
  "--max-images",
  "--max-qualities",
  "--page-concurrency",
  "--idle-timeout",
  "--media-budget",
  "--svg-budget",
  "--media-time",
  "--video-bar",
  "--video-still-bar",
  "--max-video-widths",
  "--urls-from",
  "--sample-per-pattern",
  "--route-map",
  "--storage-state",
  "--gpu-device",
  "--allow-host",
];

/** A whole number of at least 1, for a limit option. */
export function parseLimit(name: string, text: string): number {
  if (!/^\d+$/.test(text) || Number(text) < 1) throw new Error(`${name} needs a whole number of at least 1, not ${safeText(text)}`);
  return Number(text);
}

/** A whole number from `min` to `max`, for an option with a range. */
export function parseRange(name: string, text: string, min: number, max: number): number {
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) {
    throw new Error(`${name} needs a whole number from ${min} to ${max}, not ${safeText(text)}`);
  }
  return value;
}

/** The media phase's limits and defaults (see media-phase.ts and the --media-* flags). */
export const DEFAULT_MEDIA_BUDGET = 20;
const MAX_MEDIA_BUDGET = 1000;
export const DEFAULT_MEDIA_TIME = 600;
const MAX_MEDIA_TIME = 3600;
export const DEFAULT_VIDEO_BAR = 93;
export const DEFAULT_VIDEO_STILL_BAR = 65;
/** The vector check's budget: the flat images traced per run, heaviest first (--svg-budget). */
export const DEFAULT_SVG_BUDGET = 50;
export const MAX_SVG_BUDGET = 1000;
/** The longest --resource-time, in seconds. */
export const MAX_RESOURCE_TIME = 3600;
/** The resource analyses of a scan that run at once, in the phase-1 pool (see resources/pool.ts). */
const RESOURCE_PARALLEL = 2;
/** The default --resource-time, in seconds: the heavy resource work of a run (see resources/cache.ts). */
export const DEFAULT_RESOURCE_TIME_S = DEFAULT_RESOURCE_BUDGET_MS / 1000;

/** The arguments after `scan`: one or more page URLs and the options. Throws with a message the CLI prints. */
export function parseScanArgs(argv: string[]): ScanArgs {
  const args: ScanArgs = { urls: [], out: DEFAULT_OUT, aggressive: false, quality: true, thirdParty: DEFAULT_THIRD_PARTY };
  let blockThirdParty = false;
  let allowHosts: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--aggressive") args.aggressive = true;
    else if (arg === "--block-third-party") blockThirdParty = true;
    // --allow-third-party: deprecated, accepted as a no-op (the note is printed by the CLI).
    else if (arg === "--allow-third-party") continue;
    else if (arg === "--no-quality") args.quality = false;
    else if (arg === "--ignore-robots") args.ignoreRobots = true;
    else if (arg === "--resume") args.resume = true;
    else if (arg === "--gpu") args.gpu ??= gpuSettingOne(0);
    else if (arg === "--no-cache") args.noCache = true;
    else if (arg === "--no-resources") args.resources = false;
    else if (arg === "--gpu-encode") args.gpuEncode = true;
    else if (arg === "--harness") args.harness = true;
    else if (arg === "--survey") args.survey = true;
    else if (arg === "--fail-on-broken") args.failOnBroken = true;
    else if (arg === "--shared-loads") args.sharedLoads = true;
    else if (arg === "--checks") {
      args.checks = parseChecks(checksValueAt(argv, i));
      i++;
    }
    else if (VALUE_OPTIONS.includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      i++;
      if (arg === "--out") args.out = value;
      else if (arg === "--root") args.root = value;
      else if (arg === "--viewports") args.viewports = parseViewports(value);
      else if (arg === "--markdown") args.markdown = value;
      else if (arg === "--summary-json") args.summaryJson = value;
      else if (arg === "--max-pages") args.maxPages = parseLimit(arg, value);
      else if (arg === "--max-images") args.maxImages = parseLimit(arg, value);
      else if (arg === "--max-qualities") args.maxQualities = parseRange(arg, value, MIN_MAX_QUALITIES, MAX_MAX_QUALITIES);
      else if (arg === "--page-concurrency") args.pageConcurrency = parseRange(arg, value, 1, MAX_PAGE_CONCURRENCY);
      else if (arg === "--idle-timeout") args.idleTimeoutMs = parseRange(arg, value, 0, MAX_IDLE_TIMEOUT_MS);
      else if (arg === "--media-budget") args.mediaBudget = parseRange(arg, value, 0, MAX_MEDIA_BUDGET);
      else if (arg === "--svg-budget") args.svgBudget = parseRange(arg, value, 0, MAX_SVG_BUDGET);
      else if (arg === "--resource-time") args.resourceTime = parseRange(arg, value, 0, MAX_RESOURCE_TIME);
      else if (arg === "--media-time") args.mediaTime = parseRange(arg, value, 1, MAX_MEDIA_TIME);
      else if (arg === "--video-bar") args.videoBar = parseRange(arg, value, 0, 100);
      else if (arg === "--video-still-bar") args.videoStillBar = parseRange(arg, value, 0, 100);
      else if (arg === "--max-video-widths") args.maxVideoWidths = parseRange(arg, value, 1, 3);
      else if (arg === "--urls-from") args.urlsFrom = value;
      else if (arg === "--sample-per-pattern") args.samplePerPattern = parseLimit(arg, value);
      else if (arg === "--route-map") args.routeMap = value;
      else if (arg === "--storage-state") args.storageState = value;
      else if (arg === "--gpu-device") args.gpu = gpuSettingOf(value);
      else if (arg === "--allow-host") allowHosts = parseAllowHosts(value);
      else args.failOver = parseFailOver(value);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      args.urls.push(parseUrl(arg));
    }
  }
  if (args.urls.length === 0 && args.urlsFrom === undefined) throw new Error("scan needs at least one URL or --urls-from");
  if (args.samplePerPattern !== undefined && args.urlsFrom === undefined) throw new Error("--sample-per-pattern needs --urls-from");
  args.thirdParty = thirdPartyFromFlags(blockThirdParty, allowHosts);
  return args;
}


/** A width clamped to 1..MAX_WIDTH. */
export function clampWidth(width: number): number {
  return Math.max(1, Math.min(MAX_WIDTH, Math.floor(width)));
}


// ---------------------------------------------------------------------------------------------------------------------
// Pixels and local encodes
// ---------------------------------------------------------------------------------------------------------------------

export interface PixelSize {
  width: number;
  height: number;
  /** sharp's format name: jpeg, png, webp, avif, gif, svg, ... */
  format?: string;
}

/**
 * sharp names an AVIF file "heif" (its compression is "av1"). Every other use in this file says "avif", so that is the
 * name a pixel size carries. A HEIF with another compression (HEVC) keeps sharp's name and gets no estimate.
 */
function pixelFormat(meta: { format?: string; compression?: string }): string | undefined {
  if (meta.format === "heif" && meta.compression === "av1") return "avif";
  return meta.format;
}

/** The pixel size and format of an image file, as displayed (EXIF orientation applied). Undefined when sharp cannot read it. */
export async function pixelSize(buffer: Buffer): Promise<PixelSize | undefined> {
  try {
    const meta = await openImage(buffer).metadata();
    if (!meta.width || !meta.height) return undefined;
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? meta.height : meta.width;
    const height = turned ? meta.width : meta.height;
    return { width, height, format: pixelFormat(meta) };
  } catch {
    return undefined;
  }
}

/** The animation of a response's bytes, read once per buffer (see animated.ts). Undefined for a still image. */
const animationMemo = new WeakMap<Buffer, AnimationInfo | null>();
export function animationOfBuffer(buffer: Buffer): AnimationInfo | undefined {
  let info = animationMemo.get(buffer);
  if (info === undefined) {
    info = animationOf(buffer) ?? null;
    animationMemo.set(buffer, info);
  }
  return info ?? undefined;
}

/**
 * The format the pixel rules judge a file by. A static GIF is a lossless palette file, so it takes the PNG rules (a
 * local resize, and the AVIF that meets the file's own score). An animated GIF takes none of them: its saving is an
 * encode to video or animated AVIF (see video-analysis.ts), so it keeps its own name and gets no estimate here. The
 * bytes must really be a GIF (its signature), so a label alone never routes a file to the PNG rules.
 */
export function pixelRuleFormat(format: string, buffer: Buffer): string {
  const isGif = buffer.toString("latin1", 0, 4) === "GIF8";
  return format === "gif" && isGif && animationOfBuffer(buffer) === undefined ? "png" : format;
}

/** The file decoded to 8-bit RGBA; resized to `size` when given and different (the scorer needs equal dimensions). */
export async function decodeRaw(buffer: Buffer, size?: PixelSize): Promise<RawImage> {
  const { data, info } = await openImage(buffer).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let out = { data, width: info.width, height: info.height };
  if (size && (size.width !== out.width || size.height !== out.height)) {
    const resized = await sharp(out.data, { raw: { width: out.width, height: out.height, channels: 4 } })
      .resize(size.width, size.height, { kernel: "lanczos3", fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    out = { data: resized.data, width: resized.info.width, height: resized.info.height };
  }
  return { data: new Uint8ClampedArray(out.data.buffer, out.data.byteOffset, out.data.byteLength), width: out.width, height: out.height };
}

/** The original at `width` pixels wide (enlarged when it is smaller), decoded. */
async function referenceAt(original: Buffer, requestedWidth: number): Promise<RawImage> {
  const width = clampWidth(requestedWidth);
  const { data, info } = await openImage(original)
    .rotate()
    .resize({ width, kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

type EstimateFormat = "jpeg" | "webp" | "avif";

function isEstimateFormat(format: string): format is EstimateFormat {
  return format === "jpeg" || format === "webp" || format === "avif";
}

/** Local encode of an already resized image in `format` at `quality` (AVIF at `effort`, 4 unless the caller says). */
function encodeWith(img: Sharp, format: EstimateFormat, quality: number, effort = 4): Promise<Buffer> {
  if (format === "jpeg") return img.jpeg({ quality }).toBuffer();
  if (format === "webp") return img.webp({ quality }).toBuffer();
  return img.avif({ quality, effort }).toBuffer();
}

const QUALITY_BISECT_STEPS = 7;

/**
 * The most pixels a lossy file may have and still get a resize estimate. The bisection encodes the file at native size once
 * per probe (7 probes), and that time grows with the pixels: a 22 MP AVIF takes about 30 s a probe. A larger file gets no
 * estimate (est. is left out for it). Scaling the file down for the probes was tried and gave a different quality, so it is
 * not used.
 */
export const MATCH_MAX_PIXELS = 2_000_000;

/**
 * The probes of the approximate match above MATCH_MAX_PIXELS. Each probe encodes the native image, so the count bounds the
 * time of a large file; the match is then 100 / 2^5, about three quality steps, which is the precision an approximation
 * can claim anyway.
 */
export const APPROX_MATCH_PROBES = 5;

/**
 * The lowest quality in 1..100 whose native-size bytes reach `served` bytes, by bisection with at most `probes` encodes at
 * AVIF `effort` (the quality scale is the one the exact match uses).
 */
async function bisectMatch(buffer: Buffer, format: EstimateFormat, probes: number, effort: number): Promise<number> {
  const served = buffer.length;
  let lo = 1;
  let hi = 100;
  for (let step = 0; step < probes && lo < hi; step++) {
    const mid = Math.floor((lo + hi) / 2);
    const bytes = (await encodeWith(openImage(buffer).rotate(), format, mid, effort)).length;
    if (bytes < served) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The quality at which the file, encoded in `format` at its native size, reaches the served bytes: the bisection a resize
 * estimate starts from. It depends on the file and the format only, not on the width, so a run computes it once per file
 * (see the memo of EstimateRegistry). Undefined for a format this cannot encode, and for a file over MATCH_MAX_PIXELS (see
 * matchedQualityOf for that one).
 */
export async function matchedQuality(buffer: Buffer, format: string): Promise<number | undefined> {
  if (!isEstimateFormat(format)) return undefined;
  const meta = await openImage(buffer).metadata();
  if (!meta.width || !meta.height || meta.width * meta.height > MATCH_MAX_PIXELS) return undefined;
  return bisectMatch(buffer, format, QUALITY_BISECT_STEPS, 4);
}

/** A match: its quality, and whether it is the approximation (above MATCH_MAX_PIXELS). */
export interface MatchedQuality {
  quality: number;
  approx: boolean;
}

/**
 * The match of matchedQuality for any file. Above MATCH_MAX_PIXELS it is approximate: the bisection runs at the fast AVIF
 * effort (the quality search's own, `cdn-fast`), with APPROX_MATCH_PROBES probes and no effort-4 confirmation, so its
 * estimate is marked approx. Undefined for a format this cannot encode.
 */
export async function matchedQualityOf(buffer: Buffer, format: string): Promise<MatchedQuality | undefined> {
  if (!isEstimateFormat(format)) return undefined;
  const meta = await openImage(buffer).metadata();
  if (!meta.width || !meta.height) return undefined;
  if (meta.width * meta.height <= MATCH_MAX_PIXELS) return { quality: await bisectMatch(buffer, format, QUALITY_BISECT_STEPS, 4), approx: false };
  return { quality: await bisectMatch(buffer, format, APPROX_MATCH_PROBES, FAST_AVIF_EFFORT), approx: true };
}

/**
 * The file shrunk to `targetWidth` and encoded in its own format at the quality whose native-size bytes are closest to
 * the served bytes (`quality`, when the caller has it from matchedQuality): a local estimate for a plain <img> that is wider
 * than it needs to be (est.). PNG stays lossless. Undefined for a format this cannot encode (gif, svg, ...).
 */
export async function resizedEstimate(
  buffer: Buffer,
  format: string,
  requestedWidth: number,
  quality?: number,
): Promise<{ bytes: number; buffer: Buffer } | undefined> {
  const targetWidth = clampWidth(requestedWidth);
  if (pixelRuleFormat(format, buffer) === "png") {
    const out = await openImage(buffer).rotate().resize({ width: targetWidth, withoutEnlargement: true }).png().toBuffer();
    return { bytes: out.length, buffer: out };
  }
  if (!isEstimateFormat(format)) return undefined;
  const lo = quality ?? (await matchedQuality(buffer, format));
  if (lo === undefined) return undefined;
  const shrunk = openImage(buffer).rotate().resize({ width: targetWidth, withoutEnlargement: true });
  const out = await encodeWith(shrunk, format, lo);
  return { bytes: out.length, buffer: out };
}

// ---------------------------------------------------------------------------------------------------------------------
// Quality and format (est.)
// ---------------------------------------------------------------------------------------------------------------------

/** The relative rule's floor and tolerance for SSIMULACRA2 (the relaxed preset). */
export const SCAN_THRESHOLD = 70;
export const SCAN_TOLERANCE = 5;
/** The points a candidate may drop: the default, and the `--aggressive` column that is never the claim. */
export const SCAN_DELTA = 2;
export const SCAN_AGGRESSIVE_DELTA = 4;
/** AVIF start for a JPEG or PNG right file: the quality the search starts from. */
const FORMAT_START_QUALITY = 90;

export interface QualityInput {
  /** The original image the page's URL was made from. */
  original: Buffer;
  /** The file the browser would get at this width (the right candidate). */
  served: Buffer;
  /** Subtype of the served file: avif, webp, jpeg, png, ... */
  format: string;
  bytes: number;
  width: number;
  height: number;
  /** The quality the served URL asks for (or the assumed one). */
  current: number;
}

export interface QualityDeps {
  encode?: typeof encode;
  /** The opt-in checks of the run (--checks): the audio analyzer runs only with "audio" (see resources/index.ts). */
  checks?: ReadonlySet<OptInCheck>;
  /** The embed loaders the embed check looks for (see ScanOptions.embedVendors). Undefined: the known four. */
  embedVendors?: readonly EmbedVendor[];
  /** The resource analyzers' run state: the memo of their heavy steps and the --resource-time budget (see resources/cache.ts). */
  resourceRun?: ResourceRun;
  /** Each page's JS and CSS input, by page URL, for the run-level pass (see js/run-level.ts). Undefined: the pages are not kept. */
  jsCss?: Map<string, PageJsCssInput>;
  score: Scorer;
  /** The result cache of this run (see result-cache.ts); undefined: nothing is read from or written to disk. */
  cache?: ResultCache;
  /** Names the scorer in the cache key: "cpu", or the GPU that scored. */
  scorerId?: string;
  /**
   * The number of pairs the CPU has scored so far, when a GPU scorer is in use (see GpuScorer.cpuScores). A score is stored
   * under the GPU's key only when this did not move while it was computed: a fallback's CPU score is never kept under it.
   */
  cpuScored?: () => number;
  /**
   * AVIF only: search at the fast effort and confirm the answer at effort 4 (see bisectFast and calibrateFast). false runs
   * the whole search at effort 4. The answer is the same either way when the confirmation holds.
   */
  fastSearch?: boolean;
}

export interface QualityEstimate {
  /** Projected bytes / served bytes, per delta (<= 1). */
  ratio: Record<number, number>;
  /** The quality, on the served file's own scale, that the default delta lands on (AVIF/WebP only). */
  target?: number;
  /** Set when the file is JPEG or PNG: the AVIF the ratio is for. */
  format?: "avif";
  /** Set when the file is JPEG or PNG and an AVIF meets the bar: the lowest AVIF quality that does (AVIF's own scale). */
  avifTarget?: number;
}

const clampQuality = (q: number): number => Math.min(100, Math.max(1, Math.round(q)));

/**
 * The calibration match at the fast effort, confirmed at effort 4. The fast bytes run a little above effort 4's, so the
 * target is scaled by their ratio at the first match and matched again; the match is then checked at effort 4 from two
 * probes (confirmMatch). When that does not hold, the full match at effort 4 is run, so the result never differs.
 */
export async function calibrateFast(sizeFast: SizeAt, sizeAt: SizeAt, bytes: number): Promise<number> {
  const first = await matchLocalQuality(sizeFast, bytes);
  const ratio = (await sizeAt(first)) / (await sizeFast(first));
  if (Number.isFinite(ratio) && ratio > 0) {
    const confirmed = await confirmMatch(await matchLocalQuality(sizeFast, bytes / ratio), sizeAt, bytes);
    if (confirmed !== undefined) {
      count("fast calibration confirmed");
      return confirmed;
    }
  }
  count("fast calibration fallback");
  return matchLocalQuality(sizeAt, bytes);
}

/** Fast bisections tried before the search gives up on the fast effort and runs at effort 4 (each one is confirmed). */
const FAST_ROUNDS = 2;

/**
 * The bisection for the lowest passing quality at the fast effort, confirmed at effort 4 from the two qualities that
 * decided it (confirmBisect). The fast scores run below effort 4's, so a failed confirmation moves the fast bar by the
 * difference measured at the quality that decided it, and the bisection runs again (FAST_ROUNDS times at most). When no
 * round confirms, the bisection runs at effort 4, so the result never differs.
 */
export async function bisectFast(
  reference: RawImage,
  format: "avif",
  start: number,
  bar: number,
  deps: { encode: typeof encode; score: Scorer; scoreAt: (q: number) => Promise<number>; scoreFast: (q: number) => Promise<number> },
): Promise<number> {
  let fastBar = bar;
  for (let round = 1; round <= FAST_ROUNDS; round++) {
    const found = await bisectQuality(reference, format, start, "cdn-fast", fastBar, SCAN_TOLERANCE, {
      encode: deps.encode,
      score: deps.score,
      scoreAt: deps.scoreFast,
    });
    if (await confirmBisect(found, async (q) => (await deps.scoreAt(q)) >= bar)) {
      count(`fast bisect confirmed in round ${round}`);
      return found.quality;
    }
    const at = found.failed ?? found.quality;
    fastBar = bar - ((await deps.scoreAt(at)) - (await deps.scoreFast(at)));
  }
  count("fast bisect fallback");
  return minPassingQuality(reference, format, start, "cdn", bar, SCAN_TOLERANCE, {
    encode: deps.encode,
    score: deps.score,
    scoreAt: deps.scoreAt,
  });
}

/** A function of one quality, computed once per quality. */
function memoized<T>(fn: (q: number) => Promise<T>): (q: number) => Promise<T> {
  const memo = new Map<number, Promise<T>>();
  return (q) => {
    let value = memo.get(q);
    if (value === undefined) {
      value = fn(q);
      memo.set(q, value);
    }
    return value;
  };
}

/** The bytes and the AVIF quality of the AVIF that meets `bar`, or undefined when none from FORMAT_START_QUALITY up to 100 does. */
async function avifBytesAtBar(
  reference: RawImage,
  bar: number,
  enc: typeof encode,
  score: Scorer,
): Promise<{ bytes: number; quality: number } | undefined> {
  const passing = async (q: number) => {
    const out = await enc(reference, "avif", q, "cdn");
    return (await score(reference, out.decoded)) >= bar ? { bytes: out.bytes, quality: q } : undefined;
  };
  // The bisection returns its start when the start fails, so the result is checked before it is taken.
  const best = await minPassingQuality(reference, "avif", FORMAT_START_QUALITY, "cdn", bar, SCAN_TOLERANCE, { encode: enc, score });
  const atBest = await passing(best);
  if (atBest !== undefined) return atBest;
  for (let q = FORMAT_START_QUALITY + 2; q <= 100; q += 2) {
    const found = await passing(q);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Estimates the quality and format savings of one right file at its width. For AVIF and WebP the local `cdn` encoder is
 * calibrated to the file's bytes (calibrationOffset); the bar is the local encode's score at the current quality minus
 * delta (never under SCAN_THRESHOLD); the lowest passing quality gives the projected bytes by local ratio. For JPEG and
 * PNG (no local encoder) the bar is the file's own score minus delta, and the estimate is the AVIF that meets it.
 * An AVIF is searched at the fast effort and its calibration and bisection are confirmed at effort 4 (calibrateFast,
 * bisectFast), so the numbers reported are the effort-4 ones.
 */
export async function estimateQuality(input: QualityInput, deltas: number[], deps: QualityDeps): Promise<QualityEstimate | undefined> {
  const enc = deps.encode ?? encode;
  const score = deps.score;
  const reference = await measure("resize reference", () => referenceAt(input.original, input.width));
  const ratio: Record<number, number> = {};

  if (input.format === "avif" || input.format === "webp") {
    const format = input.format;
    // The local encode's bytes and scores come from the result cache when it has them; the search is the same either way.
    const scope = deps.cache ? cacheScope(input.original, input.width, deps.scorerId ?? "cpu", ENCODER_ID) : undefined;
    const cpuScored = deps.cpuScored ?? (() => 0);
    // A score is kept only when the CPU did not score anything while it was computed (its key names the GPU).
    const cached = async (key: string, compute: () => Promise<number>, isScore = false): Promise<number> => {
      if (deps.cache === undefined || scope === undefined) return compute();
      const hit = await deps.cache.get(`${scope}|${key}`);
      if (hit !== undefined) {
        count("cache hits");
        return hit;
      }
      count("cache misses");
      const before = cpuScored();
      const value = await compute();
      if (!isScore || cpuScored() === before) await deps.cache.put(`${scope}|${key}`, value);
      else count("cache writes skipped: CPU score");
      return value;
    };
    // The bytes of a local encode: without an injected encoder the size-only path (no decode), which shares the encode cache.
    const bytesOf = (q: number, profile: EncoderProfile) =>
      deps.encode ? deps.encode(reference, format, q, profile).then((out) => out.bytes) : encodedBytes(reference, format, q, profile);
    // Effort 4 ("cdn"): the numbers the estimate reports.
    const sizeAt = (q: number) => cached(`bytes|${format}|${q}|cdn`, () => bytesOf(q, "cdn"));
    const scoreAt = (q: number) =>
      cached(`score|${format}|${q}|cdn`, async () => score(reference, (await enc(reference, format, q, "cdn")).decoded), true);
    // The search's own encodes: AVIF at the fast effort ("cdn-fast"), confirmed at effort 4 below. Not cached: their keys
    // would have to name the effort, and only the confirmed numbers are kept.
    const fast = format === "avif" && deps.fastSearch !== false;
    const sizeFast = memoized((q: number) => bytesOf(q, "cdn-fast"));
    const scoreFast = memoized(async (q: number) => score(reference, (await enc(reference, format, q, "cdn-fast")).decoded));
    // The offset of the local encoder: one sample, so the median is the sample itself (see calibrationOffset).
    const match = fast
      ? await measure("calibrate", () => calibrateFast(sizeFast, sizeAt, input.bytes))
      : await measure("calibrate", () => matchLocalQuality(sizeAt, input.bytes));
    const offset = Math.round(input.current - match);
    const localCurrent = clampQuality(input.current - offset);
    const currentBytes = await sizeAt(localCurrent);
    // The bar is the served file's own score against the original, so it holds whatever quality the URL asks for.
    const servedScore = await cached(
      `served|${contentHash(input.served)}`,
      async () => score(reference, await measure("decode: served", () => decodeRaw(input.served, { width: reference.width, height: reference.height }))),
      true,
    );
    let target: number | undefined;
    for (const delta of deltas) {
      const bar = Math.max(SCAN_THRESHOLD, servedScore - delta);
      const best = fast
        ? await measure("bisect: quality", () => bisectFast(reference, format, localCurrent, bar, { encode: enc, score, scoreAt, scoreFast }))
        : await measure("bisect: quality", () =>
            minPassingQuality(reference, format, localCurrent, "cdn", bar, SCAN_TOLERANCE, { encode: enc, score, scoreAt }),
          );
      const bestBytes = await sizeAt(best);
      ratio[delta] = currentBytes > 0 ? Math.min(1, bestBytes / currentBytes) : 1;
      if (delta === deltas[0]) target = Math.min(input.current, clampQuality(best + offset));
    }
    return { ratio, target };
  }

  const lossless = pixelRuleFormat(input.format, input.served);
  if (lossless === "jpeg" || lossless === "png") {
    const servedRaw = await measure("decode: served", () => decodeRaw(input.served, { width: reference.width, height: reference.height }));
    const ownScore = await score(reference, servedRaw);
    let avifTarget: number | undefined;
    for (const delta of deltas) {
      const bar = Math.max(SCAN_THRESHOLD, ownScore - delta);
      const avif = await measure("avif bar search", () => avifBytesAtBar(reference, bar, enc, score));
      ratio[delta] = avif !== undefined && input.bytes > 0 ? Math.min(1, avif.bytes / input.bytes) : 1;
      if (delta === deltas[0] && avif) avifTarget = avif.quality;
    }
    return { ratio, format: "avif", avifTarget };
  }

  return undefined;
}


// ---------------------------------------------------------------------------------------------------------------------
// Browser observation: one fresh context per page and viewport
// ---------------------------------------------------------------------------------------------------------------------

export interface ObservedImage {
  /** Position among all <img> elements of the page, in document order. Identifies the image across viewports. */
  index: number;
  currentSrc: string;
  renderedWidth: number;
  renderedHeight: number;
  /** The element's width attribute (absolute px), when it has one: Astro's densities are relative to it (astro-docs-rc8 1). */
  attrWidth?: number;
  srcset: string;
  sizes?: string;
  classes: string;
  nextImage: boolean;
  inFirstViewport: boolean;
  /** The element asks for lazy loading (loading="lazy"). */
  lazy?: boolean;
  /** The element's fetchpriority attribute, lower-cased, when it has one. */
  fetchpriority?: string;
  /**
   * The LCP image's file is not named in the page's response HTML (read once, after the fresh load; see loading.ts
   * notInDocument): the page's script inserts it. Set on the LCP image only; absent otherwise.
   */
  notInHtml?: true;
  /**
   * Set on a video's poster added as an image (see withPosterImages): the video's selector. The record then says it is a
   * poster, and its box is the video's.
   */
  posterOf?: string;
  /** The layout chain of the image at this viewport. */
  layout?: LayoutChainData;
  /**
   * The repeated list the image is in: its nearest ancestor-or-self with siblings of the same tag and class list under the same
   * parent (a plain HTML list's items). `items` is the siblings, `inFirstViewport` how many of them are in the first viewport.
   * Absent for an image with no such siblings, and in a light read.
   */
  listGroup?: { items: number; inFirstViewport: number };
  /** What identifies the element in its source. */
  locator?: ObservedLocator;
  /**
   * The browser loaded the file but the element is not shown at this viewport (see hiddenReasonOf). Absent for a shown
   * element, and in a light read (which takes no layout and no hidden check).
   */
  hidden?: HiddenReason;
  /** The element is inside a tab panel, a hidden subtree or an aria-hidden one (see hiddenReasonOf). Absent otherwise. */
  inPanel?: true;
  /** The element is shown by a :hover rule (a hover swap): it is not shown on load. Absent otherwise. */
  hover?: true;
  /** The element is shown after an interaction (a tooltip, menu, dialog, popover, or a closed-state wrapper a component opens). */
  revealed?: true;
  /** The element's box is inside the vertical lazy band at the snapshot (see LAZY_BAND_PX): loading="lazy" loads it at once there. */
  inBand?: true;
  /** The element is clipped by an overflow:hidden box that is not a scroll container (a transform or marquee track, or any clipping row):
   * the deferral is unverified, so the hint hedges its advice. */
  bandHedged?: true;
  /** The clipping box is a carousel, marquee or slider (by its class names): only then does the advice name a carousel. */
  carousel?: true;
  /** The clipping box is collapsed (zero height, or a max-height under overflow hidden): the element is hidden until it is opened. */
  collapsed?: true;
  /**
   * The element is hidden in the light colour scheme and shown in the dark one (a theme logo). Set by markThemeAtStep on the light
   * read at the viewports where the dark read shows it; absent otherwise. Such an element is not a never-shown one.
   */
  theme?: true;
  /** A hidden element's own and ancestors' class attributes (nearest first; a data-theme ancestor carries a marker): see isThemePair. */
  themeClasses?: string[];
  /** The <source> elements of the <picture> the image sits in (type, srcset and media), when it sits in one: see servedCandidatesOf. */
  sources?: PictureSource[];
  /** Hidden at the snapshot and not re-read (past REVEAL_CAP): its reason is the snapshot's, unverified. */
  unstable?: "unknown";
}

/**
 * Why an image the browser loaded is not shown at a viewport: display:none on it or an ancestor, visibility:hidden on it,
 * opacity 0 on it or an ancestor, a zero-size box, or a box outside its overflow:hidden (or clip) ancestor, such as an
 * offscreen slide of a carousel track.
 */
export type HiddenReason = "display" | "visibility" | "opacity" | "zero-size" | "clipped";

/** What the browser reads to find an image in the source: a React owner trace, a test id, an alt text and a DOM path. */
export interface ObservedLocator {
  testid?: string;
  alt?: string;
  selector: string;
  owners: OwnerTrace[];
  /**
   * Where the owner components are defined: each owner's function location, mapped to its chunk (the debugger's
   * [[FunctionLocation]], nearest first). Read only for the images a locate asks for (see observeViewport).
   */
  functionLocations?: StackFrame[];
  /**
   * The component files above an image (Vue's dev build: type.__file, nearest first, absolute). A text search (locate-text.ts)
   * narrows its candidates to these files. Absent on the other stacks.
   */
  frameworkFiles?: string[];
}

/**
 * One <video> element at one viewport. Only the page's own file sources are kept: a blob, media-stream or adaptive (HLS,
 * DASH) source, or an empty one, is dropped in the browser (see isOutOfScopeVideo), so it never reaches Node.
 */
export interface ObservedVideo {
  /** Position among all <video> elements of the page, in document order (the dropped ones keep their place). */
  index: number;
  currentSrc: string;
  /** The <source> children, in order. A data: URI is shown as "data:". */
  sources: { src: string; type?: string; media?: string }[];
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  playsinline: boolean;
  controls: boolean;
  /** The preload attribute, or "" when absent. */
  preload: string;
  /** The poster URL (a data: URI is shown as "data:"). */
  poster?: string;
  paused: boolean;
  /** The MediaError code when the element failed (4: the source is not supported or cannot be decoded). Absent when none. */
  errorCode?: number;
  renderedWidth: number;
  renderedHeight: number;
  /** The intrinsic width of the file the browser plays (videoWidth). Absent when no metadata was loaded. */
  videoWidth?: number;
  inFirstViewport: boolean;
  /**
   * Not displayed at this viewport: display none, visibility hidden, opacity 0, a zero-size box, a box clipped by an overflow
   * ancestor, or inside a closed details, a tab panel or a hidden subtree (see hiddenReasonOf). A light read reads the
   * display, visibility and box only.
   */
  hidden: boolean;
  /** Why the video is not shown, when it is hidden (see HiddenReason). Absent for a shown video and in a light read. */
  hiddenReason?: HiddenReason;
  /** The video is in a tab panel, a hidden subtree, an aria-hidden one or a closed details, at this viewport. */
  inPanel?: true;
  /** The video is shown by a :hover rule (a hover swap), so it is not shown on load. */
  hover?: true;
  /** The video is shown after an interaction (a tooltip, menu, dialog or popover), so it is not shown on load. */
  revealed?: true;
  /** Hidden at the snapshot and not re-read (past REVEAL_CAP): its reason is the snapshot's, unverified. */
  unstable?: "unknown";
  locator: ObservedLocator;
}

/**
 * The bytes of one media URL: the union of the byte ranges the page received for it, over all its media responses (200s
 * and 206s alike). A looping video re-requests the same ranges, so a sum would count the file once per loop; the union
 * counts each byte once. A response without a Content-Range covers [0, bytes). The union is capped at the file's total
 * when a Content-Range gave one. Each response counts the browser's encoded body size once it has finished (sizes), so
 * chunked framing is included; the headers are the fallback. The body is never read, since a video can be far too big to
 * buffer.
 */
export interface MediaRecord {
  url: string;
  contentType?: string;
  /** The union of `ranges`, capped at `total`. */
  bytes: number;
  /** The status of the last response for the URL. */
  status: number;
  /** The merged byte ranges received, as [start, end) pairs, ascending. */
  ranges?: [number, number][];
  /** The full file length, from a Content-Range total, when a response gave one. */
  total?: number;
}

/**
 * The page's largest contentful paint, as the page stood before its first scroll: an image (its index among the page's
 * <img> elements, the same index as ObservedImage.index), another element, or none (no LCP entry).
 */
export type LcpObservation =
  | { kind: "image"; index: number }
  /** `inHtml`: the URL is named in the served HTML (an inline style, an <img>, a preload), so it is found early. */
  | { kind: "other"; url?: string; inHtml?: true }
  | { kind: "none" };

/** The most owner components whose function location is read per image (nearest first). */
export const MAX_FUNCTION_LOCATIONS = 8;

export interface ResponseRecord {
  url: string;
  contentType?: string;
  /** Response body length: the bytes the browser transferred (the Content-Length header in a light observation). */
  bytes: number;
  /** Served from the browser's cache with no body: bytes is the URL's size from its first fetch in the same scan (cached-sizes.ts). */
  cached?: true;
  /** False when a light observation found no Content-Length: `bytes` is then 0 and not a measurement. */
  bytesKnown?: boolean;
  buffer?: Buffer;
  pixels?: PixelSize;
}

export interface ViewportObservation {
  viewport: Viewport;
  /** "fresh": the page was loaded for this viewport. "resized": the open page of its load group was changed to it (see readGroup). */
  load: "fresh" | "resized";
  status?: number;
  /** The URL the page ends on, after any navigation of its own. Absent in old observations: the page URL. */
  finalUrl?: string;
  /** True when the page's `load` event did not come within the cap; the figures were taken anyway. */
  loadTimedOut?: boolean;
  /** The page's LCP, read before the scroll: a fresh load's viewport only (see readLcp). Absent for a resized viewport. */
  lcp?: LcpObservation;
  blocked: boolean;
  /** Requests the browser was stopped from making (the page is public and they reach a blocked address). */
  blockedRequests: number;
  /** Requests to other sites that were aborted by the third-party policy (see third-party.ts). */
  thirdPartyBlocked?: number;
  nextjs: boolean;
  images: ObservedImage[];
  /**
   * Candidates that were not re-read because the viewport was past REVEAL_CAP. Their hidden reason is the snapshot's, and
   * each is flagged unstable: "unknown". Absent in a light read.
   */
  revealCapped?: number;
  /**
   * The hosts the egress proxy could not resolve during this page load (a name a browser may still load). Their pages' hidden
   * copies are unverified (unstable: "unknown"). Absent when every name resolved.
   */
  unresolvedHosts?: string[];
  /** The elements with a CSS background image (none in a light read). */
  backgrounds?: ObservedBackground[];
  /** The page's <video> elements with a file source, in document order (none in a light read). */
  videos?: ObservedVideo[];
  /** The media responses of the page load, by URL (see MediaRecord). Video bodies are never read. */
  media?: Map<string, MediaRecord>;
  /** Stylesheets the page links that the server refused or the browser could not load (their styles are not applied): zero on a sound page. */
  stylesheetsFailed?: number;
  /** The hosts of those stylesheets (distinct, no paths or query strings). */
  stylesheetHosts?: string[];
  /** Linked stylesheets the browser applied (answered below 400) in this view's scan: with stylesheetsFailed, a partly styled page is told from an unstyled one. */
  stylesheetsLoaded?: number;
  /** Every image response of the page view, by URL. */
  responses: Map<string, ResponseRecord>;
  /** Every other response of the page view (not media, not a light read): the resource analyzers' input (see resources/). */
  resources?: ResourceRecord[];
  /** The page's load event in epoch ms, with the resources (see resources/phase.ts LATE_AFTER_LOAD_MS). Absent in a light read. */
  loadedAt?: number;
  /** What the page shows, read once after the scroll (see resources/capture.ts). Absent in a light read. */
  pageContext?: PageContextData;
  /** The JS and CSS coverage of the load group, read after its last viewport (see js/capture.ts). On the last read of the group. */
  coverage?: CoverageRead;
  /** The dev-server index's read of the view and the body digests the page had loaded by then (indexOn scans only). */
  index?: { read: PageOwnerRead; digests: string[] };
}

/**
 * The browser's requests are guarded in two layers, for every scan (a local target gets the same layers, with private
 * addresses allowed):
 * - the route guard decides the URL of each request and aborts a refused one, and it blocks refused websockets;
 * - the egress proxy (egress-proxy.ts) carries every request and tunnel the browser makes. It checks each destination at
 *   connect time, so every redirect hop, subresource and CONNECT is checked, and DNS rebinding cannot move a connection
 *   to a refused address. A refused request is dropped and counted as blocked.
 * Failing to decide counts as blocked. The Node-side fetcher (originals, candidates, robots, sitemaps) is checked at
 * connect time too, with each redirect hop checked.
 */
export interface RequestGuard {
  isBlocked(url: string): Promise<boolean>;
  /** What the egress proxy checks each destination against. */
  policy: EgressPolicy;
  /** Third-party requests the browser is stopped from making (see third-party.ts). */
  thirdParty: ThirdPartyPolicy;
}

/** A navigation that destroyed the page's execution context in the middle of a read: the read is taken again. */
function isNavigationError(err: unknown): boolean {
  return err instanceof Error && /Execution context was destroyed|Frame was detached/i.test(err.message);
}

interface PageView {
  seen: { nextjs: boolean; images: ObservedImage[]; backgrounds: ObservedBackground[]; videos: ObservedVideo[]; revealCapped: number };
  html: string;
  /** The LCP read before the scroll (fresh loads only). */
  lcp?: LcpObservation;
}

/** A Playwright storage state: cookies and local storage of a logged-in session. */
export type StorageState = NonNullable<BrowserContextOptions["storageState"]>;

/** Ancestors walked for the layout chain of an image (the image itself included). */
export const LAYOUT_DEPTH = 15;
/** React owners read per image, nearest first. */
export const MAX_OWNERS = 8;

/**
 * Whether a <video> source is out of scope: a blob or media-stream URL (made by the page, not a file), an adaptive stream
 * (HLS .m3u8 or DASH .mpd, with or without a query string), or no source at all. readView applies the same rule in the
 * browser, before a video leaves the page, so the rule is written there too.
 */
export function isOutOfScopeVideo(src: string): boolean {
  return src.trim() === "" || /^(blob|mediastream):/i.test(src) || /\.(m3u8|mpd)(?:[?#]|$)/i.test(src);
}

/**
 * The bytes a media response carries, from its headers: Content-Length, else the span of Content-Range (`bytes a-b/total`
 * is b - a + 1). Undefined when neither gives a length. The body is never read.
 */
export function mediaBytesOf(headers: Record<string, string>): number | undefined {
  const length = headers["content-length"];
  if (length !== undefined && /^\d+$/.test(length.trim())) return Number(length);
  const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec((headers["content-range"] ?? "").trim());
  if (range && Number(range[2]) >= Number(range[1])) return Number(range[2]) - Number(range[1]) + 1;
  return undefined;
}

/**
 * The start and the total of a Content-Range header (`bytes a-b/total`), when it has them. Undefined fields when the
 * header is absent or does not parse (a 200 has none, so its bytes start at 0).
 */
export function contentRangeOf(headers: Record<string, string>): { start?: number; total?: number } {
  const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec((headers["content-range"] ?? "").trim());
  if (!range) return {};
  const total = range[3] === "*" ? undefined : Number(range[3]);
  return { start: Number(range[1]), ...(total !== undefined ? { total } : {}) };
}

/**
 * The bytes a media response delivered. The browser's own count of its body when it has one (`sizes`, for a response that
 * finished or was cut short and reports it). Else the bytes that arrived (`received`), capped at the response's span: a range
 * response the browser stopped reading early has a span (the whole remaining file) far above what arrived, so the span is
 * never the figure on its own. Undefined span: the received bytes alone.
 */
export function mediaReceivedBytes(input: { sizes?: number; received: number; span: number }): number {
  if (input.sizes !== undefined && input.sizes > 0) return input.sizes;
  if (input.received <= 0) return 0;
  return input.span > 0 ? Math.min(input.received, input.span) : input.received;
}

/** Merges [start, end) ranges into the ascending, disjoint list that covers the same bytes. */
export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/**
 * Adds one media response's bytes to the page load's map (see readGroup). The response covers [start, start + bytes) (a
 * 200 starts at 0), so a re-request of bytes already received adds nothing: the figure is the union of the ranges, capped
 * at the file's total when one is known. The status and content type are the last ones seen. Every media response counts,
 * a 200 as well as a 206 (a server that ignores Range sends the whole file, and the bytes the page moved are the union).
 */
export function addMediaResponse(
  media: Map<string, MediaRecord>,
  response: { url: string; status: number; contentType?: string; bytes: number; start?: number; total?: number },
): void {
  const prev = media.get(response.url);
  const start = response.start ?? 0;
  const ranges = mergeRanges([...(prev?.ranges ?? []), [start, start + response.bytes]]);
  const total = response.total ?? prev?.total;
  const union = ranges.reduce((sum, [a, b]) => sum + (b - a), 0);
  media.set(response.url, {
    url: response.url,
    contentType: response.contentType ?? prev?.contentType,
    bytes: total !== undefined ? Math.min(union, total) : union,
    status: response.status,
    ranges,
    ...(total !== undefined ? { total } : {}),
  });
}

/**
 * The most candidates per viewport that are re-read after a scroll (see readView): an opacity, clipped or zero-size copy.
 * A candidate past the cap keeps its snapshot reason, and the page counts it (ViewportObservation.revealCapped).
 */
export const REVEAL_CAP = 60;

/**
 * The vertical distance from the viewport within which Chrome loads a loading="lazy" image at once (its fast-connection threshold).
 * An image inside this band is loaded even when it is clipped: lazy does not defer it (see HiddenAction "render-on-demand").
 */
export const LAZY_BAND_PX = 1250;

/** The wait between the snapshot and the second read of a hidden candidate (see readView): it must span a toggle period. */
export const REVEAL_STABLE_MS = 1000;

/** The wait after the scroll pass, before the last read: a fade the scroll started has finished by then. */
export const REVEAL_SETTLE_MS = 800;

/** The candidates of a page's viewports that were past REVEAL_CAP (not re-read after a scroll), summed. */
function revealCappedOf(observations: ViewportObservation[]): number {
  return observations.reduce((sum, obs) => sum + (obs.revealCapped ?? 0), 0);
}

/**
 * One read of the page as it stands: its images and whether it is a Next.js app. `quick` takes no stability pass (see
 * settledView): every hidden copy it finds is unverified.
 */
export async function readView(page: Page, light = false, withVideos = false, quick = false): Promise<PageView> {
  const seen = await page.evaluate(
    async ({ depth, maxOwners, maxBackgrounds, maxValue, light, withVideos, revealCap, revealWait, revealSettle, reveal, lazyBand }) => {
      const num = (value: string): number => {
        const n = parseFloat(value);
        return Number.isFinite(n) ? n : 0;
      };
      // Frames in React, Next or the bundler runtime are not the app's own source.
      const NOT_APP = /node_modules|react-dom|react-server|react\/jsx|next[\/_.-]dist|scheduler|webpack\/runtime|turbopack/i;
      const FRAME = /((?:https?|file|webpack-internal|turbopack):\/\/[^\s)]+?):(\d+):(\d+)/g;
      const appFrames = (stack: string | undefined): StackFrame[] => {
        const out: StackFrame[] = [];
        for (const m of (stack ?? "").matchAll(FRAME)) {
          if (NOT_APP.test(m[1])) continue;
          out.push({ url: m[1], line: Number(m[2]), col: Number(m[3]) });
          if (out.length === 4) break;
        }
        return out;
      };
      interface Fiber {
        type?: unknown;
        return?: Fiber | null;
        _debugOwner?: Fiber | null;
        _debugStack?: { stack?: string } | null;
        _debugSource?: { fileName?: string; lineNumber?: number } | null;
      }
      const typeName = (t: unknown): string | undefined => {
        if (!t || typeof t === "string") return undefined;
        if (typeof t === "function") return (t as { displayName?: string }).displayName || t.name || undefined;
        const o = t as { displayName?: string; render?: unknown; type?: unknown };
        return o.displayName || typeName(o.render) || typeName(o.type);
      };
      // The fiber of the image, or of its nearest ancestor within five levels (React keys the DOM node by fiber).
      const fiberOf = (el: Element): Fiber | undefined => {
        let cur: Element | null = el;
        for (let i = 0; i < 5 && cur; i++) {
          const key = Object.keys(cur).find((k) => k.startsWith("__reactFiber$"));
          if (key) return (cur as unknown as Record<string, Fiber>)[key];
          cur = cur.parentElement;
        }
        return undefined;
      };
      // Walks _debugOwner (the component that created each element), then return where that is missing.
      // A server-created component has no type name in the browser; its stack's first named frame is the function's.
      const stackName = (stack: string | undefined): string | undefined => /\n\s+at ([A-Z][\w$]*) \(/.exec(stack ?? "")?.[1];
      const ownersOf = (start: Fiber | undefined): OwnerTrace[] => {
        const owners: OwnerTrace[] = [];
        let cur: Fiber | null | undefined = start;
        for (let hops = 0; cur && owners.length < maxOwners && hops < 200; hops++) {
          const name = typeName(cur.type) ?? stackName(cur._debugStack?.stack);
          const component = name !== undefined && /^[A-Z]/.test(name) ? name : undefined;
          const frames = appFrames(cur._debugStack?.stack);
          const src = cur._debugSource;
          const source = src?.fileName ? { file: src.fileName, line: src.lineNumber ?? 0 } : undefined;
          if (component !== undefined || frames.length > 0 || source !== undefined) {
            owners.push({ name: component, source, frames });
          }
          cur = cur._debugOwner ?? cur.return;
        }
        return owners;
      };
      // Vue (dev): the component files above an element, nearest first (type.__file, set by the dev build). Empty on other stacks.
      const frameworkFilesOf = (el: Element): string[] => {
        const files: string[] = [];
        let inst = (el as unknown as { __vueParentComponent?: { type?: { __file?: unknown }; parent?: unknown } }).__vueParentComponent;
        for (let hops = 0; inst && files.length < maxOwners && hops < 60; hops++) {
          const file = inst.type?.__file;
          if (typeof file === "string" && file.length > 0 && file.length <= 1024 && !files.includes(file)) files.push(file);
          inst = inst.parent as typeof inst;
        }
        return files;
      };
      const cssPath = (el: Element): string => {
        const parts: string[] = [];
        let cur: Element | null = el;
        for (let i = 0; i < 6 && cur && cur.tagName !== "HTML"; i++) {
          const node: Element = cur;
          const tag = node.tagName.toLowerCase();
          if (/^[A-Za-z][\w-]*$/.test(node.id)) {
            parts.unshift(`${tag}#${node.id}`);
            break;
          }
          const parent: Element | null = node.parentElement;
          const siblings = parent ? Array.from(parent.children).filter((c) => c.tagName === node.tagName) : [node];
          parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag);
          cur = parent;
        }
        return parts.join(" > ");
      };
      // The columns an item spans, from its computed grid lines (a line is a number, "span N" or "auto"; -1 is the last line).
      const gridSpanOf = (start: string, end: string, cols: number): number => {
        const line = (v: string): number | undefined => (/^-?\d+$/.test(v) ? Number(v) : undefined);
        const spanOf = (v: string): number | undefined => {
          const m = /^span (\d+)$/.exec(v);
          return m ? Number(m[1]) : undefined;
        };
        const s = line(start);
        const e = line(end);
        if (s !== undefined && e !== undefined) return Math.max(1, (e < 0 ? cols + e + 2 : e) - s);
        if (s !== undefined && spanOf(end) !== undefined) return spanOf(end) as number;
        return spanOf(start) ?? 1;
      };
      // The image, then its ancestors up to the root. display: contents and inline wrappers do not constrain width: skipped.
      const layoutOf = (img: Element): LayoutChainData => {
        const nodes: LayoutNode[] = [];
        const skipped: string[] = [];
        let el: Element | null = img;
        while (el && nodes.length < depth) {
          const cs = getComputedStyle(el);
          if (el !== img && (cs.display === "contents" || cs.display === "inline")) {
            skipped.push(`${el.tagName.toLowerCase()}: display ${cs.display}`);
          } else {
            const paddingX = num(cs.paddingLeft) + num(cs.paddingRight);
            const borderX = num(cs.borderLeftWidth) + num(cs.borderRightWidth);
            const marginL = num(cs.marginLeft);
            const marginR = num(cs.marginRight);
            const maxWidth = cs.maxWidth.endsWith("px") ? num(cs.maxWidth) : undefined;
            const outer = cs.width === "auto" ? el.getBoundingClientRect().width : num(cs.width);
            const width = cs.boxSizing === "border-box" ? outer - paddingX - borderX : outer;
            const node: LayoutNode = {
              tag: el.tagName.toLowerCase(),
              classes: Array.from(el.classList).slice(0, 3).join(" "),
              width: Math.round(width * 100) / 100,
              paddingX,
              borderX,
              // A max-width with equal side margins is a centred box: its margins are auto and the max-width does the work.
              marginX: maxWidth !== undefined && marginL === marginR ? 0 : marginL + marginR,
              display: cs.display,
              flexBasis: cs.flexBasis,
              borderBox: cs.boxSizing === "border-box",
            };
            if (maxWidth !== undefined) node.maxWidth = maxWidth;
            if (cs.display === "grid") {
              const tracks = cs.gridTemplateColumns === "none" ? [] : cs.gridTemplateColumns.split(/\s+/).map(num);
              node.gridCols = tracks.length;
              node.gridUniform = tracks.length > 0 && tracks.every((t) => Math.abs(t - tracks[0]) <= 0.5);
            }
            if (cs.display === "grid" || cs.display === "flex") node.gap = num(cs.columnGap);
            if (cs.display === "flex") {
              node.flexDirection = cs.flexDirection;
              node.flexGrow = num(cs.flexGrow);
            }
            // The columns this item spans in a grid parent (grid-column: 1 / -1 spans all of them).
            const parentStyle = el.parentElement ? getComputedStyle(el.parentElement) : undefined;
            if (parentStyle?.display === "grid") {
              const cols = parentStyle.gridTemplateColumns === "none" ? 0 : parentStyle.gridTemplateColumns.split(/\s+/).length;
              node.gridSpan = gridSpanOf(cs.gridColumnStart, cs.gridColumnEnd, cols);
            }
            nodes.push(node);
          }
          el = el.parentElement;
        }
        return { nodes, skipped, truncated: el !== null };
      };
      const nextjs = document.querySelector('img[data-nimg], script[src*="/_next/"], link[href*="/_next/"]') !== null;
      // Why an image is not shown, if it is not (see HiddenReason). Read in full reads only: a light read has no use for it.
      // The selectors of the :hover rules that swap what is shown (a rule setting display, visibility or opacity), with the
      // :hover taken out: an element they match is shown on hover, not on load.
      const hoverSelectors: string[] = [];
      const collectHover = (rules: CSSRuleList): void => {
        for (const rule of Array.from(rules)) {
          if (hoverSelectors.length >= 2000) return;
          if (rule instanceof CSSStyleRule) {
            if (rule.selectorText.includes(":hover") && (rule.style.display || rule.style.visibility || rule.style.opacity)) {
              hoverSelectors.push(rule.selectorText.replace(/:hover/g, ""));
            }
          } else if ("cssRules" in rule) {
            collectHover((rule as CSSGroupingRule).cssRules);
          }
        }
      };
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          collectHover(sheet.cssRules);
        } catch {
          // A cross-origin sheet has no readable rules.
        }
      }
      const hoverSwap = (el: Element): boolean => hoverSelectors.some((selector) => {
        try {
          return el.matches(selector);
        } catch {
          return false;
        }
      });
      // A carousel, marquee or slider by its class names as whole tokens (a token is the class, or its prefix before a "-" or "_": "sticker"
      // and "range-slider" are not), or by aria-roledescription, on the element or one of its three nearest ancestors.
      const CAROUSEL_TOKEN = /^(carousel|marquee|slider|swiper|embla|slick|splide|ticker)([-_]|$)/i;
      const carouselLike = (e: Element): boolean =>
        e.getAttribute("aria-roledescription")?.trim().toLowerCase() === "carousel" ||
        e.hasAttribute("data-carousel") ||
        (e.getAttribute("class") ?? "").split(/\s+/).some((token) => CAROUSEL_TOKEN.test(token));
      const carouselNear = (e: Element): boolean => {
        let node: Element | null = e;
        for (let depth = 0; node !== null && depth <= 3; depth++, node = node.parentElement) if (carouselLike(node)) return true;
        return false;
      };
      const hiddenReasonOf = (img: Element, rect: DOMRect): { reason: HiddenReason; inPanel: boolean; hover: boolean; revealed: boolean; inBand: boolean; bandHedged: boolean; carousel: boolean; collapsed: boolean } | undefined => {
        let displayNone = false;
        let opacityZero = false;
        let inPanel = false;
        let clipped = false;
        // The nearest box that clips the element sideways (its horizontal extent, and whether it is a scroll container or an
        // overflow hidden/clip box: a transform or marquee track is not), and whether any clipping box is an overflow hidden one.
        let clipX: { left: number; right: number } | undefined;
        let clipKind: "clip" | "scroll" | undefined;
        let clipCarousel: boolean | undefined;
        let clipCollapsed: boolean | undefined;
        for (let el: Element | null = img; el !== null; el = el.parentElement) {
          const s = getComputedStyle(el);
          // content-visibility: hidden keeps the box (a closed <details> does) but skips the rendering: not shown either.
          if (s.display === "none" || s.getPropertyValue("content-visibility") === "hidden") displayNone = true;
          if (s.opacity === "0") opacityZero = true;
          // A tab panel, a hidden subtree, an aria-hidden one, or the content of a closed <details> (rendered when it opens).
          if (el.getAttribute("role") === "tabpanel" || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") inPanel = true;
          // The content of a closed <details> is not rendered (Chrome skips it with a pseudo-element, so the box is laid out
          // and only the content is not shown); the summary stays visible.
          if (el.tagName === "DETAILS" && !el.hasAttribute("open") && img.closest("summary") === null) {
            inPanel = true;
            displayNone = true;
          }
          // The root's overflow is the viewport's (it propagates from html or body), so it clips nothing: only the ancestors between.
          const root = el === document.documentElement || el === document.body;
          // A scroll container (auto or scroll) hides what lies past its box until the user scrolls there, so an element outside it is not
          // shown on load either (Fable review 6: a scroll-snap carousel's slides). Clip (hidden) boxes count the same way.
          const clips = /^(hidden|clip|auto|scroll)$/.test(s.overflowX) || /^(hidden|clip|auto|scroll)$/.test(s.overflowY);
          if (!root && el !== img && clips) {
            const box = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0 && (rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom)) {
              clipped = true;
              // The first (nearest) box that hides it decides its kind, from the axis it hides the element on: a box with overflow-x hidden
              // and overflow-y visible computes overflow-y to auto, which is not a scroll along the axis that clips (Fable review 1).
              const sideways = rect.right <= box.left || rect.left >= box.right;
              const scrolls = /^(auto|scroll)$/.test(sideways ? s.overflowX : s.overflowY);
              clipKind ??= scrolls ? "scroll" : "clip";
              clipCarousel ??= carouselNear(el);
              clipCollapsed ??= box.height === 0 || (s.maxHeight !== "none" && /^(hidden|clip)$/.test(s.overflowY));
              if (clipX === undefined && (rect.right <= box.left || rect.left >= box.right)) clipX = { left: box.left, right: box.right };
            }
          }
        }
        const own = getComputedStyle(img);
        const reason: HiddenReason | undefined = displayNone
          ? "display"
          : own.visibility === "hidden" || own.visibility === "collapse"
            ? "visibility"
            : opacityZero
              ? "opacity"
              : rect.width === 0 || rect.height === 0
                ? "zero-size"
                : clipped
                  ? "clipped"
                  : undefined;
        // Revealed by an interaction (a hover, focus or click opens it): a tooltip, menu, dialog or popover, or a state wrapper that
        // a component opens. Such an element is shown after the user acts, so it gets "load on demand", never "remove it" (radix-website 2).
        // A [data-state] wrapper counts only when its state is a closed one (an open accordion or tab keeps its content shown).
        const revealedByInteraction = img.closest('dialog, [role="tooltip"], [role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], [role="alertdialog"], [popover], [data-state="closed"], [data-state="hidden"], [data-state="inactive"], [data-radix-popper-content-wrapper], [data-radix-navigation-menu-viewport]') !== null;
        // The lazy band is measured on both axes (Chrome 121+ applies it to horizontal scroll containers too). Vertically it is the
        // viewport's; horizontally it is the box that clips the element sideways (a scroll container), or the viewport. An element
        // within the band on both axes is loaded at once by loading="lazy", so lazy defers nothing there (rc5).
        const box = clipX ?? { left: 0, right: window.innerWidth };
        const dy = Math.max(0, rect.top - window.innerHeight, -rect.bottom);
        const dx = Math.max(0, box.left - rect.right, rect.left - box.right);
        const inBand = dy <= lazyBand && dx <= lazyBand;
        // Clipped by an overflow hidden box that is not a scroll container (a transform or marquee track): lazy does not defer it in practice,
        // so the advice is hedged. Set only for a clipped element (not one hidden some other way).
        const bandHedged = reason === "clipped" && clipKind === "clip";
        const carousel = reason === "clipped" && clipCarousel === true;
        const collapsed = reason === "clipped" && clipCollapsed === true;
        return reason === undefined ? undefined : { reason, inPanel, hover: hoverSwap(img), revealed: revealedByInteraction, inBand, bandHedged, carousel, collapsed };
      };
      // The repeated list of an image (see ObservedImage.listGroup): the siblings are read once per list, keyed by each sibling.
      const listCache = new Map<Element, { items: number; inFirstViewport: number }>();
      const listGroupOf = (el: Element): { items: number; inFirstViewport: number } | undefined => {
        let node: Element | null = el;
        for (let depth = 0; node && depth < 4; depth++) {
          const parent: Element | null = node.parentElement;
          if (parent === null) break;
          const current: Element = node;
          const cls = current.getAttribute("class") ?? "";
          const siblings = Array.from(parent.children).filter((c) => c.tagName === current.tagName && (c.getAttribute("class") ?? "") === cls);
          if (siblings.length >= 2) {
            let group = listCache.get(current);
            if (group === undefined) {
              const inFirstViewport = siblings.filter((s) => {
                const r = s.getBoundingClientRect();
                return r.bottom > 0 && r.top < window.innerHeight;
              }).length;
              group = { items: siblings.length, inFirstViewport };
              for (const s of siblings) listCache.set(s, group);
            }
            return group;
          }
          node = parent;
        }
        return undefined;
      };
      // The class attributes of an element and its ancestors, for the colour-scheme pair check (theme-pair.ts runs on these in Node).
      // Always the same layout (theme-pair.ts reads it by position): the element, its four nearest ancestors (blank past the top),
      // then <html> and <body>, the only colour-scheme roots. A data-theme attribute is appended as a marker.
      const classOf = (node: Element | null): string => (node === null ? "" : `${node.getAttribute("class") ?? ""}${node.hasAttribute("data-theme") ? " data-theme" : ""}`);
      const themeClassesOf = (el: Element): string[] => {
        const out: string[] = [];
        let node: Element | null = el;
        for (let depth = 0; depth <= 4; depth++) {
          out.push(classOf(node));
          node = node?.parentElement ?? null;
        }
        out.push(classOf(document.documentElement), classOf(document.body));
        return out;
      };
      // The <source> children of the picture an image sits in (type and srcset), in order.
      // The sizes the served file is chosen by: the img's own, else the <source> that holds the served file (not the first source with a
      // sizes attribute: another source's sizes do not apply to the file the browser loaded, Fable review 8).
      const pictureSizesOf = (el: HTMLImageElement): string | undefined => {
        const own = el.getAttribute("sizes");
        if (own !== null) return own;
        const picture = el.closest("picture");
        if (picture === null) return undefined;
        const served = el.currentSrc;
        const holds = (source: Element): boolean =>
          (source.getAttribute("srcset") ?? "").split(",").some((part) => {
            const url = part.trim().split(/\s+/)[0];
            if (!url) return false;
            try {
              return new URL(url, document.baseURI).href === served;
            } catch {
              return false;
            }
          });
        const source = Array.from(picture.querySelectorAll("source[sizes]")).find(holds);
        return source?.getAttribute("sizes") ?? undefined;
      };
      const pictureSourcesOf = (el: HTMLImageElement): { type: string; srcset: string; media: string }[] => {
        const picture = el.closest("picture");
        if (picture === null) return [];
        return Array.from(picture.querySelectorAll(":scope > source"), (src) => ({
          type: src.getAttribute("type") ?? "",
          srcset: src.getAttribute("srcset") ?? "",
          media: src.getAttribute("media") ?? "",
        }));
      };
      const images = Array.from(document.querySelectorAll("img"), (img, index) => {
        const rect = img.getBoundingClientRect();
        const hidden = light ? undefined : hiddenReasonOf(img, rect);
        const listGroup = light ? undefined : listGroupOf(img);
        // Read once per image, and only on a light read (a locate): a scan does not need the component files.
        const frameworkFiles = light ? frameworkFilesOf(img) : [];
        return {
          index,
          currentSrc: img.currentSrc,
          renderedWidth: rect.width,
          renderedHeight: rect.height,
          srcset: img.getAttribute("srcset") ?? "",
          ...(img.closest("picture") !== null ? { sources: pictureSourcesOf(img) } : {}),
          // A <picture>'s sizes sit on its <source> elements when the img has none (shadcn-svelte-rc5 1, svelte-dev-rc5 1).
          sizes: pictureSizesOf(img),
          classes: img.getAttribute("class") ?? "",
          nextImage: img.hasAttribute("data-nimg"),
          inFirstViewport: rect.bottom > 0 && rect.top < window.innerHeight,
          lazy: img.loading === "lazy",
          ...(Number.parseInt(img.getAttribute("width") ?? "", 10) > 0 ? { attrWidth: Number.parseInt(img.getAttribute("width") ?? "", 10) } : {}),
          ...(img.getAttribute("fetchpriority") ? { fetchpriority: (img.getAttribute("fetchpriority") as string).toLowerCase() } : {}),
          ...(hidden !== undefined
            ? { hidden: hidden.reason, ...(hidden.inPanel ? { inPanel: true as const } : {}), ...(hidden.hover ? { hover: true as const } : {}), ...(hidden.revealed ? { revealed: true as const } : {}) }
            : {}),
          // Read at the snapshot (the position the page loads at), not after the scroll pass that centres each candidate.
          ...(hidden?.inBand === true ? { inBand: true as const } : {}),
          ...(hidden?.bandHedged === true ? { bandHedged: true as const } : {}),
          ...(hidden?.carousel === true ? { carousel: true as const } : {}),
          ...(hidden?.collapsed === true ? { collapsed: true as const } : {}),
          ...(hidden !== undefined ? { themeClasses: themeClassesOf(img) } : {}),
          layout: light ? undefined : layoutOf(img),
          ...(listGroup !== undefined ? { listGroup } : {}),
          locator: {
            testid: img.closest("[data-testid]")?.getAttribute("data-testid") ?? undefined,
            alt: img.getAttribute("alt")?.slice(0, 120) ?? undefined,
            selector: cssPath(img),
            owners: ownersOf(fiberOf(img)),
            ...(frameworkFiles.length > 0 ? { frameworkFiles } : {}),
          },
        };
      });
      // CSS background images: the elements whose computed background-image names a file (a gradient or none is not one).
      // Light reads (locate, sizes-only) take none. Inline data: URIs are replaced before they leave the browser.
      const NO_BACKGROUND = new Set(["IMG", "SVG", "PICTURE", "SOURCE", "SCRIPT", "STYLE", "LINK", "META", "HEAD", "TITLE", "NOSCRIPT", "IFRAME", "OBJECT", "VIDEO"]);
      const backgrounds: ObservedBackground[] = [];
      if (!light) {
        for (const el of Array.from(document.querySelectorAll("*"))) {
          if (backgrounds.length >= maxBackgrounds) break;
          if (NO_BACKGROUND.has(el.tagName.toUpperCase())) continue;
          const cs = getComputedStyle(el);
          const value = cs.backgroundImage;
          if (!value || value === "none" || !/url\(|image-set\(/.test(value)) continue;
          const rect = el.getBoundingClientRect();
          const hiddenInfo = hiddenReasonOf(el, rect);
          // The element's own fiber only: an ancestor's owner would name a component that does not draw this background.
          const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
          backgrounds.push({
            index: backgrounds.length,
            selector: cssPath(el),
            classes: el.getAttribute("class") ?? "",
            testid: el.closest("[data-testid]")?.getAttribute("data-testid") ?? undefined,
            owners: ownersOf(fiberKey ? (el as unknown as Record<string, Fiber>)[fiberKey] : undefined),
            width: rect.width,
            height: rect.height,
            // Hidden: the reason (see hiddenReasonOf). A hidden layer is measured only when its file was downloaded.
            hidden: hiddenInfo !== undefined,
            ...(hiddenInfo !== undefined
              ? { hiddenReason: hiddenInfo.reason, ...(hiddenInfo.inPanel ? { inPanel: true as const } : {}), ...(hiddenInfo.hover ? { hover: true as const } : {}), ...(hiddenInfo.revealed ? { revealed: true as const } : {}) }
              : {}),
            // Capped here as well: one character over the cap is enough for Node to skip the element.
            backgroundImage: (value.length > maxValue ? value.slice(0, maxValue + 1) : value).replace(/url\((["']?)data:[^)]*\)/g, 'url("data:")'),
            backgroundSize: cs.backgroundSize.slice(0, maxValue + 1),
          });
        }
      }
      // <video> elements with a file source. Blob, media-stream and adaptive sources, and an empty src, are dropped here
      // (the rule of isOutOfScopeVideo, written out because this function cannot import it). A data: URI is replaced
      // before it leaves the browser. A light read takes none unless it asks (a locate joins the dev page's videos: the DOM
      // read is cheap, and no media is read). Only the top document is read: a video in an iframe is not.
      const videos: ObservedVideo[] = [];
      if (!light || withVideos) {
        const OUT_OF_SCOPE = (src: string): boolean => src.trim() === "" || /^(blob|mediastream):/i.test(src) || /\.(m3u8|mpd)(?:[?#]|$)/i.test(src);
        const shortUrl = (url: string): string => (url.startsWith("data:") ? "data:" : url);
        document.querySelectorAll("video").forEach((video, index) => {
          // A src attribute wins: the browser ignores the <source> children then, so they are not read at all.
          const hasSrcAttribute = (video.getAttribute("src") ?? "").trim() !== "";
          const sourceEls = hasSrcAttribute ? [] : Array.from(video.querySelectorAll("source"));
          // The source the browser plays. When it chose none (every source refused, so currentSrc is ""), the src attribute,
          // else the first in-scope <source>. Dropped only when none is in scope.
          const inScope = sourceEls.map((source) => source.src).filter((src) => !OUT_OF_SCOPE(src));
          const playing = video.currentSrc !== "" ? video.currentSrc : hasSrcAttribute ? video.src : (inScope[0] ?? video.src);
          if (OUT_OF_SCOPE(playing)) return;
          const cs = getComputedStyle(video);
          const rect = video.getBoundingClientRect();
          const hiddenInfo = light ? undefined : hiddenReasonOf(video, rect);
          videos.push({
            index,
            currentSrc: shortUrl(playing),
            // The out-of-scope <source> children are left out, as the video itself is when its source is out of scope.
            sources: sourceEls
              .filter((source) => !OUT_OF_SCOPE(source.src))
              .map((source) => ({
                src: shortUrl(source.src),
                type: source.getAttribute("type") ?? undefined,
                media: source.getAttribute("media") ?? undefined,
              })),
            autoplay: video.autoplay,
            muted: video.muted,
            loop: video.loop,
            playsinline: video.hasAttribute("playsinline"),
            controls: video.controls,
            preload: video.getAttribute("preload") ?? "",
            // The attribute, not video.poster: an empty poster="" makes the property the document's own URL.
            poster: video.getAttribute("poster") ? shortUrl(video.poster) : undefined,
            paused: video.paused,
            ...(video.error ? { errorCode: video.error.code } : {}),
            renderedWidth: rect.width,
            renderedHeight: rect.height,
            ...(video.videoWidth > 0 ? { videoWidth: video.videoWidth } : {}),
            inFirstViewport: rect.bottom > 0 && rect.top < window.innerHeight,
            // A full read uses the same check as an image (hiddenReasonOf); a light read keeps the display and box check only.
            hidden: hiddenInfo !== undefined || (light && (cs.display === "none" || cs.visibility === "hidden" || rect.width === 0 || rect.height === 0)),
            ...(hiddenInfo !== undefined
              ? { hiddenReason: hiddenInfo.reason, ...(hiddenInfo.inPanel ? { inPanel: true as const } : {}), ...(hiddenInfo.hover ? { hover: true as const } : {}), ...(hiddenInfo.revealed ? { revealed: true as const } : {}) }
              : {}),
            locator: {
              testid: video.closest("[data-testid]")?.getAttribute("data-testid") ?? undefined,
              selector: cssPath(video),
              owners: ownersOf(fiberOf(video)),
            },
          });
        });
      }
      // Stability: a copy is hidden only when it reads hidden on every read: the snapshot, a read REVEAL_STABLE_MS later with no
      // scroll, and a read after a scroll to it (the same reason each time). A copy that reads shown at any read is shown: a
      // carousel slide that auto-advances, a crossfade, or a fade-in a scroll brings in. The candidates are every hidden copy
      // (images, then videos, in document order); past revealCap per viewport a candidate keeps its snapshot reason and is
      // flagged unstable: "unknown". The scroll pass is one pass over the candidates: each is brought to the centre of the
      // window (the window only, so an overflow box such as a carousel track is not scrolled), read after two frames, and
      // the window is put back at the end. A light read does none of this.
      let revealCapped = 0;
      if (!light) {
        interface Candidate {
          el: Element;
          isVideo: boolean;
          snap: { reason: HiddenReason; inPanel: boolean; hover: boolean; revealed: boolean };
          apply: (info: { reason: HiddenReason; inPanel: boolean; hover: boolean; revealed: boolean } | undefined, unstable: boolean) => void;
        }
        const candidates: Candidate[] = [];
        // A copy the scan's scroll pass saw visible at some step is shown (see MARK_VISIBLE_SCRIPT in measure.ts).
        const seenVisible = (window as unknown as { __imgtuneSeen?: WeakSet<Element> }).__imgtuneSeen;
        document.querySelectorAll("img").forEach((img, index) => {
          const obj = images[index];
          if (obj === undefined || obj.hidden === undefined) return;
          if (seenVisible?.has(img) === true) {
            delete obj.hidden;
            delete obj.inPanel;
            delete obj.hover;
            delete obj.revealed;
            return;
          }
          candidates.push({
            el: img,
            isVideo: false,
            snap: { reason: obj.hidden, inPanel: obj.inPanel === true, hover: obj.hover === true, revealed: obj.revealed === true },
            apply: (info, unstable) => {
              delete obj.hidden;
              delete obj.inPanel;
              delete obj.hover;
              delete obj.revealed;
              if (unstable) (obj as { unstable?: "unknown" }).unstable = "unknown";
              if (info !== undefined) {
                obj.hidden = info.reason;
                if (info.inPanel) obj.inPanel = true;
                if (info.hover) obj.hover = true;
                if (info.revealed) obj.revealed = true;
              }
            },
          });
        });
        document.querySelectorAll("video").forEach((video, index) => {
          const obj = videos.find((v) => v.index === index);
          if (obj === undefined || !obj.hidden || obj.hiddenReason === undefined) return;
          if (seenVisible?.has(video) === true) {
            delete obj.hiddenReason;
            delete obj.inPanel;
            delete obj.hover;
            delete obj.revealed;
            obj.hidden = false;
            return;
          }
          candidates.push({
            el: video,
            isVideo: true,
            snap: { reason: obj.hiddenReason, inPanel: obj.inPanel === true, hover: obj.hover === true, revealed: obj.revealed === true },
            apply: (info, unstable) => {
              delete obj.hiddenReason;
              delete obj.inPanel;
              delete obj.hover;
              delete obj.revealed;
              obj.hidden = info !== undefined;
              if (unstable) obj.unstable = "unknown";
              if (info !== undefined) {
                obj.hiddenReason = info.reason;
                if (info.inPanel) obj.inPanel = true;
                if (info.hover) obj.hover = true;
                if (info.revealed) obj.revealed = true;
              }
            },
          });
        });
        // Videos first: they are the heavy copies, so the cap never leaves a video unverified while images are checked.
        candidates.sort((a, b) => Number(b.isVideo) - Number(a.isVideo));
        // No candidate, or a quick read (a read taken after the page navigated during a full read): no stability pass, so no
        // sleeps. A hidden copy the pass would have verified is unverified here (unstable: "unknown"), as past revealCap.
        if (candidates.length === 0 || !reveal) {
          for (const c of candidates) c.apply(c.snap, true);
          return { nextjs, images, backgrounds, videos, revealCapped: 0 };
        }
        const checked = candidates.slice(0, revealCap);
        revealCapped = candidates.length - checked.length;
        const x0 = window.scrollX;
        const y0 = window.scrollY;
        const frames = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        // Read 2: a second read, revealWait ms after the snapshot, with no scroll. Attribute changes in that window are recorded
        // too: a toggle whose two reads happen to agree (a period that fits twice in the window) still shows as a change.
        const touched: Node[] = [];
        const watch = new MutationObserver((records) => {
          for (const record of records) touched.push(record.target);
        });
        watch.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden", "open", "aria-hidden"] });
        await new Promise((resolve) => setTimeout(resolve, revealWait));
        watch.disconnect();
        // A change on the copy, its descendants, or one of its three nearest ancestors (a carousel's track or slide wrapper).
        const changedNear = (el: Element): boolean =>
          touched.some((node) => {
            if (node === el || el.contains(node)) return true;
            let up: Element | null = el;
            for (let level = 0; level < 3 && up !== null; level++, up = up.parentElement) if (up === node) return true;
            return false;
          });
        const second = checked.map((c) => hiddenReasonOf(c.el, c.el.getBoundingClientRect()));
        // Read 3: one pass, each candidate read after a scroll to it.
        // Read 3a: each candidate right after its own scroll (a display that a scroll shows is read at its own position).
        const third: ({ reason: HiddenReason; inPanel: boolean; hover: boolean; revealed: boolean } | undefined)[] = [];
        for (const c of checked) {
          const box = c.el.getBoundingClientRect();
          window.scrollBy(box.left + box.width / 2 - window.innerWidth / 2, box.top + box.height / 2 - window.innerHeight / 2);
          await frames();
          third.push(hiddenReasonOf(c.el, c.el.getBoundingClientRect()));
        }
        // Read 3b: once, after the pass, so a CSS fade started by the scroll has finished (one wait for the whole pass).
        await new Promise((resolve) => setTimeout(resolve, revealSettle));
        const fourth = checked.map((c) => hiddenReasonOf(c.el, c.el.getBoundingClientRect()));
        window.scrollTo(x0, y0);
        checked.forEach((c, i) => {
          const a = c.snap;
          const b = second[i];
          const t = third[i];
          const f = fourth[i];
          // Hidden only when every read is hidden with the same reason; any read that shows it, or a change of reason, is
          // shown (a toggle, a fade, or a box a scroll brings in).
          const stable =
            b !== undefined &&
            t !== undefined &&
            f !== undefined &&
            b.reason === a.reason &&
            t.reason === a.reason &&
            f.reason === a.reason &&
            !changedNear(c.el);
          c.apply(stable ? f : undefined, false);
        });
        for (const c of candidates.slice(revealCap)) c.apply(c.snap, true);
      }
      return { nextjs, images, backgrounds, videos, revealCapped };
    },
    { depth: LAYOUT_DEPTH, maxOwners: MAX_OWNERS, maxBackgrounds: MAX_BACKGROUND_ELEMENTS, maxValue: MAX_BACKGROUND_VALUE, light, withVideos, revealCap: REVEAL_CAP, revealWait: REVEAL_STABLE_MS, revealSettle: REVEAL_SETTLE_MS, reveal: !quick, lazyBand: LAZY_BAND_PX },
  );
  const html = seen.images.length === 0 ? await page.content() : "";
  return { seen, html };
}

/** The longest wait for the viewport's images to finish before the LCP is read (see readLcp). */
export const LCP_READ_CAP_MS = 2_000;

/** The window property (a symbol) the LCP observer keeps its entries in. */
const LCP_KEY = "imgtune.lcp";

/**
 * Installed in each context before the page's own scripts: a buffered largest-contentful-paint observer that keeps every
 * entry from the start of the document. Chromium records LCP only once an observer for it exists, so an observer made
 * after the load would miss the paints that came before it.
 */
export const LCP_OBSERVER_SCRIPT = `(() => {
  const entries = [];
  Object.defineProperty(window, Symbol.for(${JSON.stringify(LCP_KEY)}), { value: entries });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) entries.push(entry);
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    // No LCP support: the entries stay empty, and the LCP is read as none.
  }
})();`;

/** Installs the LCP observer in a context (see LCP_OBSERVER_SCRIPT). Call before the context's first page. */
export async function installLcpObserver(context: BrowserContext): Promise<void> {
  await context.addInitScript({ content: LCP_OBSERVER_SCRIPT });
}

/**
 * The LCP as the page stands before its first scroll (settlePage's beforeScroll). The images in the viewport get a moment to
 * finish, since an image LCP is an entry only once it is painted; then two frames for the paint, and the buffered
 * largest-contentful-paint entries are read. An image LCP is its <img>'s index among the page's images (the ObservedImage
 * index); any other element is "other", with the entry's URL when it has one (a CSS background image); no entry is "none".
 * Nothing is written to the page.
 */
export async function readLcp(page: Page): Promise<LcpObservation> {
  return page.evaluate(
    async ({ capMs, keyName }: { capMs: number; keyName: string }): Promise<LcpObservation> => {
      const inView = Array.from(document.images).filter((img) => {
        const r = img.getBoundingClientRect();
        return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      });
      const pending = inView
        .filter((img) => !img.complete)
        .map(
          (img) =>
            new Promise<void>((done) => {
              img.addEventListener("load", () => done(), { once: true });
              img.addEventListener("error", () => done(), { once: true });
            }),
        );
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(pending), new Promise<void>((done) => (timer = setTimeout(done, capMs)))]);
      clearTimeout(timer);
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      // The entries are dispatched a frame after the paint, so the read waits: it ends at an image entry (painted), or when
      // no new entry came for a while. The observer (LCP_OBSERVER_SCRIPT) keeps them in the window.
      const entries: PerformanceEntry[] = (window as unknown as Record<symbol, PerformanceEntry[] | undefined>)[Symbol.for(keyName)] ?? [];
      const started = performance.now();
      let seen = -1;
      let stableSince = started;
      const lastEntry = (): (PerformanceEntry & { element?: Element | null; url?: string }) | undefined => entries[entries.length - 1];
      while (performance.now() - started < capMs) {
        await new Promise<void>((done) => setTimeout(done, 50));
        if (entries.length !== seen) {
          seen = entries.length;
          stableSince = performance.now();
        }
        if (lastEntry()?.element instanceof HTMLImageElement) break;
        if (performance.now() - stableSince >= 250) break;
      }
      const last = lastEntry();
      if (last === undefined) return { kind: "none" };
      const element = last.element;
      if (element instanceof HTMLImageElement) {
        const index = Array.from(document.querySelectorAll("img")).indexOf(element);
        if (index >= 0) return { kind: "image", index };
      }
      return typeof last.url === "string" && last.url !== "" ? { kind: "other", url: last.url } : { kind: "other" };
    },
    { capMs: LCP_READ_CAP_MS, keyName: LCP_KEY },
  );
}

/**
 * The settle step, then one read, taken again whenever the page navigated while it ran (a reload or a script's
 * location change after load). At most MAX_POST_LOAD_NAVIGATIONS repeats; past that, the last complete read is used.
 * `readLcpFirst`: the LCP is read before the first scroll, and kept with the read it belongs to (fresh loads only).
 */
async function settledView(
  page: Page,
  navigations: () => number,
  loadCapMs: number,
  light = false,
  idleTimeoutMs = NETWORK_IDLE_TIMEOUT_MS,
  afterSettle?: () => Promise<void>,
  readLcpFirst = false,
  withVideos = false,
): Promise<PageView> {
  let last: PageView | undefined;
  // Once a read was cut off by a navigation, the later reads are quick ones. A full read holds the page for its stability
  // pass (about 1.8 s of waits and a scroll), and a page that reloads itself on a timer would cut every full read. The
  // quick read's hidden copies are unverified, not claimed.
  let quick = false;
  for (let repeat = 0; ; repeat++) {
    const start = navigations();
    let view: PageView | undefined;
    let lcp: LcpObservation | undefined;
    try {
      // A resized read waits for its network through afterSettle (Playwright's networkidle returns at once there).
      await settlePage(page, "img", {
        networkIdle: !light && afterSettle === undefined,
        networkIdleMs: idleTimeoutMs,
        beforeScroll: readLcpFirst
          ? async () => {
              lcp = await readLcp(page);
            }
          : undefined,
      });
      if (afterSettle !== undefined) await afterSettle();
      view = await measure("read view", () => readView(page, light, withVideos, quick));
      view.lcp = lcp;
    } catch (err) {
      if (!isNavigationError(err)) throw err;
    }
    if (view) last = view;
    if (view && navigations() === start) return view;
    if (repeat === MAX_POST_LOAD_NAVIGATIONS) {
      if (last) return last;
      // A page that navigates in bursts may settle a moment later: one last quick read after its navigations go quiet.
      const late = await quietReadAfterNavigations(page, navigations, loadCapMs, light, withVideos);
      if (late) return late;
      throw new Error(`the page kept navigating after load (${MAX_POST_LOAD_NAVIGATIONS + 1} attempts)`);
    }
    quick = true;
    // The new document settles first: its load event, or the cap if it never comes.
    await waitForLoadWithin(page, loadCapMs).catch(() => false);
  }
}

/** How long the navigation count must stay the same before a page counts as settled (quietReadAfterNavigations). */
const NAVIGATIONS_QUIET_MS = 1500;
/** The most the quiet wait may take: a page that never settles costs this much more than its last tries (30 s otherwise). */
const NAVIGATIONS_QUIET_CAP_MS = 5000;

/**
 * Resolves once `navigations()` has not changed for `quietMs`, polling every `pollMs`. Gives up at `capMs` in total (it then
 * resolves anyway, with the page still moving).
 */
export async function waitForNavigationsQuiet(navigations: () => number, quietMs: number, capMs: number, pollMs = 100): Promise<void> {
  const deadline = Date.now() + capMs;
  let seen = navigations();
  let since = Date.now();
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    const now = navigations();
    if (now !== seen) {
      seen = now;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return;
  }
}

/**
 * The last try of settledView, after every attempt was cut by a navigation: waits until the navigations are quiet, the new
 * document's load event (or the cap), then one quick light read with no scroll pass. Undefined when that read is cut off too.
 */
async function quietReadAfterNavigations(
  page: Page,
  navigations: () => number,
  loadCapMs: number,
  light: boolean,
  withVideos: boolean,
): Promise<PageView | undefined> {
  await waitForNavigationsQuiet(navigations, NAVIGATIONS_QUIET_MS, Math.min(loadCapMs, NAVIGATIONS_QUIET_CAP_MS));
  await waitForLoadWithin(page, loadCapMs).catch(() => false);
  try {
    return await readView(page, light, withVideos, true);
  } catch (err) {
    if (!isNavigationError(err)) throw err;
    return undefined;
  }
}

/** The dev-server index's owner read of the page as it stands (see diff/index-read.ts): undefined when the page cannot run it. */
async function readIndexView(page: Page): Promise<PageOwnerRead | undefined> {
  return page.evaluate(readOwnerFilesInPage, INDEX_CAPS).catch(() => undefined);
}

/** A debugger session that knows each script's URL by id, with pauses skipped (a page's own `debugger;` must not stop it). */
async function startDebugger(
  context: BrowserContext,
  page: Page,
): Promise<{ session: CDPSession; scripts: Map<string, string> } | undefined> {
  try {
    const session = await context.newCDPSession(page);
    const scripts = new Map<string, string>();
    session.on("Debugger.scriptParsed", (event: { scriptId: string; url: string }) => {
      if (scripts.size < 5000) scripts.set(event.scriptId, event.url);
    });
    await session.send("Debugger.enable");
    await session.send("Debugger.setSkipAllPauses", { skip: true });
    return { session, scripts };
  } catch {
    return undefined;
  }
}

/**
 * The function locations of the owner components of the image at `index` (document order among the <img> elements): the
 * fiber chain's function types, each read as [[FunctionLocation]] (0-based in CDP, so 1-based here, as stack frames are).
 * Only functions whose script is known are returned. Nothing is written to the page.
 */
async function functionLocationsOf(session: CDPSession, index: number, scripts: Map<string, string>): Promise<StackFrame[]> {
  const expression = `(() => {
    const img = document.querySelectorAll("img")[${index}];
    if (!img) return [];
    const key = Object.keys(img).find((k) => k.startsWith("__reactFiber$"));
    const out = [];
    let fiber = key ? img[key] : undefined;
    for (let i = 0; fiber && i < 200 && out.length < ${MAX_FUNCTION_LOCATIONS}; i++, fiber = fiber.return) {
      if (typeof fiber.type === "function") out.push(fiber.type);
    }
    return out;
  })()`;
  const evaluated = await session.send("Runtime.evaluate", { expression, returnByValue: false });
  const arrayId = evaluated.result.objectId;
  if (arrayId === undefined) return [];
  const items = await session.send("Runtime.getProperties", { objectId: arrayId, ownProperties: true });
  const frames: StackFrame[] = [];
  for (const item of items.result) {
    if (!/^\d+$/.test(item.name) || item.value?.objectId === undefined) continue;
    const props = await session.send("Runtime.getProperties", { objectId: item.value.objectId, ownProperties: true });
    const location = props.internalProperties?.find((p) => p.name === "[[FunctionLocation]]")?.value?.value as
      | { scriptId?: string; lineNumber?: number; columnNumber?: number }
      | undefined;
    const url = location?.scriptId !== undefined ? scripts.get(location.scriptId) : undefined;
    if (url === undefined || location?.lineNumber === undefined) continue;
    frames.push({ url, line: location.lineNumber + 1, col: (location.columnNumber ?? 0) + 1 });
  }
  return frames;
}

/** Whether a request is a document loaded into an iframe (the page's own navigation is not). */
function isSubFrameDocument(request: { resourceType(): string; frame(): { parentFrame(): unknown } }): boolean {
  if (request.resourceType() !== "document") return false;
  try {
    return request.frame().parentFrame() !== null;
  } catch {
    // A request with no frame (a service worker's, say) is treated as the page's own.
    return false;
  }
}

/** The distinct hosts of a set of URLs. A URL that does not parse is left out. */
function hostsOf(urls: Iterable<string>): string[] {
  const hosts = new Set<string>();
  for (const url of urls) {
    try {
      hosts.add(new URL(url).host);
    } catch {
      // not a URL: nothing to name
    }
  }
  return [...hosts];
}

/** One viewport's read of a page: its observation, or the error that stopped it. */
export type ViewportOutcome = { ok: true; value: ViewportObservation } | { ok: false; error: unknown };

/** Quiet time that counts as network idle after a resize (the rule Playwright's networkidle uses). */
const NETWORK_QUIET_MS = 500;

/**
 * Resolves once no request has been in flight for NETWORK_QUIET_MS, or after `capMs` (the --idle-timeout cap). Playwright's
 * own networkidle wait returns at once on a page that has already gone idle, so a resized read waits on the requests the
 * resize and the scroll start, counted from the browser's events.
 */
async function waitNetworkQuiet(busy: () => number, capMs: number): Promise<void> {
  if (capMs <= 0) return;
  const start = Date.now();
  let quietSince = start;
  for (;;) {
    const now = Date.now();
    if (busy() > 0) quietSince = now;
    else if (now - quietSince >= NETWORK_QUIET_MS) return;
    if (now - start >= capMs) {
      count("network idle timeouts");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/**
 * Changes the open page to another viewport and device pixel ratio, without a load: the device metrics of the page, and
 * the user agent when the viewport has its own and it is not the one the page has. Two frames run before the page is read,
 * so the layout, the media queries and the resize listeners have all run.
 */
async function resizeTo(cdp: CDPSession, page: Page, viewport: Viewport, state: { userAgent?: string }): Promise<void> {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.dpr,
    mobile: viewport.mobile,
    screenWidth: viewport.width,
    screenHeight: viewport.height,
  });
  if (viewport.userAgent !== undefined && viewport.userAgent !== state.userAgent) {
    await cdp.send("Emulation.setUserAgentOverride", { userAgent: viewport.userAgent });
    state.userAgent = viewport.userAgent;
  }
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/**
 * The image responses a resized read reports, by URL. A resize re-selects the candidates, and the browser does not
 * request one it already holds: an image whose candidate did not change keeps its element's copy with no response. So
 * each read takes, from the document's responses, the URL of each image as shown, the background candidate each visible
 * layer uses (the one the browser loaded, as pickLoaded gives it), and the URLs answered during the step. A fresh load
 * at the viewport would answer the same set: the bytes and the buffers are the same bytes.
 */
function responsesOfStep(
  fetched: Map<string, ResponseRecord>,
  answered: Set<string>,
  seen: { images: ObservedImage[]; backgrounds: ObservedBackground[] },
  dpr: number,
): Map<string, ResponseRecord> {
  const out = new Map<string, ResponseRecord>();
  const keep = (url: string): void => {
    const record = fetched.get(url);
    if (record !== undefined) out.set(url, record);
  };
  for (const url of answered) keep(url);
  for (const img of seen.images) if (img.currentSrc) keep(img.currentSrc);
  for (const bg of seen.backgrounds) {
    for (const layer of parseBackgroundImage(bg.backgroundImage)) {
      if (layer.dataUri) continue;
      const chosen = pickLoaded(layer.candidates, (url) => fetched.get(url)?.buffer !== undefined, dpr);
      if (chosen) keep(chosen.url);
    }
  }
  return out;
}

/**
 * The reads of one load group (see loadGroups): the viewports of one page, one after another in one browser context. The
 * first is a fresh load. Each later one is a resize of the open page, read after its own settle (see resizeTo); its
 * observation is `load: "resized"`. A resize after which the page has navigated by itself is not its page any more: that
 * viewport and the rest of the group are read by fresh loads (returned as `fresh`). An error stops the group: the rest
 * are errors, as the page's first failure decides its status.
 *
 * `light` (the locate and sizes-only paths) reads no image bodies and no layout chain, and is always a single fresh load.
 */
/**
 * The theme check of one viewport step (see ObservedImage.theme). The elements this read hides are re-read on the same open page with
 * the dark colour scheme emulated, at the same viewport and DOM (no extra load): an element the dark read shows is marked `theme`.
 * Only a step with a hidden element pays for it. The scheme is set back to light before the step goes on, even when the dark read
 * fails, and a failed dark read marks nothing. The never-shown verdict is made later, from every step's marks (hiddenFixCore).
 */
export function isThemeCopy(shownInDark: boolean, shownInLightAgain: boolean): boolean {
  return shownInDark && !shownInLightAgain;
}

async function markThemeAtStep(page: Page, images: ObservedImage[]): Promise<void> {
  const hidden = images.filter((img) => img.hidden !== undefined);
  if (hidden.length === 0) return;
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    const dark = await readView(page, false, false, true);
    const shownInDark = new Set(dark.seen.images.filter((img) => img.hidden === undefined).map((img) => img.index));
    // An opacity-hidden element is a crossfade or a carousel slide, never a colour-scheme copy (a copy is hidden by display or clipping).
    const candidates = hidden.filter((img) => shownInDark.has(img.index) && img.hidden !== "opacity");
    // Back in the light scheme, a real copy is hidden again. An element shown on this second light read too toggled between the reads
    // (a crossfade or carousel slide): it is shown, so it has no hidden state and can never get a "never shown" or "remove" fix.
    await page.emulateMedia({ colorScheme: "light" });
    const light = await readView(page, false, false, true);
    const shownInLightAgain = new Set(light.seen.images.filter((img) => img.hidden === undefined).map((img) => img.index));
    for (const img of hidden) if (shownInLightAgain.has(img.index)) delete img.hidden;
    for (const img of candidates) if (isThemeCopy(true, shownInLightAgain.has(img.index))) img.theme = true;
  } catch {
    // The dark read failed: no copy is marked, and the light verdict cannot tell a copy from a timing state. Each hidden element here is
    // unverified (unstable), so its advice is to check it, never "remove it" (Fable review 9).
    for (const img of hidden) img.unstable = "unknown";
  } finally {
    await page.emulateMedia({ colorScheme: "light" }).catch(() => undefined);
  }
}

async function readGroup(
  browser: Browser,
  pageUrl: string,
  viewports: Viewport[],
  guard: RequestGuard,
  loadCapMs: number,
  storageState: StorageState | undefined,
  light: boolean,
  functionsWanted: ((img: ObservedImage) => boolean) | undefined,
  idleTimeoutMs: number,
  withVideos = false,
  captureResources: ResourceCapture = false,
  indexOn = false,
): Promise<{ outcomes: ViewportOutcome[]; fresh: Viewport[] }> {
  const first = viewports[0];
  const outcomes: ViewportOutcome[] = [];
  let fresh: Viewport[] = [];
  // Every image response of the document, by URL (the latest one for a URL fetched twice).
  const fetched = new Map<string, ResponseRecord>();
  // The sha256 of each image, font body the index reads (indexOn only), by URL: the join with the repository's files (see diff/asset-join.ts).
  const digests = new Map<string, string>();
  // Every other response of the page load (not media, not in a light read), by URL: the resource analyzers' records. The
  // records are kept across the viewport steps, since a resized viewport is the same page and its resources stay loaded.
  const others = new Map<string, ResourceRecord>();
  // The real sizes of the group's URLs, from their first fetch: a cache hit (no body, 0 bytes) takes its URL's size (cached-sizes.ts).
  const realImageSizes = new Map<string, RealSize>();
  const realResourceSizes = new Map<string, RealSize>();
  // Every media (video) response of the page load, by URL: its bytes from the headers, never from the body.
  const media = new Map<string, MediaRecord>();
  const bodyReads: Promise<void>[] = [];
  // The resource bodies (see resources/): settled on their own short wait, so one stream that never ends costs seconds, not the
  // image bodies' wait. A body not read in time is fetched again by the resource phase, when an analyzer wants it.
  const resourceReads: Promise<void>[] = [];
  // The media bodies, awaited on their own: they share one deadline for the whole page load (see mediaDeadline below).
  const mediaReads: Promise<void>[] = [];
  // Per media response: counts the bytes that arrived, for a response still streaming when the media reads settle.
  const mediaFallbacks: (() => void)[] = [];
  // The media requests in flight, by request id: the bytes received so far (CDP dataReceived), for the fallback above.
  const inFlightMedia = new Map<string, { url: string; bytes: number }>();
  // The bytes of the media requests that ended (finished or failed), by URL: a cut-short request is gone from inFlightMedia.
  const endedMediaBytes = new Map<string, number>();
  const streamedBytesOf = (url: string): number => {
    let bytes = endedMediaBytes.get(url) ?? 0;
    for (const entry of inFlightMedia.values()) if (entry.url === url) bytes += entry.bytes;
    return bytes;
  };
  // One deadline for the media reads of the whole page load: the viewport steps share it, so a stream that never ends
  // costs BODY_READ_TIMEOUT_MS once per page, not once per viewport.
  let mediaDeadline: number | undefined;
  let blockedRequests = 0;
  // The names the egress proxy could not resolve during this page load (see startEgressProxy).
  const unresolvedHosts = new Set<string>();
  let thirdPartyBlocked = 0;
  // Stylesheet URLs the browser could not apply (refused, failed or blocked): one entry per URL.
  const failedSheets = new Set<string>();
  // Stylesheet URLs the browser applied (answered below 400): with failedSheets, it tells a partly styled page from an unstyled one.
  const loadedSheets = new Set<string>();
  // Requests the browser has not finished, by request id (a redirect keeps its id).
  const busy = new Set<string>();
  // The image URLs answered during the current step (see responsesOfStep).
  let answered = new Set<string>();
  const decoded = new WeakSet<ResponseRecord>();
  // Every request the browser makes goes through this proxy, so each redirect hop and each tunnel is checked at connect
  // time. Chromium gives the route handler no route for a redirect hop, so the route guard alone would miss them.
  const egress = await measure("egress proxy start", () =>
    startEgressProxy(guard.policy, (host) => {
      blockedRequests++;
      // A name the proxy could not resolve (not a refused address): the page's own scripts for it may not run here.
      if (host !== undefined) unresolvedHosts.add(host);
    }),
  );
  try {
    const context = await measure("context start", () => browser.newContext({
      viewport: { width: first.width, height: first.height },
      deviceScaleFactor: first.dpr,
      isMobile: first.mobile,
      hasTouch: first.mobile,
      userAgent: first.userAgent,
      // A service worker could answer requests the route guard never sees, and would change what is measured.
      serviceWorkers: "block",
      // Loopback is proxied as well, so a request to 127.0.0.1 from a public page is checked like any other.
      proxy: { server: egress.url, bypass: "<-loopback>" },
      ...(storageState !== undefined ? { storageState } : {}),
    }));
    trackContext(context);
    // The LCP observer is in place before the page's own scripts (a light read takes no LCP).
    if (!light) await installLcpObserver(context);
    try {
      // The route guard decides the URL of each request and aborts it when refused. The proxy checks what it cannot see.
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = request.url();
        if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
        const thirdPartyFacts = { pageUrl, requestUrl: url, resourceType: request.resourceType(), subFrame: isSubFrameDocument(request) };
        if (isThirdPartyBlocked(guard.thirdParty, thirdPartyFacts)) {
          thirdPartyBlocked++;
          count("third-party requests blocked");
          return route.abort("blockedbyclient");
        }
        let blocked = true;
        try {
          blocked = /^https?:/i.test(url) ? await guard.isBlocked(url) : true;
        } catch {
          blocked = true;
          // The guard could not resolve the name (it throws on a failed lookup, not on a refused address): a name a browser
          // may still load (see unresolvedHosts).
          try {
            unresolvedHosts.add(new URL(url).hostname);
          } catch {
            // Not a URL the guard looked at.
          }
        }
        if (blocked) {
          blockedRequests++;
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      await context.routeWebSocket("**/*", async (socket) => {
        if (isThirdPartyBlocked(guard.thirdParty, { pageUrl, requestUrl: socket.url(), resourceType: "websocket", subFrame: false })) {
          thirdPartyBlocked++;
          count("third-party requests blocked");
          await socket.close();
          return;
        }
        let blocked = true;
        try {
          blocked = await guard.isBlocked(socket.url());
        } catch {
          blocked = true;
        }
        if (blocked) {
          blockedRequests++;
          await socket.close();
        } else {
          socket.connectToServer();
        }
      });
      // Replay for development (IMGTUNE_REPLAY_HAR, see replay.ts): registered last, so the recorded page answers first.
      const replayHar = replayHarPath(pageUrl, first.name);
      if (replayHar !== undefined) {
        // The page's random draws come from one seed under replay, so its random ids and URLs repeat (see REPLAY_RANDOM_SCRIPT).
        await context.addInitScript({ content: REPLAY_RANDOM_SCRIPT });
        await context.routeFromHAR(replayHar, { notFound: "abort" });
      }
      // The recorded wire sizes of this replay's responses (see transferSizesOfHar): a replay serves decoded bodies.
      const replayTransfer = replayHar !== undefined ? transferSizesOfHar(replayHar) : undefined;
      context.on("requestfailed", (request) => {
        if (request.resourceType() === "stylesheet") failedSheets.add(request.url());
      });
      context.on("response", (response) => {
        // A stylesheet the server refused is not applied (Chromium still makes an empty sheet for it): counted for the scan's warning.
        if (response.request().resourceType() === "stylesheet") {
          if (response.status() >= 400) failedSheets.add(response.url());
          else loadedSheets.add(response.url());
        }
        const contentType = response.headers()["content-type"];
        // A media response is sized once it has finished, from the browser's count of its body (sizes): the body is never
        // read, since a video can be far too big to buffer. Chunked answers have no Content-Length, so the headers are the
        // fallback only: when sizes fails or reports 0, or when the response is still streaming at the settle (see below).
        // A light read reads no media at all: it waits on none of it.
        if (response.request().resourceType() === "media" || (contentType ?? "").toLowerCase().startsWith("video/")) {
          if (light) return;
          const url = response.url();
          const status = response.status();
          const headers = response.headers();
          const headerBytes = mediaBytesOf(headers) ?? 0;
          const { start, total } = contentRangeOf(headers);
          // A media file is a resource record too, without a body: the resource phase fetches it again when it is wanted
          // (Chromium gives no body for a range response, see resources/phase.ts).
          const resourceRecord = captureResources ? resourceRecordOf(response, pageUrl, "", contentType) : undefined;
          if (resourceRecord !== undefined) others.set(url, resourceRecord);
          let counted = false;
          const count = (bytes: number): void => {
            if (counted) return;
            counted = true;
            addMediaResponse(media, { url, status, contentType, bytes, start, total });
            if (resourceRecord !== undefined) resourceRecord.bytes = bytes;
          };
          // The bytes received are the browser's body count when it has one, else the data events (see mediaReceivedBytes).
          // A range the browser cut short is never counted at its header span.
          mediaReads.push(
            (async () => {
              let sizes: number | undefined;
              // An aborted range request also finishes (with an error): its sizes still count what was received.
              await response.finished().catch(() => undefined);
              try {
                sizes = (await response.request().sizes()).responseBodySize;
              } catch {
                sizes = undefined;
              }
              count(mediaReceivedBytes({ sizes, received: streamedBytesOf(url), span: headerBytes }));
            })(),
          );
          // Still streaming at the settle: the bytes that have arrived so far.
          mediaFallbacks.push(() => count(mediaReceivedBytes({ received: streamedBytesOf(url), span: headerBytes })));
          return;
        }
        // Every other response is a resource record (see resources/): its body is read only when an analyzer wants it.
        if (captureResources && !light) {
          const record = resourceRecordOf(response, pageUrl, "", contentType);
          others.set(response.url(), record);
          resourceReads.push(
            readResourceBody(record, response, captureResources, replayTransfer?.get(response.url()))
              .catch(() => {})
              .then(() => noteRealSize(realResourceSizes, record)),
          );
        }
        // A font's body is read for its digest only (the index's asset join); the resource analyzers read their own copy.
        if (indexOn && !light && isFontResponse(response.url(), contentType)) {
          bodyReads.push(response.body().then((body) => void digests.set(response.url(), digestOfBody(body)), () => {}));
        }
        const isImage = response.request().resourceType() === "image" || (contentType ?? "").toLowerCase().startsWith("image/");
        if (!isImage) return;
        const record: ResponseRecord = { url: response.url(), contentType, bytes: 0 };
        fetched.set(response.url(), record);
        answered.add(response.url());
        if (light) {
          const length = Number(response.headers()["content-length"]);
          if (Number.isFinite(length) && length >= 0) record.bytes = length;
          else record.bytesKnown = false;
          return;
        }
        bodyReads.push(
          response.body().then(
            (body) => {
              record.bytes = body.length;
              record.buffer = body;
              noteRealSize(realImageSizes, record);
              if (indexOn) digests.set(response.url(), digestOfBody(body));
            },
            () => {},
          ),
        );
      });

      const page = await context.newPage();
      // Function locations (locate on a production build): the debugger reports each chunk's script, before the page runs.
      const debug = functionsWanted !== undefined ? await startDebugger(context, page) : undefined;
      // Main-frame navigations are counted, so the figures are taken once the page has stopped moving. A light read counts
      // document loads only: a page that rewrites its URL while it scrolls (same-document navigations) would never settle.
      let navigations: () => number;
      if (light) {
        let loads = 0;
        page.on("load", () => {
          loads++;
        });
        navigations = () => loads;
      } else {
        // Document navigations are counted, so the figures are taken once the page has stopped moving. Same-document URL
        // changes are not: a page that rewrites its URL while it scrolls would otherwise never settle.
        navigations = await countDocumentNavigations(context, page);
      }
      // The requests in flight, for the network-idle wait after a resize (the browser's own events).
      // Always opened: the media bytes that arrive before a settle are read from its data events (see inFlightMedia).
      const cdp = await context.newCDPSession(page);
      // A media request is not counted as busy: a streaming autoplay video never finishes, and would hold every resize's
      // network-idle wait to its cap. Its bytes are still counted per response (see the media branch above).
      cdp.on("Network.requestWillBeSent", (event: { requestId: string; type?: string; request?: { url?: string } }) => {
        if (event.type === "Media") inFlightMedia.set(event.requestId, { url: event.request?.url ?? "", bytes: 0 });
        else busy.add(event.requestId);
      });
      cdp.on("Network.dataReceived", (event: { requestId: string; dataLength?: number }) => {
        const entry = inFlightMedia.get(event.requestId);
        if (entry !== undefined) entry.bytes += event.dataLength ?? 0;
      });
      const done = (event: { requestId: string }): void => {
        busy.delete(event.requestId);
        const entry = inFlightMedia.get(event.requestId);
        if (entry !== undefined) endedMediaBytes.set(entry.url, (endedMediaBytes.get(entry.url) ?? 0) + entry.bytes);
        inFlightMedia.delete(event.requestId);
      };
      cdp.on("Network.loadingFinished", done);
      cdp.on("Network.loadingFailed", done);
      await cdp.send("Network.enable");
      const resizeState: { userAgent?: string } = { userAgent: first.userAgent };
      let loaded: { response: BrowserResponse | null; loadTimedOut: boolean } | undefined;
      // The page's load event, in epoch ms: the resource records are late when they start well after it (see LATE_AFTER_LOAD_MS).
      let loadedAt: number | undefined;
      // The response HTML of the document (see the fresh load's read below).
      let documentHtml: string | undefined;
      // Chromium's JS and CSS coverage of this load group (see js/capture.ts): started before the first navigation, stopped
      // after the last viewport's read (the scroll pass included).
      const coverageOn = captureResources && !light ? await measure("coverage start", () => startCoverage(page)) : false;
      for (const [step, viewport] of viewports.entries()) {
        const blockedBefore = blockedRequests;
        const thirdBefore = thirdPartyBlocked;
        const navigatedBefore = navigations();
        answered = new Set<string>();
        try {
          if (step === 0) {
            loaded = await measure(`page load ${viewport.name}`, () => gotoParsed(page, pageUrl, loadCapMs));
            loadedAt = Date.now();
          } else {
            await measure(`resize ${viewport.name}`, () => resizeTo(cdp as CDPSession, page, viewport, resizeState));
          }
          // The LCP belongs to the page's own load: a fresh load's viewport reads it (a resized one shares that load's LCP).
          const { seen, html, lcp } = await settledView(
            page,
            navigations,
            loadCapMs,
            light,
            idleTimeoutMs,
            // Every full read waits on the busy set, fresh load included: Playwright's networkidle counts the media requests
            // too, so a streaming video would hold a fresh load to the cap. A light fresh load waits for nothing, as before.
            step === 0 && light ? undefined : () => waitNetworkQuiet(() => busy.size, idleTimeoutMs),
            !light && step === 0,
            withVideos,
          );
          if (step > 0 && navigations() !== navigatedBefore) {
            fresh = viewports.slice(step);
            break;
          }
          // The theme check of this viewport: its hidden elements are re-read on this same page with the dark colour scheme.
          if (!light) await markThemeAtStep(page, seen.images);
          // What the page shows, once it has settled (the resource analyzers read it; a light read takes none).
          const pageContext = captureResources && !light ? await measure("page context", () => readPageContext(page)) : undefined;
          // The document's response HTML, read once per page at the fresh load: the LCP image the markup does not name is inserted
          // by script (loading.ts notInDocument). Only the LCP is checked. A light read takes none.
          if (step === 0 && !light && loaded?.response) {
            documentHtml = await measure("document html", () => (loaded?.response as BrowserResponse).text()).catch(() => undefined);
          }
          const lcpImage = lcp?.kind === "image" ? seen.images.find((img) => img.index === lcp.index) : undefined;
          if (documentHtml !== undefined && lcpImage !== undefined && notInDocument(lcpImage.currentSrc, documentHtml)) lcpImage.notInHtml = true;
          // The served document's own URL (after redirects) and its base: the HTML's relative URLs resolve against the base, the Link
          // header's against the response URL.
          const docUrl = loaded?.response?.url() || pageUrl;
          const docBase = documentHtml !== undefined ? documentBaseOf(documentHtml, docUrl) : pageUrl;
          const linkHeader = loaded?.response?.headers()["link"] ?? "";
          // The image preloads the served page declares, with their srcset candidates: the LCP check counts them as preloaded.
          if (documentHtml !== undefined && pageContext !== undefined) pageContext.servedImages = servedImagePreloadsOf(documentHtml, docBase);
          // The scripts the served HTML and its Link header name: the JS prefetch check reads these, not the live DOM (js/page-input.ts markupOf).
          if (documentHtml !== undefined && pageContext !== undefined) pageContext.servedScripts = servedScriptsOf(documentHtml, docBase, linkHeader, docUrl);
          // A preload the served HTML and its Link header do not name was inserted by script: marked runtime (not judged, loading.ts).
          if (documentHtml !== undefined && pageContext?.preloads !== undefined) {
            // Declared by the served page: a <link rel=preload> element or a Link header entry, compared by its normalised URL.
            const declared = servedPreloadsOf(documentHtml, linkHeader, docBase, docUrl);
            for (const link of pageContext.preloads) {
              const key = normalizedUrlKey(link.href, pageUrl);
              if (key === undefined || !declared.has(key)) link.runtime = true;
            }
          }
          // A background LCP whose URL the served HTML names (an inline style) is discovered with the document, not late.
          if (documentHtml !== undefined && lcp?.kind === "other" && lcp.url !== undefined && !notInDocument(lcp.url, documentHtml)) lcp.inHtml = true;
          const status = loaded?.response?.status();
          if (debug !== undefined && functionsWanted !== undefined) {
            for (const img of seen.images) {
              if (!img.locator || !functionsWanted(img)) continue;
              const frames = await measure("function locations", () => functionLocationsOf(debug.session, img.index, debug.scripts)).catch(() => []);
              if (frames.length > 0) img.locator.functionLocations = frames;
            }
            await debug.session.detach().catch(() => undefined);
          }
          await measure("body reads", () => settleWithin(bodyReads, BODY_READ_TIMEOUT_MS));
          await measure("resource bodies", () => settleWithin(resourceReads, RESOURCE_BODY_SETTLE_MS));
          // A cache hit has no body and a 0 size: it takes its URL's real size from the group's first fetch (react-dev-rc8 2).
          recordCachedSizes(fetched.values(), realImageSizes);
          recordCachedResources(others.values(), realResourceSizes);
          mediaDeadline ??= Date.now() + BODY_READ_TIMEOUT_MS;
          await measure("media reads", () => settleWithin(mediaReads, Math.max(0, mediaDeadline! - Date.now())));
          // A media response still streaming at the settle counts the bytes that arrived; it is not waited for.
          for (const fallback of mediaFallbacks) fallback();
          const responses = step === 0 ? new Map(fetched) : responsesOfStep(fetched, answered, seen, viewport.dpr);
          count("image responses", responses.size);
          for (const record of responses.values()) {
            if (!record.buffer || decoded.has(record)) continue;
            decoded.add(record);
            record.pixels = await measure("decode: pixel size", () => pixelSize(record.buffer as Buffer));
          }
          // A page with a name the proxy could not resolve may not run its own scripts as a visitor's browser runs them: its
          // hidden copies are not verified (unstable: "unknown"), and the page says which names (unresolvedHosts).
          if (unresolvedHosts.size > 0) {
            for (const image of seen.images) if (image.hidden !== undefined) image.unstable = "unknown";
            for (const video of seen.videos) if (video.hidden && video.hiddenReason !== undefined) video.unstable = "unknown";
          }
          // The dev-server index's owner read (see diff/index-read.ts), once per view, after the body reads it depends on.
          const indexView = indexOn && !light ? await measure("index read", () => readIndexView(page)) : undefined;
          outcomes.push({
            ok: true,
            value: {
              viewport,
              load: step === 0 ? "fresh" : "resized",
              ...(indexView !== undefined ? { index: { read: indexView, digests: [...digests.values()] } } : {}),
              ...(unresolvedHosts.size > 0 ? { unresolvedHosts: [...unresolvedHosts].slice(0, 20) } : {}),
              status,
              finalUrl: page.url(),
              ...(step === 0 && loaded !== undefined ? { loadTimedOut: loaded.loadTimedOut } : {}),
              ...(lcp !== undefined ? { lcp } : {}),
              blocked: isChallenge(status, seen.images.length, html, loaded?.response?.headers()),
              blockedRequests: blockedRequests - blockedBefore,
              thirdPartyBlocked: thirdPartyBlocked - thirdBefore,
              nextjs: seen.nextjs,
              images: seen.images.filter((img) => !isBeaconImage(img, responses.get(img.currentSrc))),
              revealCapped: seen.revealCapped,
              backgrounds: seen.backgrounds,
              videos: seen.videos,
              // A copy: the page load's records keep growing for the viewports after this one.
              media: new Map(media),
              stylesheetsFailed: failedSheets.size,
              stylesheetHosts: hostsOf(failedSheets),
              stylesheetsLoaded: loadedSheets.size,
              responses,
              ...(captureResources && !light
                ? { resources: [...others.values()].map((record) => ({ ...record, viewport: viewport.name })), ...(pageContext !== undefined ? { pageContext } : {}), ...(loadedAt !== undefined ? { loadedAt } : {}) }
                : {}),
            },
          });
        } catch (error) {
          outcomes.push({ ok: false, error });
          for (let later = step + 1; later < viewports.length; later++) outcomes.push({ ok: false, error });
          break;
        }
      }
      if (coverageOn) {
        const coverage = await measure("coverage stop", () => stopCoverage(page, pageUrl));
        const last = [...outcomes].reverse().find((o) => o.ok);
        if (last?.ok && coverage !== undefined) last.value.coverage = coverage;
      }
    } finally {
      await context.close();
    }
  } finally {
    await egress.close();
  }
  return { outcomes, fresh };
}

/**
 * The observations of one load group (see readGroup), one outcome per viewport in the order given. A group of one
 * viewport is a fresh load: the default. `--shared-loads` groups the viewports of a class into one load.
 */
export async function observeLoads(
  browser: Browser,
  pageUrl: string,
  viewports: Viewport[],
  guard: RequestGuard,
  loadCapMs: number = LOAD_EVENT_CAP_MS,
  storageState?: StorageState,
  light = false,
  functionsWanted?: (img: ObservedImage) => boolean,
  idleTimeoutMs = NETWORK_IDLE_TIMEOUT_MS,
  withVideos = false,
  captureResources: ResourceCapture = false,
  indexOn = false,
): Promise<ViewportOutcome[]> {
  const { outcomes, fresh } = await readGroup(browser, pageUrl, viewports, guard, loadCapMs, storageState, light, functionsWanted, idleTimeoutMs, withVideos, captureResources, indexOn);
  for (const viewport of fresh) {
    const [outcome] = await observeLoads(browser, pageUrl, [viewport], guard, loadCapMs, storageState, light, functionsWanted, idleTimeoutMs, withVideos, captureResources, indexOn);
    outcomes.push(outcome);
  }
  return outcomes;
}

/** One viewport's observation by a fresh load (the locate and sizes-only paths). */
async function observeViewport(
  browser: Browser,
  pageUrl: string,
  viewport: Viewport,
  guard: RequestGuard,
  loadCapMs: number = LOAD_EVENT_CAP_MS,
  storageState?: StorageState,
  light = false,
  functionsWanted?: (img: ObservedImage) => boolean,
  idleTimeoutMs = NETWORK_IDLE_TIMEOUT_MS,
  withVideos = false,
): Promise<ViewportObservation> {
  const [outcome] = await observeLoads(browser, pageUrl, [viewport], guard, loadCapMs, storageState, light, functionsWanted, idleTimeoutMs, withVideos);
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}


// ---------------------------------------------------------------------------------------------------------------------
// Analysis of one page
// ---------------------------------------------------------------------------------------------------------------------

/** One image element at one viewport, with what it saves. */
export interface Instance {
  viewport: Viewport;
  element: number;
  img: ObservedImage;
  url: string;
  bytes: number;
  format?: string;
  pixelWidth: number;
  renderedWidth: number;
  needed: number;
  /**
   * The device pixels the layout wants, whole (never capped). For a plain image this is the need the file is judged against (see
   * baseline); for a srcset it is the layout need before the cap at the largest candidate. Absent for a skipped or hidden element.
   */
  wanted?: number;
  /** The largest file the page offers is below the uncapped need (see belowNeedOf in candidates.ts). Absent when it covers the need. */
  belowNeed?: { largestPx: number; wantedPx: number };
  /** The source's width, when it is known: an Astro href's origWidth, the file itself when it is an original, or a fetched original. */
  sourcePx?: number;
  /**
   * "hidden": the browser loaded the file but the element is not shown here (img.hidden). Its bytes count per view; it has no
   * saving, sizes or quality of its own.
   */
  kind: "srcset" | "plain" | "skipped" | "hidden";
  /**
   * A hidden file that is a colour-scheme copy (kind "hidden"): "system" when the system colour scheme shows the other copy
   * (markThemeAtStep), "class" when a class toggles it (isThemePair). Its bytes are loaded; the hint says so, and only a system copy counts in the totals.
   */
  themeCopy?: "system" | "class";
  /** The saving is a local resize estimate, because the srcset candidate it would be measured against could not be read (see unreadableCandidate). */
  resizeEst?: boolean;
  /** The srcset candidate (its url) that could not be read: the record's saving is then the resize estimate (resizeEst). */
  unreadableCandidate?: string;
  skipped?: string;
  /** The served file is undersized: it has growth, and no saving of its own. */
  undersized?: boolean;
  /** The right candidate (srcset) and its file, kept for the quality step. */
  right?: { url: string; bytes: number; width: number; height: number; format: string; buffer: Buffer };
  exact: number;
  est: number;
  estAggressive: number;
  /** "approx": the est. of this element is an approximation (see matchedQualityOf). Absent for an exact est. */
  estimate?: "approx";
  growth: number;
  /** Below need with no wider real candidate: the bytes a larger variant would add, an estimate. Not counted in `growth`. */
  belowNeedAdds?: number;
  /** "approx": the growth is an upscale estimate (no measured file is wider than the one served). Absent for a measured growth. */
  growthApprox?: true;
  group: string;
  /** Quality ratio per delta (projected / served bytes): the image's own, or its group's median. */
  qualityRatio?: Record<number, number>;
  qualityInfo?: QualityInfo;
  /** Set on an element that repeats a URL measured at another element of the viewport: it contributes nothing. */
  duplicateOf?: number;
  loader: string;
  qualityParam: QualityParam;
  /** The CDN negotiates the format of the URL (f_auto, auto=format): see formatAutoOf. Absent otherwise. */
  formatAuto?: true;
  /** The served file is animated (a GIF, animated WebP or APNG): see animated.ts. Absent for a still image. */
  animated?: AnimationInfo;
  /** The served still image's flatness (see vector-art.ts). Absent for an animated, small or undecodable file. */
  flatness?: Flatness;
  /** The CDN's auto quality of the element's group (see applyCdnPolicies). Set on q_auto images only. */
  cdnQuality?: { handled: boolean; saved: number };
}

export interface AnalysisContext {
  pageUrl: string;
  /** The most widths a video is served at (--max-video-widths). Undefined: SCAN_MAX_VIDEO_WIDTHS. */
  maxVideoWidths?: number;
  fetcher: Fetcher;
  /** The page is on a loopback or private host, so its candidates and originals may be too. */
  allowPrivate: boolean;
  deps: QualityDeps;
  /** The browser's bytes of the flat images, kept for the vector check (see FlatBuffers). */
  flatBuffers?: FlatBuffers;
  quality: boolean;
  /**
   * False in a survey: no local resize estimate (est.) for a plain image or a background layer either, so the numbers are
   * exact only. Default true.
   */
  estimates?: boolean;
  /** Only the images for which this is true get the quality and format search (recheck skips unchanged ones). */
  qualityFor?: (inst: Instance) => boolean;
  aggressive: boolean;
  /**
   * Where the estimates (est.) come from: the run's jobs (see estimate-jobs.ts). A page measured with a collector has
   * provisional estimates; it is analysed again with a reader once they are in.
   */
  store: EstimateStore;
  /** Source maps read so far, by chunk URL (the locator reads each chunk's map once). */
  sourceMaps?: Map<string, Promise<SourceMapData | undefined>>;
  /** The most maps this scan reads (see MAX_MAPS_PER_SCAN; an index run reads more). Undefined: MAX_MAPS_PER_SCAN. */
  sourceMapCap?: number;
  /** The run records the dev-server index of each page (see ScanOptions.index). */
  indexOn?: boolean;
  /** The project the scan runs in: resolved source files are read from here (local pages only). */
  projectDir?: string;
  /** The --root given on the command line (absolute), or undefined: see source-root.ts. */
  projectRoot?: string;
  /** The pages are harness routes (--harness): the records are measured-harness whatever their URL. */
  harness?: boolean;
  /** The run's third-party policy: the resource phase fetches no icon the policy blocks. */
  thirdParty?: ThirdPartyPolicy;
}

/** Largest source map read for a chunk: the scanned site is untrusted, so a map is capped in size. */
export const MAX_MAP_BYTES = 20 * 1024 * 1024;
/** Most distinct chunk maps read in one scan (all pages together). */
export const MAX_MAPS_PER_SCAN = 64;
/** Most distinct chunk maps read in one index run (all its pages together): an index covers many pages, each with its chunks. */
export const INDEX_MAPS_PER_SCAN = 512;

/**
 * The source map of a bundled chunk, read once per scan. A chunk on the page's own origin is read at `<chunk>.map`. A dev
 * server's server-side chunk is a file: URL (Next.js Server Components name it in their owner frames, see docs/diff-index-probe.md):
 * on a local target, the Next dev server serves its map at /__nextjs_source-map, for a file inside the project folder only.
 * The query and hash of a chunk URL are not part of its key. At most `sourceMapCap` maps are read (MAX_MAPS_PER_SCAN by
 * default). Undefined when it is refused, absent or unreadable.
 */
export function loadSourceMap(
  ctx: Pick<AnalysisContext, "sourceMaps" | "fetcher" | "allowPrivate" | "pageUrl" | "projectDir" | "projectRoot" | "sourceMapCap">,
  chunk: string,
): Promise<SourceMapData | undefined> {
  const cache = (ctx.sourceMaps ??= new Map());
  const key = chunkKeyOf(chunk);
  if (key === undefined) return Promise.resolve(undefined);
  let pending = cache.get(key);
  if (pending) return pending;
  const mapUrl = mapUrlOf(ctx, key);
  if (mapUrl === undefined || cache.size >= (ctx.sourceMapCap ?? MAX_MAPS_PER_SCAN)) return Promise.resolve(undefined);
  pending = ctx.fetcher
    .get(mapUrl, { allowPrivate: ctx.allowPrivate, maxBytes: MAX_MAP_BYTES })
    .then((body) => (body ? parseSourceMap(body.toString("utf8")) : undefined))
    .catch(() => undefined);
  cache.set(key, pending);
  return pending;
}

/** A chunk URL without its query and hash (undefined when it does not parse). */
function chunkKeyOf(chunk: string): string | undefined {
  try {
    const url = new URL(chunk);
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

/** Where a chunk's map is read: `<chunk>.map` on the page's origin, the dev endpoint for a project file: chunk, else none. */
function mapUrlOf(ctx: Pick<AnalysisContext, "allowPrivate" | "pageUrl" | "projectDir" | "projectRoot">, key: string): string | undefined {
  const url = new URL(key);
  const pageOrigin = new URL(ctx.pageUrl).origin;
  if (url.origin === pageOrigin) return `${key}.map`;
  if (url.protocol !== "file:" || !ctx.allowPrivate) return undefined;
  const root = ctx.projectRoot ?? ctx.projectDir;
  if (root === undefined) return undefined;
  let path: string;
  try {
    path = fileURLToPath(url);
  } catch {
    return undefined;
  }
  const dir = resolve(root);
  if (!path.startsWith(`${dir}/`)) return undefined;
  return `${pageOrigin}/__nextjs_source-map?filename=${encodeURIComponent(path)}`;
}

/** Each observed image's source (through its React owner trace) and component names. */
/**
 * What a resolved source is: on a local page, the project file is read (once per file, capped in size) and its line is
 * checked for an image; on any other page nothing is read from the project and the source stays unchecked.
 */
async function checkSource(
  ctx: AnalysisContext,
  texts: Map<string, Promise<string | undefined>>,
  file: string,
  line: number,
  component: string | undefined,
): Promise<LocatorKind> {
  if (!isLocalTarget(ctx.pageUrl)) return "unchecked";
  if (ctx.projectDir === undefined) return "unread";
  let text = texts.get(file);
  if (!text) {
    text = sourceRootOf(ctx.projectDir, file, ctx.projectRoot).then((root) => readProjectSource(root, file));
    texts.set(file, text);
  }
  const source = await text;
  if (source === undefined) return "unread";
  return imageAtLine(source, line, component) ? "image" : "owner";
}

/** A project file's text, or undefined when it is outside the project, not a file, too large, or unreadable. */
async function readProjectSource(projectDir: string, file: string): Promise<string | undefined> {
  const root = resolve(projectDir);
  const path = resolve(root, file);
  if (!path.startsWith(`${root}/`)) return undefined;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_SOURCE_READ) return undefined;
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Component names from an owner trace. They come from the scanned page, so only identifiers are kept. A production build
 * leaves one- and two-letter minified names, which say nothing about the source, so they are dropped too.
 */
function componentNamesOf(owners: OwnerTrace[]): string[] {
  return owners
    .flatMap((o) => (o.name !== undefined && COMPONENT_NAME.test(o.name) && o.name.length > 2 ? [o.name] : []))
    .slice(0, MAX_OWNERS);
}

async function resolveSources(
  ctx: AnalysisContext,
  observations: ViewportObservation[],
  wanted?: (img: ObservedImage) => boolean,
): Promise<Map<ObservedImage, ResolvedSource>> {
  const resolved = new Map<ObservedImage, ResolvedSource>();
  const texts = new Map<string, Promise<string | undefined>>();
  for (const obs of observations) {
    for (const img of obs.images) {
      if (wanted && !wanted(img)) continue;
      resolved.set(img, await resolveLocator(ctx, texts, img.locator));
    }
  }
  return resolved;
}

/**
 * The owner source of each observed <video> (the same rule as an image's, see resolveLocator): its file:line on a dev build,
 * or the function location on a production build, and the check of that line. Used by the scan's video records and by a
 * locate, which joins the dev page's videos to the measured ones.
 */
async function resolveVideoSources(ctx: AnalysisContext, observations: ViewportObservation[]): Promise<Map<ObservedVideo, ResolvedSource>> {
  const resolved = new Map<ObservedVideo, ResolvedSource>();
  const texts = new Map<string, Promise<string | undefined>>();
  for (const obs of observations) {
    for (const video of obs.videos ?? []) resolved.set(video, await resolveLocator(ctx, texts, video.locator));
  }
  return resolved;
}

/**
 * The source of one observed element from its locator: the React owner chain (dev builds, through the source map), else the
 * owner's function location (production builds), and the check of the file:line against the project file.
 */
async function resolveLocator(ctx: AnalysisContext, texts: Map<string, Promise<string | undefined>>, locator: ObservedLocator | undefined): Promise<ResolvedSource> {
  const owners = locator?.owners ?? [];
  const chain: OwnerSource[] = owners.length > 0 ? await resolveOwnerChain(owners, (chunk) => loadSourceMap(ctx, chunk)) : [];
  const dev = chain[0] !== undefined ? { file: chain[0].file, line: chain[0].line } : undefined;
  // A production build has no owner source: the function locations of the owners stand in (prod-sourcemap).
  const prod = dev === undefined && locator?.functionLocations?.length
    ? await resolveFunctionLocations(locator.functionLocations, (chunk) => loadSourceMap(ctx, chunk))
    : undefined;
  const found = dev ?? prod;
  const via: LocatorVia | undefined = dev ? "react-dev" : prod ? "prod-sourcemap" : undefined;
  const component = componentNamesOf(owners);
  const check = found ? await checkSource(ctx, texts, found.file, found.line, component[0]) : undefined;
  return { file: found?.file, line: found?.line, component, check, via, ownerChain: chain.length > 0 ? chain : undefined };
}

const formatName = (format: string | undefined): string | undefined => (format === "jpg" ? "jpeg" : format);

/**
 * The owner of each CSS background element, by its index (the first viewport that has it). Owners give the component
 * and, when the source resolves, its file. No project file is checked: a background's owner is not an image line.
 */
async function resolveBackgroundSources(ctx: AnalysisContext, observations: ViewportObservation[]): Promise<Map<number, ResolvedSource>> {
  const resolved = new Map<number, ResolvedSource>();
  for (const obs of observations) {
    for (const bg of obs.backgrounds ?? []) {
      if (resolved.has(bg.index)) continue;
      const found = bg.owners.length > 0 ? await resolveOwners(bg.owners, (chunk) => loadSourceMap(ctx, chunk)) : undefined;
      resolved.set(bg.index, { file: found?.file, line: found?.line, component: componentNamesOf(bg.owners) });
    }
  }
  return resolved;
}

/**
 * The local resize estimate (est.) of a served file at `needed` device pixels, as a job of the run: one per unique file,
 * format and target width (see resizeScope). The bisection it starts from is shared by all the widths of one file. Above
 * MATCH_MAX_PIXELS the match is approximate, and so is the estimate (`approx`).
 */
function resizeEstimateOf(
  ctx: AnalysisContext,
  buffer: Buffer,
  format: string,
  needed: number,
): Promise<{ bytes: number; buffer: Buffer; approx?: true } | undefined> {
  return ctx.store.get(resizeScope(buffer, format, clampWidth(needed)), buffer.length, async () => {
    const match = await ctx.store.memo(`match|${hashOf(buffer)}|${format}`, () => matchedQualityOf(buffer, format));
    const out = await resizedEstimate(buffer, format, needed, match?.quality);
    return out && match?.approx ? { ...out, approx: true as const } : out;
  });
}

/**
 * One layer of a CSS background at one viewport. The file is the candidate the browser loaded; the needed pixels come from
 * the box and the background-size (see backgrounds.ts). The saving is a local resize to the needed width at the same
 * format (est.): a layer has no alternative file to measure, and no quality sweep.
 */
async function measureBackground(
  ctx: AnalysisContext,
  obs: ViewportObservation,
  bg: ObservedBackground,
  layerIndex: number,
  layer: BackgroundLayer,
  size: string,
): Promise<BackgroundInstance> {
  const dpr = obs.viewport.dpr;
  const instance: BackgroundInstance = {
    viewport: obs.viewport,
    bg,
    layer: layerIndex,
    url: "",
    bytes: 0,
    pixelWidth: 0,
    displayedCss: 0,
    needed: 0,
    undersized: false,
    est: 0,
    estAggressive: 0,
    size,
  };
  const skip = (reason: string): BackgroundInstance => ({ ...instance, skipped: reason });
  if (bg.hidden) {
    // Not shown on load. Its file is measured only if the browser downloaded it (display:none usually does not download).
    const loaded = layer.dataUri ? undefined : pickLoaded(layer.candidates, (url) => obs.responses.get(url)?.buffer !== undefined, dpr);
    if (!loaded) return skip("hidden");
    const downloaded = obs.responses.get(loaded.url) as ResponseRecord;
    return {
      ...instance,
      url: loaded.url,
      bytes: downloaded.bytes,
      pixelWidth: downloaded.pixels?.width ?? 0,
      format: formatName(downloaded.pixels?.format),
      hidden: bg.hiddenReason,
      ...(bg.inPanel === true ? { inPanel: true as const } : {}),
      ...(bg.hover === true ? { hover: true as const } : {}),
    };
  }
  if (bg.width < MIN_RENDERED_PX || bg.height < MIN_RENDERED_PX) return skip("under 16 px");
  if (layer.dataUri) return skip("data URI");
  const chosen = pickLoaded(layer.candidates, (url) => obs.responses.get(url)?.buffer !== undefined, dpr);
  if (!chosen) return skip("not loaded");
  const response = obs.responses.get(chosen.url) as ResponseRecord;
  const served = response.pixels;
  // A vector layer keeps its file's bytes and src (the record names the file); it is not a saving.
  if (response.contentType?.toLowerCase().includes("svg") || served?.format === "svg") {
    return { ...instance, url: chosen.url, bytes: response.bytes, pixelWidth: served?.width ?? 0, format: "svg", skipped: "vector" };
  }
  if (!served) return skip("not decodable");
  const natural = { width: served.width / chosen.resolution, height: served.height / chosen.resolution };
  const displayed = displayedCssWidth(size, { width: bg.width, height: bg.height }, natural);
  if (displayed === undefined || !Number.isFinite(displayed) || displayed <= 0) return skip("background-size not read");
  const needed = neededDevicePixels(displayed, dpr);
  Object.assign(instance, {
    url: chosen.url,
    bytes: response.bytes,
    pixelWidth: served.width,
    format: formatName(served.format),
    displayedCss: displayed,
    needed,
    undersized: served.width < UNDERSIZED_RATIO * needed,
  });
  const animated = animationOfBuffer(response.buffer as Buffer);
  if (animated !== undefined) instance.animated = animated;
  const flatness = await stillFlatness(response, served, animated !== undefined);
  if (flatness !== undefined) instance.flatness = flatness;
  if (flatness?.flat === true) ctx.flatBuffers?.offer(chosen.url, response.buffer as Buffer, response.bytes);
  if (ctx.estimates !== false && animated === undefined && served.width > PLAIN_RESIZE_RATIO * needed && served.format) {
    const resized = await measure("background resize estimate", () => resizeEstimateOf(ctx, response.buffer as Buffer, served.format as string, needed));
    if (resized) Object.assign(instance, approxEst(Math.max(0, response.bytes - resized.bytes), resized.approx));
  }
  return instance;
}

/** The est. fields of an instance: the saving, and the approx marker when the estimate is one. */
function approxEst(saving: number, approx: true | undefined): Pick<Instance, "est" | "estAggressive" | "estimate"> {
  return approx ? { est: saving, estAggressive: saving, estimate: "approx" } : { est: saving, estAggressive: saving };
}

/**
 * The width of the source a plain image was made from, when it is known. An Astro dev href says it (origWidth). A served file with
 * no transform mark is an original, so its own width is the source. A derivative with a known original is measured from it (one fetch,
 * cached by the fetcher). A derivative with no known original has no known source (undefined).
 */
async function plainSourceWidth(ctx: AnalysisContext, img: ObservedImage, servedWidth: number): Promise<number | undefined> {
  const fromHref = origWidthOf(img.currentSrc, ctx.pageUrl);
  if (fromHref !== undefined) return fromHref;
  const reference = referenceUrl(img.currentSrc, ctx.pageUrl);
  if (!isDerivativeUrl(img.currentSrc, ctx.pageUrl, reference !== undefined)) return servedWidth;
  if (reference === undefined) return undefined;
  const buffer = await measure("fetch: plain reference", () => ctx.fetcher.get(reference, { allowPrivate: ctx.allowPrivate })).catch(() => undefined);
  if (buffer === undefined) return undefined;
  const pixels = await pixelSize(buffer as Buffer);
  return pixels !== undefined && pixels.width > 0 ? pixels.width : undefined;
}

async function baseline(ctx: AnalysisContext, obs: ViewportObservation, img: ObservedImage): Promise<Instance> {
  const dpr = obs.viewport.dpr;
  const needed = Math.ceil(img.renderedWidth * dpr);
  const instance: Instance = {
    viewport: obs.viewport,
    element: img.index,
    img,
    url: img.currentSrc,
    bytes: 0,
    pixelWidth: 0,
    renderedWidth: img.renderedWidth,
    needed,
    kind: "skipped",
    exact: 0,
    est: 0,
    estAggressive: 0,
    growth: 0,
    group: "",
    ...loaderOf(img.currentSrc, ctx.pageUrl),
  };
  const skip = (reason: string): Instance => ({ ...instance, skipped: reason });

  // A theme image is shown in the dark colour scheme (see markThemeAtStep): hidden here in the light one, and not a never-shown
  // element, so it gets no "remove it" fix. Its light bytes are not a saving.
  // A theme copy is loaded and kept as a record: hidden here, its bytes reported as a theme copy (HiddenFix.themeCopy), not skipped.
  // A colour-scheme pair the emulated scheme cannot flip (a class switch, dark:hidden) is a class copy, informational only.
  const themeCopy: "system" | "class" | undefined =
    img.theme === true ? "system" : img.hidden !== undefined && isThemePair(img.themeClasses) ? "class" : undefined;
  // A hidden element is measured whatever its box: its file was downloaded, and that is what the page spends (see hidden).
  if (img.renderedWidth < MIN_RENDERED_PX && img.hidden === undefined) return skip("under 16 px");
  if (!img.currentSrc || img.currentSrc.startsWith("data:")) return skip("data URI");
  const response = obs.responses.get(img.currentSrc);
  if (!response?.buffer) return skip("not loaded");
  const served = response.pixels;
  if (img.hidden !== undefined) {
    // Loaded but not shown at this viewport: the bytes, and nothing to fix in the file itself (no sizes, no quality, no saving).
    instance.kind = "hidden";
    if (themeCopy !== undefined) instance.themeCopy = themeCopy;
    Object.assign(instance, { bytes: response.bytes, pixelWidth: served?.width ?? 0, format: served?.format ? formatName(served.format) : undefined });
    const hiddenAnimated = animationOfBuffer(response.buffer as Buffer);
    if (hiddenAnimated !== undefined) instance.animated = hiddenAnimated;
    return instance;
  }
  if (response.contentType?.toLowerCase().includes("svg") || served?.format === "svg") return skip("vector");
  if (!served) return skip("not decodable");
  Object.assign(instance, { bytes: response.bytes, pixelWidth: served.width, format: formatName(served.format) });
  const animated = animationOfBuffer(response.buffer as Buffer);
  if (animated !== undefined) instance.animated = animated;
  const flatness = await stillFlatness(response, served, animated !== undefined);
  if (flatness !== undefined) instance.flatness = flatness;
  if (flatness?.flat === true) ctx.flatBuffers?.offer(img.currentSrc, response.buffer as Buffer, response.bytes);

  const candidates = servedCandidatesOf(img, ctx.pageUrl);
  if (candidates.length > 0) {
    const largest = Math.max(...candidates.map((c) => c.width));
    // The undersized flag keeps its meaning (a larger candidate exists and the browser picked one below 0.9 x its need: isUndersized).
    // The largest file below the wanted width is a separate signal, belowNeed, and its growth is predicted from it (Fable review 4).
    const wanted = Math.ceil(img.renderedWidth * dpr);
    const need = neededWidth(img.renderedWidth, dpr, largest);
    const right = rightCandidate(candidates, need);
    instance.kind = "srcset";
    instance.needed = need;
    const belowNeed = belowNeedOf(largest, wanted);
    if (belowNeed !== undefined) instance.belowNeed = belowNeed;
    const undersized = isUndersized(served.width, need, largest);
    if (undersized) instance.undersized = true;
    let rightBuffer: Buffer | undefined;
    if (right.url === img.currentSrc) {
      rightBuffer = response.buffer;
    } else {
      // A candidate the browser loaded at this viewport is reused; otherwise it is fetched once, as the page advertises it.
      rightBuffer =
        obs.responses.get(right.url)?.buffer ??
        (await measure("fetch: srcset candidate", () => ctx.fetcher.get(right.url, { allowPrivate: ctx.allowPrivate })));
    }
    if (rightBuffer) {
      const rightPixels = right.url === img.currentSrc ? served : await measure("decode: pixel size", () => pixelSize(rightBuffer as Buffer));
      if (rightPixels?.format) {
        instance.right = {
          url: right.url,
          bytes: rightBuffer.length,
          width: rightPixels.width,
          height: rightPixels.height,
          format: formatName(rightPixels.format) ?? rightPixels.format,
          buffer: rightBuffer,
        };
      }
    } else {
      // The candidate's file cannot be read (not fetched, or a replay miss): its saving is not measured, and a silent zero would hide it.
      // A local resize of the served file to the candidate's width is the estimate instead (est., approx). It is flagged resizeEst, so
      // images.ts books it as a resize, not as a quality claim (which has no scored target here).
      // The same guards as the plain and background estimates: not in a survey, not an animated file (its saving is an encode), a known
      // format, and only when the served file is wider than the candidate's width by the resize ratio (else there is nothing to resize).
      const resizable = ctx.estimates !== false && animated === undefined && served.format !== undefined && served.width > PLAIN_RESIZE_RATIO * right.width;
      const resized = resizable
        ? await measure("unreadable candidate resize estimate", () => resizeEstimateOf(ctx, response.buffer as Buffer, served.format as string, right.width))
        : undefined;
      if (resized) {
        // Always approx: a resize estimate is never an exact saving, whatever its size (the label is not gated on the decoded size).
        const saving = Math.max(0, response.bytes - resized.bytes);
        Object.assign(instance, { est: saving, estAggressive: saving, estimate: "approx" as const });
        instance.resizeEst = true;
        instance.unreadableCandidate = right.url;
      }
    }
    // The growth candidate: the smallest real candidate that covers the wanted width, or the largest when none does (the file the
    // browser gets once a larger one is offered). Its own measured bytes are the growth when it is wider than the file served
    // (bakerydemo-rc5: the rc5 figures are exactly these). Without a wider real candidate there is nothing measured to add.
    const growthCandidate = rightCandidate(candidates, wanted);
    if (growthCandidate.width > served.width) {
      let growthBuffer: Buffer | undefined =
        growthCandidate.url === right.url ? rightBuffer : obs.responses.get(growthCandidate.url)?.buffer;
      growthBuffer ??= await measure("fetch: growth candidate", () => ctx.fetcher.get(growthCandidate.url, { allowPrivate: ctx.allowPrivate }));
      if (growthBuffer !== undefined) {
        instance.growth = Math.max(0, growthBuffer.length - response.bytes);
      } else {
        // A wider candidate the scan could not read: an upscale estimate (approx), as the only figure there is.
        instance.growth = Math.max(0, upscaledBytesOf(response.bytes, served.width, growthCandidate.width) - response.bytes);
        instance.growthApprox = true;
      }
    } else if (belowNeed !== undefined) {
      // Below need with no wider real candidate: a larger variant would add about this many bytes (an estimate). Whether it is counted
      // depends on the source (images.ts): the source's width caps the estimate, and when the source is the limit it is zero.
      const sourceWidth = origWidthOf(img.currentSrc, ctx.pageUrl);
      if (sourceWidth !== undefined) instance.sourcePx = sourceWidth;
      const adds = upscaledBytesOf(response.bytes, served.width, wanted, sourceWidth) - response.bytes;
      if (adds > 0) instance.belowNeedAdds = adds;
    }
    return instance;
  }

  // No w-descriptor srcset. The layout's need is kept whole (wanted), and the file is undersized when the browser gets fewer pixels
  // than that (the rule backgrounds use). The source width, when known, caps the need the estimate and the variants use (neededPx):
  // a derivative served smaller than its source is not capped at its own width.
  instance.kind = "plain";
  instance.wanted = needed;
  instance.undersized = served.width < UNDERSIZED_RATIO * needed;
  // A plain file is its own largest candidate: below the need, a larger variant is the only fix (the same signal as a srcset).
  const plainBelow = belowNeedOf(served.width, needed);
  if (plainBelow !== undefined) instance.belowNeed = plainBelow;
  const sourcePx = await plainSourceWidth(ctx, img, served.width);
  if (sourcePx !== undefined) instance.sourcePx = sourcePx;
  instance.needed = sourcePx !== undefined ? Math.min(needed, sourcePx) : needed;
  // A wider file than the variant is estimated by a local resize at its own format (est.), to the variant width the hint would serve
  // (plainVariantNeed): the variants are whole steps, so the exact need predicts the wrong bytes. An animated file gets no resize
  // estimate: its saving is an encode.
  const variant = plainVariantNeed(needed, sourcePx);
  if (ctx.estimates !== false && instance.animated === undefined && served.width > PLAIN_RESIZE_RATIO * variant && served.format) {
    const resized = await measure("plain resize estimate", () => resizeEstimateOf(ctx, response.buffer as Buffer, served.format as string, variant));
    if (resized) Object.assign(instance, approxEst(Math.max(0, response.bytes - resized.bytes), resized.approx));
  }
  // A variant wider than the file served adds bytes: the fix raises the width, so its bytes are sharpness growth, not a saving
  // (starlight-rc5 1: six undersized avatars were booked as a resize saving on the one viewport that was not undersized).
  if (instance.animated === undefined && variant > served.width) {
    instance.growth = Math.max(0, upscaledBytesOf(response.bytes, served.width, variant, sourcePx) - response.bytes);
    instance.growthApprox = true;
  }
  return instance;
}

/** The most frequent value, the first seen among ties. */
function modeOf(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0];
  for (const [v, n] of counts) if (n > (counts.get(best) ?? 0)) best = v;
  return best;
}

/**
 * The hint for a group whose loader limits the quality: none (re-export the sources), auto (the CDN's auto quality: handled
 * by the CDN, or an explicit q_<Q> when its est. saving is worth it: see applyCdnPolicies), or tunable (the quality the
 * estimate lands on, once there is one).
 */
export function qualityHintFor(
  loader: string,
  qualityParam: QualityParam,
  estQuality: number | undefined,
  cdn?: { handled: boolean; saved: number },
): string | undefined {
  if (qualityParam === "none") return `${loader}: no quality parameter — re-export sources at lower quality`;
  if (qualityParam === "auto") {
    if (cdn === undefined || cdn.handled) return `quality handled by ${loader} (q_auto)`;
    const explicit = estQuality === undefined ? "q_<N>" : `q_${estQuality}`;
    return `${loader}: q_auto leaves ${Math.round(cdn.saved / 1024)} KB per view; an explicit ${explicit} passes SSIMULACRA2`;
  }
  return estQuality === undefined ? undefined : `${loader}: set quality=${estQuality}`;
}

/**
 * A CDN's auto quality (Cloudinary q_auto) is handled by the CDN when its est. quality saving is below this share of its
 * group's served bytes. Such a group's quality saving is not counted; the hint says the CDN handles it. Named, not tuned.
 */
export const CDN_AUTO_QUALITY_SHARE = 0.1;

/**
 * The CDN's own quality and format, so ImgTune does not nag about them. A jpeg or png whose format the CDN negotiates
 * (f_auto, auto=format) loses its format saving: no format change is proposed for it. A group of q_auto images is
 * handled by the CDN when its est. quality saving is below CDN_AUTO_QUALITY_SHARE of its served bytes: its est. is then
 * zero (the hint names the CDN). Otherwise its est. stays and the group names an explicit quality. Runs after applyQuality.
 */
export function applyCdnPolicies(instances: Instance[], viewportCount: number): void {
  for (const inst of instances) {
    const lossless = inst.format === "jpeg" || inst.format === "png" || (inst.format === "gif" && inst.animated === undefined);
    // A resize estimate (resizeEst) is not a format or quality claim: the CDN's policies leave it alone.
    if (inst.formatAuto === true && inst.kind !== "skipped" && inst.kind !== "hidden" && lossless && inst.resizeEst !== true) {
      inst.est = 0;
      inst.estAggressive = 0;
    }
  }
  const groups = new Map<string, Instance[]>();
  for (const inst of instances) {
    if (inst.qualityParam !== "auto" || inst.kind === "skipped" || inst.kind === "hidden" || inst.resizeEst === true) continue;
    const list = groups.get(inst.group);
    if (list) list.push(inst);
    else groups.set(inst.group, [inst]);
  }
  for (const members of groups.values()) {
    const served = members.reduce((sum, m) => sum + m.bytes, 0) / viewportCount;
    const saved = members.reduce((sum, m) => sum + m.est, 0) / viewportCount;
    const handled = served > 0 && saved < CDN_AUTO_QUALITY_SHARE * served;
    for (const m of members) {
      if (handled) {
        m.est = 0;
        m.estAggressive = 0;
      }
      m.cdnQuality = { handled, saved };
    }
  }
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2 === 1 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The quality step: per group, up to SAMPLES_PER_GROUP images are scored at the reference viewport (those with a known
 * original). Their median ratio applies to every other image of the group that has a reference.
 */
async function estimateQualities(ctx: AnalysisContext, all: Instance[], refName: string): Promise<void> {
  const groups = new Map<string, Instance[]>();
  for (const inst of all) {
    // An animated file has no quality sweep: its saving is an encode (see video-analysis.ts), not a re-encode of the still.
    if (inst.kind !== "srcset" || !inst.right || inst.animated !== undefined) continue;
    if (ctx.qualityFor && !ctx.qualityFor(inst)) continue;
    const list = groups.get(inst.group);
    if (list) list.push(inst);
    else groups.set(inst.group, [inst]);
  }
  // The samples of each group, in document order: the first SAMPLES_PER_GROUP images at the reference viewport that have a
  // known original and a file a sweep can save on (see sweepMark). Planned first, so the estimates can run side by side.
  const plans = [...groups.values()].map((members) => {
    const samples: Instance[] = [];
    for (const member of members.filter((m) => m.viewport.name === refName)) {
      if (samples.length >= SAMPLES_PER_GROUP) break;
      if (!referenceUrl(member.url, ctx.pageUrl) || sweepMark(member)) continue;
      samples.push(member);
    }
    return { members, samples };
  });
  const sampled = plans.flatMap((plan) => plan.samples);
  const outcomes = await mapLimit(sampled, QUALITY_PARALLEL, (member) => sampleQuality(ctx, member));
  const outcomeOf = new Map(sampled.map((member, i) => [member, outcomes[i]]));
  for (const { members, samples } of plans) {
    const ratios2: number[] = [];
    const ratios4: number[] = [];
    for (const member of samples) {
      const outcome = outcomeOf.get(member);
      if (!outcome) continue;
      member.qualityRatio = { ...outcome.ratio };
      member.qualityInfo = outcome.info;
      ratios2.push(outcome.ratio[SCAN_DELTA]);
      if (ctx.aggressive) ratios4.push(outcome.ratio[SCAN_AGGRESSIVE_DELTA]);
    }
    const group2 = median(ratios2);
    const group4 = median(ratios4);
    // The group's target: the highest target its samples found. A member past the samples takes it, so its saving has a target
    // (val4 review 1): without it the group estimate's saving is booked as a quality saving with no quality to name.
    const targets = samples.map((m) => outcomeOf.get(m)?.info?.target).filter((t): t is number => t !== undefined);
    const groupTarget = targets.length > 0 ? Math.max(...targets) : undefined;
    // The group's AVIF target, the same way: the highest AVIF quality its samples needed to meet the bar.
    const avifTargets = samples.map((m) => outcomeOf.get(m)?.info?.avifTarget).filter((t): t is number => t !== undefined);
    const groupAvif = avifTargets.length > 0 ? Math.max(...avifTargets) : undefined;
    for (const member of members) {
      if (member.qualityRatio || !referenceUrl(member.url, ctx.pageUrl)) continue;
      const mark = sweepMark(member);
      // A member with no group ratio gets no quality info, unless it is marked skipped-small (then the mark says why).
      if (group2 === undefined && mark === undefined) continue;
      const current = currentQuality(member.url, ctx.pageUrl);
      if (group2 !== undefined) {
        member.qualityRatio = ctx.aggressive && group4 !== undefined ? { [SCAN_DELTA]: group2, [SCAN_AGGRESSIVE_DELTA]: group4 } : { [SCAN_DELTA]: group2 };
      }
      member.qualityInfo = {
        current: current.quality,
        qualityAssumed: current.assumed,
        sampled: false,
        ...mark,
        ...(group2 !== undefined && groupTarget !== undefined ? { target: groupTarget } : {}),
        ...(group2 !== undefined && groupAvif !== undefined ? { avifTarget: groupAvif } : {}),
      };
    }
  }
}

/**
 * The identity of a quality sample's estimate: the original (by its URL, which the run fetches once), the served file (by
 * its content), the width, the scorer and the encoder, the current quality and the deltas, with the tool version.
 */
export function qualityJobKey(original: string, right: NonNullable<Instance["right"]>, scorerId: string, current: number, deltas: number[]): string {
  // A JPEG or PNG estimate also carries the AVIF target (QualityEstimate.avifTarget), which estimates cached before it lack. The tag
  // makes only those entries miss; the cache version stays, so WebP and AVIF estimates keep their keys.
  const lossless = right.format === "jpeg" || right.format === "png";
  return [
    "quality",
    original,
    `w${right.width}`,
    scorerId,
    ENCODER_ID,
    `served ${hashOf(right.buffer)}`,
    right.format,
    `bytes ${right.bytes}`,
    `q${current}`,
    `deltas ${deltas.join(",")}`,
    ...(lossless ? ["avif-target-1"] : []),
    `imgtune ${IMGTUNE_VERSION}`,
    `cache ${CACHE_VERSION}`,
  ].join("|");
}

/** One quality sample: the original's body and the estimate for the member's served file. Undefined when either is missing. */
async function sampleQuality(ctx: AnalysisContext, member: Instance): Promise<{ ratio: Record<number, number>; info: QualityInfo } | undefined> {
  const original = referenceUrl(member.url, ctx.pageUrl);
  const right = member.right;
  if (!original || !right) return undefined;
  const current = currentQuality(member.url, ctx.pageUrl);
  const deltas = ctx.aggressive ? [SCAN_DELTA, SCAN_AGGRESSIVE_DELTA] : [SCAN_DELTA];
  const key = qualityJobKey(original, right, ctx.deps.scorerId ?? "cpu", current.quality, deltas);
  const estimate = await ctx.store.get(key, right.bytes, async () => {
    count("quality samples");
    const buffer = await measure("fetch: original", () => ctx.fetcher.get(original, { allowPrivate: ctx.allowPrivate }));
    if (!buffer) return undefined;
    return measure("quality estimate", () =>
      estimateQuality(
        {
          original: buffer,
          served: right.buffer,
          format: right.format,
          bytes: right.bytes,
          width: right.width,
          height: right.height,
          current: current.quality,
        },
        deltas,
        ctx.deps,
      ),
    ).catch(() => undefined);
  });
  if (!estimate) return undefined;
  return {
    ratio: { ...estimate.ratio },
    info: {
      current: current.quality,
      qualityAssumed: current.assumed,
      target: estimate.target,
      format: estimate.format,
      avifTarget: estimate.avifTarget,
      sampled: true,
    },
  };
}

/**
 * The sweep mark of a member whose served file is too small for a sweep to matter: the quality and format sweep saves at
 * most the bytes of the file it acts on, so below SWEEP_MIN_BYTES the saving is under 2 KB. Such a member is not sampled.
 */
function sweepMark(member: Instance): { sweep: "skipped-small" } | undefined {
  return member.right !== undefined && member.right.bytes < SWEEP_MIN_BYTES ? { sweep: "skipped-small" } : undefined;
}

/**
 * Turns the quality ratios into savings on top of the right file (est.). An undersized image saves nothing: its growth is
 * reported apart, and is never subtracted from another image's saving.
 */
export function applyQuality(inst: Instance): void {
  // A below-need file is replaced by a larger one, so its own quality saving is not realised (as an undersized file's is not).
  if (inst.undersized || inst.belowNeed !== undefined) {
    inst.exact = 0;
    inst.est = 0;
    inst.estAggressive = 0;
    return;
  }
  if (!inst.right) return;
  const r2 = inst.qualityRatio?.[SCAN_DELTA] ?? 1;
  const r4 = inst.qualityRatio?.[SCAN_AGGRESSIVE_DELTA] ?? r2;
  const net = netSavings(inst.bytes, inst.right.bytes, r2);
  inst.exact = net.exact;
  inst.est = net.est;
  inst.estAggressive = netSavings(inst.bytes, inst.right.bytes, r4).est;
}

export interface ImageReport {
  /** The saving is a local resize estimate for an unreadable srcset candidate (approx); see Instance.resizeEst. */
  resizeEst?: true;
  url: string;
  bytes: number;
  format?: string;
  pixelWidth: number;
  renderedWidth: number;
  dpr: number;
  needed: number;
  firstViewport: boolean;
  kind: "srcset" | "plain" | "skipped" | "hidden";
  skipped?: string;
  sizes?: string;
  right?: { url: string; bytes: number; width: number };
  exactSaved: number;
  estSaved: number;
  estAggressiveSaved?: number;
  /** "approx": the est. saving is an approximation (see Instance.estimate). */
  estimate?: "approx";
  sharpnessGrowth: number;
  /** "approx": the sharpness growth is an upscale estimate (the wider file was not measured). Absent for a measured growth. */
  sharpnessGrowthApprox?: true;
  /** The served file is undersized: a larger candidate exists and the browser picked one below 0.9 x its need (see isUndersized). */
  undersized?: true;
  group: string;
  quality?: QualityInfo;
  qualityNA: boolean;
  loader: string;
  /** Index of the element measured instead, when this element repeats its URL (its savings are zero). */
  duplicateOf?: number;
}

export interface ViewportReport {
  imageBytes: number;
  exactSaved: number;
  estSaved: number;
  estAggressiveSaved?: number;
  sharpnessGrowth: number;
  /** "approx": the sharpness growth of this viewport includes an upscale estimate. */
  sharpnessGrowthApprox?: true;
  /** What the page's largest contentful paint is at this viewport: an image, another element, or none (absent: not read). */
  lcp?: "image" | "other" | "none";
  images: ImageReport[];
  /** The CSS background layers at this viewport (not in the totals above). Absent in a light read. */
  backgrounds?: BackgroundTotals;
}

export interface GroupReport {
  key: string;
  sizes?: string;
  suggestedSizes?: string;
  estQuality?: number;
  /** The loader most of the group's images come from. */
  loader?: string;
  /** How the loader's quality parameter limits the saving: the hint for the quality step. */
  qualityHint?: string;
  /** Mean over the viewports the group is shown at: exact + est. bytes per page view. */
  savedBytes: number;
  /** Some member's est. saving is an approximation: the group's savedBytes is marked approx. */
  estApprox?: true;
  members: number;
  samples: string[];
  hint?: string;
  /** Plain images with no srcset (see isPlainNoSrcset): the variant widths to serve, in place of a sizes change. */
  srcset?: { widths: number[] };
}

/**
 * ok: measured. blocked: a challenge page. robots: robots.txt disallows the page. redirected: the page ends on another
 * site, or on a URL robots.txt disallows, so nothing is measured (finalUrl says where it went). failed: an error.
 * broken: measured, but not as the app is (see broken.ts): no page numbers, and no total counts it.
 */
export type PageStatus = "ok" | "blocked" | "robots" | "redirected" | "failed" | "broken";

/** The `robots` value recorded for a page on a loopback or private host: its owner's own server is not checked. */
export const ROBOTS_SKIPPED_LOCAL = "skipped (local host)";

/**
 * Which scorer made a page's SSIMULACRA2 numbers. `cpuFallbacks` counts the scores the CPU took after the GPU scorer
 * failed during this page; it is absent when there were none.
 */
export interface PageScorer {
  name: "cpu" | "gpu";
  /** The device index the scorer opened (CUDA's numbering within the visible devices, see deviceOrder). */
  device?: number;
  deviceName?: string;
  /** CUDA_DEVICE_ORDER as the scorer ran with it (FASTEST_FIRST when unset). */
  deviceOrder?: string;
  /** CUDA_VISIBLE_DEVICES as the scorer ran with it (imgtune's own restriction when the user set none). */
  visibleDevices?: string;
  cpuFallbacks?: number;
}


export type { HiddenPage } from "./images.js";

export interface PageResult {
  url: string;
  host: string;
  /** The dev-server index of the page (diff/index-read.ts): its owner files, chunk files and body digests. Index runs only. */
  indexed?: PageIndex;
  /** The page's `<video>` elements with a file source, one record each (absent when the page has none). See video-analysis.ts. */
  videos?: VideoRecord[];
  /** The media phase's note for the run (the missing-ffmpeg note), on a page that has media (see media-phase.ts). */
  mediaNote?: string;
  /** The resource findings of the page (sorted by saving), when the resource phase ran (see resources/phase.ts). */
  resources?: ResourceFinding[];
  /** The JavaScript and CSS check's notes for the page, not findings: a route type too few pages to judge (see js/findings.ts). */
  jsNotes?: string[];
  /** The vector check's note for the run (the missing vectorizer), on a page with flat images (see vector-phase.ts). */
  vectorNote?: string;
  scannedAt: string;
  imgtuneVersion: string;
  metric: "ssimulacra2";
  /** The scorer that made the numbers: the CPU, or the GPU (see PageScorer). Absent in scans from before --gpu. */
  scorer?: PageScorer;
  delta: number;
  aggressiveDelta?: number;
  viewports: string[];
  status: PageStatus;
  error?: string;
  /** Set when robots.txt was not checked: the page is on a loopback or private host. */
  robots?: string;
  /** True when robots.txt disallowed the page (or the URL it ended on) and it was scanned anyway (--ignore-robots). */
  robotsIgnored?: true;
  /** The URL the page ended on, when it differs from `url` (a navigation of its own). */
  finalUrl?: string;
  /** True when the page's `load` event did not come within the cap; its figures were taken anyway. */
  loadTimedOut?: boolean;
  /** Linked stylesheets that did not load, per viewport (only when some did): the widths measured there are not valid. */
  stylesheetsFailed?: Record<string, number>;
  /** The hosts the failed stylesheets were loaded from (only when some failed): named in the broken reason. */
  stylesheetHosts?: string[];
  /** The stylesheets the browser applied, the most in any view (only when some failed): none applied means the page is unstyled. */
  stylesheetsLoaded?: number;
  /** The HTTP status of the document, per viewport, when it is an error (400 and up). */
  documentStatus?: Record<string, number>;
  /** Why the page is broken (status "broken"): the kind, the reason and the likely fix. */
  broken?: BrokenInfo;
  /** The robots.txt rule that disallowed the page, when it was scanned anyway (--ignore-robots). */
  robotsRule?: string;
  /** A note that the page ended on another URL, with the URL in it. */
  redirectNote?: string;
  nextjs: boolean;
  perViewport: Record<string, ViewportReport>;
  page?: PageNumbers;
  groups: GroupReport[];
  counts: { images: number; qualityNA: number; skipped: number; blockedRequests: number; byLoader: Record<string, number> };
  /** One fix record per distinct image element, merged across viewports (see images.ts). */
  images?: ImageRecord[];
  /** Lazy images that never loaded at any viewport. */
  notLoaded?: number;
  /** The CSS background layers of the page: a separate line, not in the headline (see backgrounds.ts). */
  backgrounds?: BackgroundPage;
  /**
   * The images the browser loaded that are not shown at some viewport: a separate line, not in the savings (see HiddenFix).
   * Absent when there are none.
   */
  hidden?: HiddenPage;
  /**
   * The candidates (an opacity, clipped or zero-size copy) of the viewports that were past REVEAL_CAP: not re-read after a
   * scroll, so their hidden reason is the snapshot's. Absent when every candidate was re-read.
   */
  revealCapped?: number;
  /** Scanned with --harness: measured in isolation (the rung of every record is measured-harness). */
  harness?: true;
  /** Written once the page is done: a page without it (an interrupted run) is scanned again by --resume. */
  complete?: true;
  /** Set when the page's image bytes changed between two loads (see load-variance.ts): its numbers are the first load's. */
  variesBetweenLoads?: VariesBetweenLoads;
  /** The options the page was scanned with: --resume reuses a page only when they are the same. */
  options?: ScanRecordOptions;
  /** Set on a page that `scan --locate-only` read the sources of from a dev page (see locate-join.ts). */
  locate?: LocateSummary;
  /** Requests to other sites the browser was stopped from making, over the page's viewports (0 unless --block-third-party). */
  thirdPartyBlocked?: number;
  /** sha256 of the sorted, unique image URLs (query included) over all viewports (see imageUrlSetHashOf). */
  imageUrlSetHash?: string;
}

/** What a page's output depends on: the scan options and the imgtune version. */
export interface ScanRecordOptions {
  imgtuneVersion: string;
  aggressive: boolean;
  quality: boolean;
  viewports: string[];
  ignoreRobots: boolean;
  /** A storage state (logged-in session) was applied to every context. Its contents are not recorded. */
  storageState: boolean;
  /** The scorer asked for. Scans from before --gpu have none: that is "cpu". */
  scorer: "cpu" | "gpu";
  /** --harness: the pages are measured in isolation. Absent (not false) otherwise, so older scans still match. */
  harness?: true;
  /** The network-idle cap, when it is not the default. Absent otherwise, so older scans still match. */
  idleTimeoutMs?: number;
  /** A --survey scan: its numbers are exact savings only. Absent (not false) otherwise, so older scans still match. */
  survey?: true;
  /** Third-party requests: "allowed" (the default) or "blocked" (--block-third-party). Scans from before blocking had a default have none: they count as allowed. */
  thirdParty: "blocked" | "allowed";
  /**
   * The media settings, recorded when the encodes can run (see recordOptionsOf). Absent otherwise, so older pages still
   * resume. `ffmpeg` is whether ffmpeg was found: a page scanned without it has no encodes.
   */
  mediaBudget?: number;
  mediaTime?: number;
  videoBar?: number;
  videoStillBar?: number;
  maxVideoWidths?: number;
  ffmpeg?: boolean;
  /**
   * The resource capture and analysis (--no-resources turns both off). Recorded as it is, so a page scanned without them
   * is not resumed by a scan with them (its page has no resource findings). Absent in scans from before 0.3.
   */
  resources?: boolean;
  /**
   * The vector check's settings, recorded when it can run (quality on, not a survey): the budget, and whether the vectorizer
   * was installed. Absent otherwise, so older pages still resume.
   */
  svgBudget?: number;
  vectorizer?: boolean;
  /** The opt-in checks turned on by --checks, sorted. Absent when none, so older scans still match. */
  checks?: OptInCheck[];
  /** The hosts kept while blocking (--allow-host), sorted. Absent when there are none. */
  allowHosts?: string[];
  /**
   * How the viewports were loaded: "shared" (--shared-loads: a class of viewports is one page load, resized for the rest).
   * Absent for a fresh load (the default, and every scan before this option), so older scans still match.
   */
  loads?: "shared";
}

/** The options of one page's output, for the completeness check of --resume. */
export function recordOptionsOf(
  opts: Pick<
    ScanOptions,
    "aggressive" | "quality" | "viewports" | "ignoreRobots" | "storageState" | "gpu" | "harness" | "idleTimeoutMs" | "survey" | "thirdParty" | "sharedLoads" | "mediaBudget" | "mediaTime" | "videoBar" | "videoStillBar" | "maxVideoWidths" | "resources" | "svgBudget" | "checks"
  >,
  ffmpeg?: boolean,
  vectorizer?: boolean,
): ScanRecordOptions {
  const thirdParty = opts.thirdParty ?? DEFAULT_THIRD_PARTY;
  // The media settings are recorded when encodes can run, so a page scanned under other settings (or without ffmpeg) is
  // not reused by --resume. Without encodes they are left out, and the record keeps its shape.
  const encodes = opts.quality === true && opts.survey !== true && ffmpeg !== undefined;
  const media = encodes
    ? {
        mediaBudget: opts.mediaBudget ?? DEFAULT_MEDIA_BUDGET,
        mediaTime: opts.mediaTime ?? DEFAULT_MEDIA_TIME,
        videoBar: opts.videoBar ?? DEFAULT_VIDEO_BAR,
        videoStillBar: opts.videoStillBar ?? DEFAULT_VIDEO_STILL_BAR,
        maxVideoWidths: opts.maxVideoWidths ?? SCAN_MAX_VIDEO_WIDTHS,
        ffmpeg,
      }
    : {};
  // The vector settings are recorded only with the vector check on: its budget has no effect without it.
  const vector =
    opts.quality === true && opts.survey !== true && opts.checks?.has("vector") === true
      ? { svgBudget: opts.svgBudget ?? DEFAULT_SVG_BUDGET, vectorizer: vectorizer === true }
      : {};
  const checks = opts.checks !== undefined && opts.checks.size > 0 ? { checks: [...opts.checks].sort() } : {};
  return {
    ...media,
    ...vector,
    ...checks,
    imgtuneVersion: IMGTUNE_VERSION,
    aggressive: opts.aggressive,
    quality: opts.quality,
    viewports: opts.viewports.map((v) => v.name),
    ignoreRobots: opts.ignoreRobots === true,
    storageState: opts.storageState !== undefined,
    scorer: opts.gpu !== undefined ? "gpu" : "cpu",
    resources: opts.resources !== false,
    ...(opts.harness === true ? { harness: true as const } : {}),
    ...(opts.survey === true ? { survey: true as const } : {}),
    ...(opts.sharedLoads === true ? { loads: "shared" as const } : {}),
    ...(opts.idleTimeoutMs !== undefined && opts.idleTimeoutMs !== NETWORK_IDLE_TIMEOUT_MS ? { idleTimeoutMs: opts.idleTimeoutMs } : {}),
    thirdParty: thirdParty.block ? "blocked" : "allowed",
    ...(thirdParty.block && thirdParty.allowHosts.length > 0 ? { allowHosts: [...thirdParty.allowHosts].sort() } : {}),
  };
}

/** Whether two recorded option sets are the same (the viewports in order; a missing scorer is the CPU). */
export function sameRecordOptions(a: ScanRecordOptions | undefined, b: ScanRecordOptions): boolean {
  if (!a) return false;
  return canonicalJson({ ...a, scorer: a.scorer ?? "cpu" }) === canonicalJson(b);
}

/** JSON with the object keys sorted, so two records compare equal whatever order their keys were written in. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The scorer a page was measured with. `cpuFallbacks`: the pairs the CPU scored for that page (see countGpuFallbacks). */
export function scorerOf(gpu: GpuScorer | undefined, cpuFallbacks = 0): PageScorer {
  if (gpu === undefined) return { name: "cpu" };
  return { name: "gpu", device: gpu.device, deviceName: gpu.deviceName, ...gpu.cuda, ...(cpuFallbacks > 0 ? { cpuFallbacks } : {}) };
}

/** The line that names the GPU scorer when the GPU made any of the numbers; undefined for a CPU run. */
export function scorerNote(results: PageResult[]): string | undefined {
  const gpuPages = results.filter((r) => r.scorer?.name === "gpu");
  if (gpuPages.length === 0) return undefined;
  const first = gpuPages[0].scorer as PageScorer;
  const fallbacks = gpuPages.reduce((sum, r) => sum + (r.scorer?.cpuFallbacks ?? 0), 0);
  return gpuNote(first.device ?? 0, first.deviceName ?? "unknown", fallbacks);
}

function toReport(inst: Instance): ImageReport {
  const quality = inst.qualityInfo;
  return {
    url: inst.url,
    bytes: inst.bytes,
    format: inst.format,
    pixelWidth: inst.pixelWidth,
    renderedWidth: inst.renderedWidth,
    dpr: inst.viewport.dpr,
    needed: inst.needed,
    firstViewport: inst.img.inFirstViewport,
    kind: inst.kind,
    skipped: inst.skipped,
    sizes: inst.img.sizes,
    right: inst.right ? { url: inst.right.url, bytes: inst.right.bytes, width: inst.right.width } : undefined,
    exactSaved: inst.exact,
    estSaved: inst.est,
    estAggressiveSaved: inst.kind === "skipped" ? undefined : inst.estAggressive,
    ...(inst.estimate !== undefined ? { estimate: inst.estimate } : {}),
    ...(inst.resizeEst === true ? { resizeEst: true as const } : {}),
    sharpnessGrowth: inst.growth,
    ...(inst.growthApprox === true && inst.growth > 0 ? { sharpnessGrowthApprox: true as const } : {}),
    ...(inst.undersized === true ? { undersized: true as const } : {}),
    group: inst.group,
    quality: quality ? { ...quality } : undefined,
    qualityNA: inst.kind !== "skipped" && inst.qualityRatio === undefined,
    loader: inst.loader,
    duplicateOf: inst.duplicateOf,
  };
}

/**
 * Groups by saving: the group's exact + est. bytes per page view, summed over the page's viewports and divided by their
 * count (as pageNumbers does), with two sample URLs and a sizes hint.
 */
export function groupReports(instances: Instance[], viewportCount: number, framework = false): GroupReport[] {
  const byKey = new Map<string, Instance[]>();
  for (const inst of instances) {
    // A hidden file is not a group member: its saving is none, and its size is not a size the page shows.
    if (inst.kind === "skipped" || inst.kind === "hidden") continue;
    const list = byKey.get(inst.group);
    if (list) list.push(inst);
    else byKey.set(inst.group, [inst]);
  }
  const reports: GroupReport[] = [];
  for (const [key, members] of byKey) {
    const sizes = members[0].img.sizes;
    // Plain images with no srcset: a sizes proposal does nothing there, so the group is told the variant widths instead.
    const plainGroup = members.every((m) => isPlainNoSrcset(m.kind, m.img.srcset, m.loader, framework) && allSrcsetOf(m.img).trim() === "");
    const sources = members.map((m) => m.sourcePx).filter((w): w is number => w !== undefined);
    const srcsetWidths = plainGroup ? srcsetWidthsOf(members.map((m) => m.needed), sources.length > 0 ? Math.min(...sources) : undefined) : [];
    const points: SizePoint[] = members
      .filter((m) => m.renderedWidth >= 1)
      .map((m) => ({ viewportWidth: m.viewport.width, renderedWidth: m.renderedWidth, mobile: m.viewport.mobile }));
    // A proposal that leaves any measured viewport undersized is not a saving: it is dropped, with its exact bytes.
    const proposed = plainGroup ? undefined : deriveSizes(points);
    const undersized =
      proposed === undefined
        ? undefined
        : undersizedProposal(
            proposed,
            members.map((m) => ({ viewport: m.viewport.name, viewportWidth: m.viewport.width, dpr: m.viewport.dpr, renderedWidth: m.renderedWidth, srcset: m.img.srcset })),
            (srcset) => parseSrcset(srcset, "http://imgtune.invalid/"),
          );
    const suggestedSizes = undersized === undefined ? proposed : undefined;
    const perViewport = new Map<string, number>();
    for (const inst of members) {
      const name = inst.viewport.name;
      perViewport.set(name, (perViewport.get(name) ?? 0) + (suggestedSizes === undefined ? 0 : inst.exact) + inst.est);
    }
    const estApprox = members.some((m) => m.estimate === "approx" && m.est > 0) ? { estApprox: true as const } : {};
    const savedBytes = [...perViewport.values()].reduce((sum, bytes) => sum + bytes, 0) / viewportCount;
    if (savedBytes <= 0) continue;
    const targets = members.flatMap((m) => (m.qualityInfo?.target !== undefined ? [m.qualityInfo.target] : []));
    const samples = [...new Set(members.map((m) => m.url))].slice(0, 2);
    const loader = modeOf(members.map((m) => m.loader));
    const lead = members.find((m) => m.loader === loader) as Instance;
    const estQuality = median(targets);
    reports.push({
      key,
      sizes,
      suggestedSizes,
      estQuality,
      loader,
      qualityHint: qualityHintFor(loader, lead.qualityParam, estQuality, lead.cdnQuality),
      savedBytes,
      ...estApprox,
      members: new Set(members.map((m) => m.element)).size,
      samples,
      hint: suggestedSizes && suggestedSizes !== sizes ? `set sizes="${suggestedSizes}"` : undefined,
      ...(srcsetWidths.length > 0 ? { srcset: { widths: srcsetWidths } } : {}),
    });
  }
  return reports.sort((a, b) => b.savedBytes - a.savedBytes).slice(0, TOP_GROUPS);
}

/** The viewport the quality step scores at: iphone-15 when it is measured, else the first mobile one, else the first. */
function referenceViewportName(viewports: Viewport[]): string {
  return viewports.find((v) => v.name === "iphone-15")?.name ?? viewports.find((v) => v.mobile)?.name ?? viewports[0].name;
}

/**
 * A duplicate (an element whose file another element on the page already has) adds no bytes, so it is not measured again. But its
 * size check is the same file against its own need: it takes the served pixels of the file it shares, and is undersized by the same
 * rule (val4 astro-docs 3: an 84 px avatar shared by two elements was never flagged).
 */
export function markDuplicateSizes(instances: Instance[]): void {
  for (const dup of instances) {
    if (dup.skipped !== "duplicate" || dup.duplicateOf === undefined) continue;
    const rep = instances.find((i) => i.viewport.name === dup.viewport.name && i.element === dup.duplicateOf);
    if (rep === undefined || rep.pixelWidth <= 0 || dup.needed <= 0) continue;
    dup.pixelWidth = rep.pixelWidth;
    if (rep.kind === "srcset") {
      // The same rule as the representative (a srcset copy): undersized only when a larger candidate exists, else the below-need signal.
      const largest = Math.max(0, ...parseSrcset(allSrcsetOf(dup.img), "http://imgtune.invalid/").map((c) => c.width));
      if (largest > 0) {
        const capped = Math.min(dup.needed, largest);
        dup.undersized = isUndersized(rep.pixelWidth, capped, largest);
        const below = belowNeedOf(largest, dup.needed);
        if (below !== undefined) dup.belowNeed = below;
        continue;
      }
    }
    dup.undersized = rep.pixelWidth < UNDERSIZED_RATIO * dup.needed;
  }
}

/** Turns the observations of one page into the report. Fetches and local encodes happen here. */
export async function analysePage(
  ctx: AnalysisContext,
  input: ViewportObservation[],
  base: PageResult,
  resourcesJob: () => Promise<ResourceFinding[] | undefined> = () => resourcesOf(ctx, input),
): Promise<PageResult> {
  // A fetched video poster is measured as an image, sized to its video's box (see video-analysis.ts).
  const observations = withPosterImages(input);
  const refName = referenceViewportName(observations.map((o) => o.viewport));
  const instances: Instance[] = [];
  for (const obs of observations) {
    const duplicates = duplicatesOf(obs.images);
    // The instances of a viewport follow document order, not the order the browser's reads listed them in.
    for (const img of [...obs.images].sort((a, b) => a.index - b.index)) {
      const rep = duplicates.get(img.index);
      if (rep === undefined) {
        instances.push(await baseline(ctx, obs, img));
      } else {
        instances.push({
          viewport: obs.viewport,
          element: img.index,
          img,
          url: img.currentSrc,
          bytes: 0,
          pixelWidth: 0,
          renderedWidth: img.renderedWidth,
          needed: Math.ceil(img.renderedWidth * obs.viewport.dpr),
          kind: "skipped",
          skipped: "duplicate",
          exact: 0,
          est: 0,
          estAggressive: 0,
          growth: 0,
          group: "",
          duplicateOf: rep,
          ...loaderOf(img.currentSrc, ctx.pageUrl),
        });
      }
    }
  }
  markDuplicateSizes(instances);
  const refWidth = new Map<number, number>();
  for (const inst of instances) {
    if (inst.viewport.name === refName && inst.renderedWidth >= 1) refWidth.set(inst.element, inst.renderedWidth);
  }
  for (const inst of instances) {
    inst.group = groupKey(inst.img.sizes, inst.img.classes, refWidth.get(inst.element));
  }
  const sources = await resolveSources(ctx, observations);
  const indexed = ctx.indexOn === true ? await measure("index", () => indexedOf(ctx, observations)) : undefined;
  if (ctx.quality) await estimateQualities(ctx, instances, refName);
  for (const inst of instances) applyQuality(inst);
  applyCdnPolicies(instances, observations.length);
  // CSS background layers: measured apart. They stay out of the totals, the groups and the counts below (the page's
  // `backgrounds` line reports them), so the headline numbers are the images' alone.
  const bgInstances: BackgroundInstance[] = [];
  for (const obs of observations) {
    for (const bg of obs.backgrounds ?? []) {
      // Too long or too many layers: not read at all (see backgroundTooLarge).
      if (backgroundTooLarge(bg)) continue;
      const layers = parseBackgroundImage(bg.backgroundImage);
      const sizes = parseBackgroundSize(bg.backgroundSize);
      for (let k = 0; k < layers.length; k++) {
        const layer = layers[k];
        // A gradient or none layer is not an image. Its size still counts in the list, so the index of the layers match.
        if (layer.candidates.length === 0 && !layer.dataUri) continue;
        bgInstances.push(await measureBackground(ctx, obs, bg, k, layer, sizes[k % sizes.length]));
      }
    }
  }
  // A hidden layer whose file a shown element also loads adds no bytes of its own: it is not a hidden copy (skipped).
  const shownUrls = new Set([
    ...instances.filter((i) => i.kind !== "hidden" && i.url !== "").map((i) => i.url),
    ...bgInstances.filter((i) => i.hidden === undefined && i.url !== "").map((i) => i.url),
  ]);
  for (const inst of bgInstances) {
    if (inst.hidden !== undefined && shownUrls.has(inst.url)) {
      inst.hidden = undefined;
      inst.inPanel = undefined;
      inst.hover = undefined;
      inst.skipped = "hidden: file shared with a shown image";
    }
  }
  const bgSources = await resolveBackgroundSources(ctx, observations);

  // Background layers become one record per served file (see buildBackgroundRecords); the per-viewport totals read those records.
  const backgroundRecords = buildBackgroundRecords({
    pageUrl: ctx.pageUrl,
    harness: ctx.harness,
    viewports: observations.map((o) => o.viewport),
    instances: bgInstances,
    refName,
    sources: bgSources,
  });

  const elements = new Set(instances.map((i) => i.element));
  count("images", elements.size);
  const byLoader: Record<string, number> = {};
  for (const e of elements) {
    const first = instances.find((i) => i.element === e) as Instance;
    byLoader[first.loader] = (byLoader[first.loader] ?? 0) + 1;
  }
  const skippedElements = new Set<number>();
  const naElements = new Set<number>();
  for (const e of elements) {
    const mine = instances.filter((i) => i.element === e);
    if (mine.every((i) => i.kind === "skipped" && i.skipped !== "duplicate")) skippedElements.add(e);
    if (mine.some((i) => i.kind !== "skipped" && i.kind !== "hidden" && i.qualityRatio === undefined)) naElements.add(e);
  }

  const images = buildImageRecords({
    pageUrl: ctx.pageUrl,
    harness: ctx.harness,
    observations,
    instances,
    refName,
    resolved: sources,
    currentQuality,
    nextjs: observations.some((o) => o.nextjs),
  });
  // A proposed sizes is a saving only when its predicted outcome saves more bytes than it adds (sizes-outcome.ts).
  const widths = new Map(observations.map((o) => [o.viewport.name, o.viewport.width]));
  await measure("sizes outcome", () =>
    applySizesOutcome(images, widths, observations.length, async (url) => (await ctx.fetcher.get(url, { allowPrivate: ctx.allowPrivate }))?.length),
  );
  // The per-view figures are read from the records (the bytes the hints print): see recordViewTotals. The detail rows of each
  // viewport (images) keep the per-copy measurements.
  const perViewport: Record<string, ViewportReport> = {};
  const totals: ViewportTotals[] = [];
  for (const obs of observations) {
    const own = instances.filter((i) => i.viewport.name === obs.viewport.name);
    const imageBytes = [...obs.responses.values()].reduce((sum, r) => sum + r.bytes, 0);
    const approx = own.some((i) => i.estimate === "approx" && i.est > 0);
    const vt = recordViewTotals(images, obs.viewport.name, imageBytes, approx, own.reduce((sum, i) => sum + i.estAggressive, 0));
    totals.push(vt);
    perViewport[obs.viewport.name] = {
      imageBytes,
      exactSaved: vt.exact,
      estSaved: vt.est,
      estAggressiveSaved: ctx.aggressive ? vt.estAggressive : undefined,
      sharpnessGrowth: vt.growth,
      ...(obs.lcp !== undefined ? { lcp: obs.lcp.kind } : {}),
      images: own.map(toReport),
      ...(obs.backgrounds !== undefined
        ? { backgrounds: backgroundTotals(backgroundRecords, obs.viewport.name, observations.length) }
        : {}),
    };
  }
  const numbers = measure("aggregate", () => pageNumbers(totals));
  const { aggressiveExactEstPct, ...withoutAggressive } = numbers;
  // The page's loaded-but-not-shown numbers are counted over the same records the report lists (images and background layers).
  attributeHiddenBytes([...images, ...backgroundRecords], observations.length);
  const hiddenTotals = hiddenTotalsOf([...images, ...backgroundRecords], observations.length);
  const videoSources = await resolveVideoSources(ctx, input);
  const videos = videoRecordsOf(ctx.pageUrl, input, fullBytesOf(input), "scan", ctx.maxVideoWidths ?? SCAN_MAX_VIDEO_WIDTHS, videoSources);
  // The resource phase runs when the page was captured with resources (see readGroup); its findings are the page's.
  const resourcesFound = await resourcesJob();
  // An image never shown on load is reported once, as loaded-but-not-shown (its bytes are that fix's): an svg or text file
  // behind it gets no resource finding too, so the same bytes are not claimed twice. A favicon is not an image on the page.
  const neverShown = new Set(
    [...images, ...backgroundRecords].flatMap((r) => (r.hidden !== undefined && r.hidden.shownIn.length === 0 ? [r.current.src] : [])).filter((src): src is string => src !== undefined && src !== ""),
  );
  const found = resourcesFound?.filter((finding) => finding.kind === "favicon" || !neverShown.has(finding.url));
  // The loading findings (kind loading) of the page's own markup and observations. They are resource analysis, so
  // --no-resources (no resource capture) gives none. A failed check gives none rather than failing the page.
  let loadingFound: ResourceFinding[] = [];
  if (observations.some((o) => o.resources !== undefined)) {
    try {
      loadingFound = withoutDoubleClaims(
        loadingFindingsOf(
          { pageUrl: ctx.pageUrl, images: [...images, ...backgroundRecords], videos, views: observations.map(loadingViewOf), replay: replayActive() },
          ctx.deps.embedVendors,
        ),
        found ?? [],
        neverShown,
      );
    } catch {
      loadingFound = [];
    }
  }
  const resources = found !== undefined || loadingFound.length > 0 ? sortFindings([...(found ?? []), ...loadingFound]) : undefined;
  return {
    ...base,
    nextjs: observations.some((o) => o.nextjs),
    ...(indexed !== undefined ? { indexed } : {}),
    ...(videos.length > 0 ? { videos } : {}),
    ...(resources !== undefined ? { resources } : {}),
    perViewport,
    page: ctx.aggressive ? { ...withoutAggressive, aggressiveExactEstPct } : withoutAggressive,
    groups: measure("aggregate", () => groupReports(instances, observations.length, observations.some((o) => o.nextjs))),
    counts: {
      images: elements.size,
      qualityNA: naElements.size,
      skipped: skippedElements.size,
      blockedRequests: observations.reduce((sum, o) => sum + o.blockedRequests, 0),
      byLoader,
    },
    thirdPartyBlocked: observations.reduce((sum, o) => sum + (o.thirdPartyBlocked ?? 0), 0),
    images: [...images, ...backgroundRecords],
    notLoaded: images.filter((r) => r.lazy === true && !r.perViewport.some((p) => p.loaded)).length,
    ...(hiddenTotals !== undefined ? { hidden: hiddenTotals } : {}),
    ...(revealCappedOf(input) > 0 ? { revealCapped: revealCappedOf(input) } : {}),
    ...(bgInstances.length > 0 ? { backgrounds: backgroundPage(backgroundRecords, observations.length, layerCountOf(bgInstances)) } : {}),
    ...(ctx.harness === true ? { harness: true as const } : {}),
    imageUrlSetHash: imageUrlSetHashOf(observations),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Run: pages in order, one JSON file each
// ---------------------------------------------------------------------------------------------------------------------

/** What a scan runs with: the flags, after the --survey preset has filled in each setting that no flag named. */
export interface ScanPlan {
  /** Viewport names; undefined means all of them. */
  viewports?: string[];
  quality: boolean;
  pageConcurrency: number;
  idleTimeoutMs: number;
  survey: boolean;
}

/** The settings of a scan. An explicit flag always wins over the --survey preset, and --no-quality is the same as the preset's. */
export function scanPlan(args: Partial<ScanArgs>): ScanPlan {
  const survey = args.survey === true;
  return {
    viewports: args.viewports ?? (survey ? [...SURVEY_VIEWPORTS] : undefined),
    quality: args.quality === true && !survey,
    pageConcurrency: args.pageConcurrency ?? (survey ? SURVEY_PAGE_CONCURRENCY : 1),
    idleTimeoutMs: args.idleTimeoutMs ?? (survey ? SURVEY_IDLE_TIMEOUT_MS : NETWORK_IDLE_TIMEOUT_MS),
    survey,
  };
}

/** The survey label of a set of pages: from the first survey page, or undefined when none is a survey. */
export function surveyLabelOf(results: PageResult[]): string | undefined {
  const survey = results.find((result) => result.options?.survey === true);
  return survey === undefined ? undefined : surveyNote(survey.viewports.length);
}

export interface ScanOptions {
  /**
   * Record the dev-server index of each page (see diff/index-read.ts): the owner files, the chunk files and the body digests.
   * Set by `imgtune index` and by a full check or audit with --index. A run that sets it reads more source maps (see sourceMapCap).
   */
  index?: boolean;
  /** audit and check: the never-runs findings get their import file:line when the run has a project root (js/locate-imports.ts). */
  locateImports?: boolean;
  /** The route type of a page URL, for the JS and CSS "never runs" rule (every page of a route type). Undefined: groupRoutes over the run's URLs. */
  routeTypeOf?: (url: string) => string;
  /** A browser the caller started and closes (several scans share it). Without it, the scan starts and closes its own. */
  browser?: Browser;
  outDir: string;
  cwd: string;
  /** --root, absolute: the folder source files are read from (default: see source-root.ts). */
  root?: string;
  /**
   * Absolute folder whose Next.js build (.next) names the modules of the chunks with no source map (see js/next-modules.ts). Set by
   * `scan --root` and by `run` with --dev or --root. Independent of locateImports, which only sets the import locators.
   */
  nameModulesIn?: string;
  /** Viewports of this page loaded at once (default VIEWPORT_CONCURRENCY). Recheck lowers it when pages run together. */
  viewportConcurrency?: number;
  /** Read and write the result cache under the scan's folder (default true; --no-cache turns it off). */
  cache?: boolean;
  /** The result cache's folder (default <cwd>/.imgtune/cache). `imgtune index` puts it under its index folder. */
  cacheDir?: string;
  aggressive: boolean;
  quality: boolean;
  viewports: Viewport[];
  log: (message: string) => void;
  /** How long a page may take to fire `load` (default LOAD_EVENT_CAP_MS). */
  loadCapMs?: number;
  /** Scan pages that robots.txt disallows, with a warning (--ignore-robots). Default false. */
  ignoreRobots?: boolean;
  /** Host resolver for the connect-time check (tests inject one; production uses the system resolver). */
  resolver?: Resolver;
  /**
   * Test seam: the address a checked destination is really connected to (see EgressPolicy). Production leaves it unset.
   */
  connectAddress?: (address: string) => string;
  /** The media phase's budget, time limit and bars (see ScanArgs; defaults above). */
  mediaBudget?: number;
  mediaTime?: number;
  /** Aborts the media phase (the CLI sets it on SIGINT and SIGTERM): a running ffmpeg is killed. */
  signal?: AbortSignal;
  videoBar?: number;
  videoStillBar?: number;
  /** The most widths a video is served at (see video-analysis.ts). Undefined: SCAN_MAX_VIDEO_WIDTHS. */
  maxVideoWidths?: number;
  /** The vector check's budget: the flat images traced per run (--svg-budget). Undefined: DEFAULT_SVG_BUDGET. */
  svgBudget?: number;
  /** The opt-in checks (--checks, see checks.ts). Undefined or empty: none. */
  checks?: ReadonlySet<OptInCheck>;
  /** The embed loaders the embed check looks for (embeds.ts). Undefined: the known four. A test injects a loader served locally. */
  embedVendors?: readonly EmbedVendor[];
  /** The resource analyzers' heavy work per run, in seconds (--resource-time). Undefined: 60 s (see resources/cache.ts). */
  resourceTime?: number;
  /** Reuse the complete pages already in outDir with the same options (--resume). */
  resume?: boolean;
  /** Stop after this many pages, scanned or resumed (--max-pages). */
  maxPages?: number;
  /** Stop after the page that brings the images counted so far to this number (--max-images). */
  maxImages?: number;
  /** A Playwright storage state applied to every context (--storage-state). Never recorded. */
  storageState?: StorageState;
  /** Only the images for which this is true get the quality and format search (see AnalysisContext). */
  qualityFor?: (inst: Instance) => boolean;
  /** Score with the GPU scorer on this GPU index (--gpu, --gpu-device). Undefined: the CPU scores. */
  gpu?: GpuSetting;
  /** --gpu-encode (experimental): the media is encoded on the GPUs (see the media phase). Off by default: CPU encodes. */
  gpuEncode?: boolean;
  /** Pages in flight at once on the shared browser (--page-concurrency). Default 1: one page at a time. */
  pageConcurrency?: number;
  /** The cap on the wait for network idle after scroll, in ms (--idle-timeout). Default NETWORK_IDLE_TIMEOUT_MS; 0 skips the wait. */
  idleTimeoutMs?: number;
  /**
   * A --survey scan: recorded in the page options, so it is never resumed or compared as a full scan, and it makes no
   * estimate at all (no quality sweep, no local resize of a plain image or a background), so its numbers are exact only.
   */
  survey?: boolean;
  /** --shared-loads: a class of viewports is one page load, the others resize its open page (see loadGroups). Off by default. */
  sharedLoads?: boolean;
  /** Capture every response and read the page context, and run the resource analyzers (--no-resources: off). Undefined: on. */
  resources?: boolean;
  /** Filled with why the run stopped early, if it did. */
  report?: ScanReport;
  /** The pages are harness routes measured in isolation (--harness): records carry the measured-harness rung. */
  harness?: boolean;
  /** Third-party requests (see third-party.ts). Default: blocked, with no hosts kept. */
  thirdParty?: ThirdPartyPolicy;
  /**
   * The image count a survey found per page URL. A full scan that finds no images where the survey found some is broken
   * (see broken.ts). Undefined for a page the survey did not see.
   */
  expectImages?: (url: string) => number | undefined;
}

/** How a run ended early: the limit that was reached, and how far the scan got. */
export interface ScanReport {
  stopped?: {
    reason: "max-pages" | "max-images";
    limit: number;
    pages: number;
    total: number;
    images: number;
  };
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));


/**
 * Whether a page may be scanned under robots.txt. robots.txt is etiquette toward third parties, so a page on a loopback
 * or private host (its owner's own server) is not checked and the skip is recorded; `fetchRobots` is not called then.
 * A public host is checked as before. With `ignoreRobots`, a disallowed page is allowed anyway and `ignored` is set.
 */
export async function checkRobots(
  pageUrl: string,
  allowPrivate: boolean,
  fetchRobots: () => Promise<string | undefined>,
  ignoreRobots = false,
): Promise<{ allowed: boolean; skipped?: string; ignored?: boolean }> {
  if (allowPrivate) return { allowed: true, skipped: ROBOTS_SKIPPED_LOCAL };
  if (robotsAllows(await fetchRobots(), pageUrl)) return { allowed: true };
  return ignoreRobots ? { allowed: true, ignored: true } : { allowed: false };
}

async function scanPage(
  browser: Browser,
  run: {
    viewports: Viewport[];
    aggressive: boolean;
    quality: boolean;
    /** The most widths a video is served at (see AnalysisContext.maxVideoWidths). */
    maxVideoWidths?: number;
    fetcher: Fetcher;
    deps: QualityDeps;
    loadCapMs: number;
    resolver: Resolver;
    connectAddress?: (address: string) => string;
    ignoreRobots: boolean;
    harness: boolean;
    /** Source maps read in this scan, shared by its pages (see MAX_MAPS_PER_SCAN). */
    sourceMaps: Map<string, Promise<SourceMapData | undefined>>;
    /** The most maps this scan reads (see AnalysisContext.sourceMapCap). */
    sourceMapCap: number;
    /** Record the dev-server index of each page (see ScanOptions.index). */
    indexOn: boolean;
    /** The browser's bytes of the flat images, for the vector check (see FlatBuffers). */
    flatBuffers: FlatBuffers;
    /** The run's stage (see stage.ts and runScan): the measured pages are written here before their analysis. */
    stage?: { dir: string; options: ScanRecordOptions };
    /** Capture the resources of each page and run the resource phase (see resources/). */
    resources: ResourceCapture;
    storageState?: StorageState;
    thirdParty: ThirdPartyPolicy;
    qualityFor?: (inst: Instance) => boolean;
    /** The project directory the scan runs in: resolved sources are checked against its files. */
    projectDir?: string;
    projectRoot?: string;
    viewportConcurrency: number;
    /** The cap on the network-idle wait of each settle (see ScanOptions.idleTimeoutMs). */
    idleTimeoutMs: number;
    /** --shared-loads: a class of viewports is one page load (see loadGroups). */
    sharedLoads: boolean;
    /** False in a survey: no local resize estimate (see AnalysisContext.estimates). */
    estimates: boolean;
    log: (message: string) => void;
    /** The GPU scorer of this run, when --gpu was given and it started. */
    gpu?: GpuScorer;
    /** Aborts the scan (the engine): checked between the steps and by the contexts it opened (see scan-scope.ts). */
    signal?: AbortSignal;
    /** Progress events (see ScanProgress). Undefined: none. */
    progress?: (event: ScanProgress) => void;
  },
  pageUrl: string,
  robotsFor: (origin: string, allowPrivate: boolean) => Promise<string | undefined>,
): Promise<PageResult | MeasuredPage> {
  const url = new URL(pageUrl);
  const allowPrivate = isLocalTarget(pageUrl);
  const base: PageResult = {
    url: pageUrl,
    host: url.host,
    scannedAt: new Date().toISOString(),
    imgtuneVersion: IMGTUNE_VERSION,
    metric: "ssimulacra2",
    delta: SCAN_DELTA,
    aggressiveDelta: run.aggressive ? SCAN_AGGRESSIVE_DELTA : undefined,
    viewports: run.viewports.map((v) => v.name),
    status: "ok",
    nextjs: false,
    perViewport: {},
    groups: [],
    counts: { images: 0, qualityNA: 0, skipped: 0, blockedRequests: 0, byLoader: {} },
  };
  // The robots.txt text is kept, so an ignored page can name the rule that disallowed it.
  let robotsTxt: string | undefined;
  const robots = await checkRobots(
    pageUrl,
    allowPrivate,
    async () => (robotsTxt = await robotsFor(url.origin, false)),
    run.ignoreRobots,
  );
  if (!robots.allowed) return { ...base, status: "robots" };
  if (robots.skipped !== undefined) base.robots = robots.skipped;
  if (robots.ignored) {
    base.robotsIgnored = true;
    base.robotsRule = robotsRuleFor(robotsTxt, pageUrl);
    run.log(robotsIgnoredWarning(pageUrl));
  }
  let robotsIgnored = robots.ignored === true;
  let robotsRule = robots.ignored ? robotsRuleFor(robotsTxt, pageUrl) : undefined;

  // A page that ends on another URL is measured only when that URL is on the same registrable domain and robots.txt
  // allows it; otherwise the page is reported as redirected, with the URL it ended on.
  const landedOk = async (landing: string): Promise<boolean> => {
    if (!sameSite(landing, pageUrl)) return false;
    const landingOrigin = new URL(landing).origin;
    let landingTxt: string | undefined;
    const landingRobots = await checkRobots(
      landing,
      allowPrivate,
      async () => (landingTxt = await robotsFor(landingOrigin, false)),
      run.ignoreRobots,
    );
    if (landingRobots.ignored) {
      robotsIgnored = true;
      robotsRule ??= robotsRuleFor(landingTxt, landing);
      run.log(robotsIgnoredWarning(landing));
    }
    return landingRobots.allowed;
  };

  // One load per group of viewports (see loadGroups): a class of viewports shares one page load, a few groups at a time.
  // The outcomes are read in viewport order, so the first challenge, redirect or error decides the status as it does when
  // the viewports load one after another. A challenge is still not retried.
  const policy: EgressPolicy = { resolver: run.resolver, allowPrivate, connectAddress: run.connectAddress };
  const guard: RequestGuard = { isBlocked: (u) => run.fetcher.hostIsBlocked(u, allowPrivate), policy, thirdParty: run.thirdParty };
  const groups = loadGroups(run.viewports, run.sharedLoads);
  const groupOutcomes = await settleLimit(groups, run.viewportConcurrency, (group) => {
    count("page loads");
    count("viewport loads", group.length);
    for (const viewport of group) run.progress?.({ step: "load", message: `${viewport.name}: load started`, url: pageUrl, viewport: viewport.name });
    return observeLoads(browser, pageUrl, group, guard, run.loadCapMs, run.storageState, false, undefined, run.idleTimeoutMs, false, run.resources, run.indexOn);
  });
  const outcomes = run.viewports.map((viewport) => {
    const index = groups.findIndex((group) => group.includes(viewport));
    const groupOutcome = groupOutcomes[index];
    return groupOutcome.ok ? groupOutcome.value[groups[index].indexOf(viewport)] : groupOutcome;
  });
  outcomes.forEach((outcome, index) => {
    const name = run.viewports[index].name;
    const shown = outcome.ok ? `loaded, ${outcome.value.images?.length ?? 0} image element(s)` : "failed";
    run.progress?.({ step: "load", message: `${name}: ${shown}`, url: pageUrl, viewport: name });
  });
  const observations: ViewportObservation[] = [];
  let finalUrl: string | undefined;
  let loadTimedOut = false;
  const sheetsFailed: Record<string, number> = {};
  const failedHosts = new Set<string>();
  let loadedSheets = 0;
  const documentStatus: Record<string, number> = {};
  try {
    for (const [index, outcome] of outcomes.entries()) {
      const viewport = run.viewports[index];
      if (!outcome.ok) throw outcome.error;
      const obs = outcome.value;
      if (obs.blocked) {
        return { ...base, status: "blocked", error: `challenge at ${viewport.name}${obs.status ? ` (HTTP ${obs.status})` : ""}` };
      }
      if (obs.loadTimedOut) loadTimedOut = true;
      if ((obs.stylesheetsFailed ?? 0) > 0) sheetsFailed[viewport.name] = obs.stylesheetsFailed as number;
      for (const host of obs.stylesheetHosts ?? []) failedHosts.add(host);
      loadedSheets = Math.max(loadedSheets, obs.stylesheetsLoaded ?? 0);
      if (obs.status !== undefined && obs.status >= 400) documentStatus[viewport.name] = obs.status;
      if (obs.finalUrl !== undefined && new URL(obs.finalUrl).href !== url.href) {
        if (!(await landedOk(obs.finalUrl))) {
          return { ...base, status: "redirected", finalUrl: obs.finalUrl, error: `redirected to ${obs.finalUrl}` };
        }
        if (finalUrl === undefined) finalUrl = obs.finalUrl;
      }
      observations.push(obs);
    }
  } catch (err) {
    return { ...base, status: "failed", error: messageOf(err) };
  }
  const described: PageResult = { ...base };
  if (finalUrl !== undefined) described.finalUrl = finalUrl;
  if (loadTimedOut) described.loadTimedOut = true;
  if (failedHosts.size > 0) described.stylesheetHosts = [...failedHosts];
  if (Object.keys(documentStatus).length > 0) described.documentStatus = documentStatus;
  if (Object.keys(sheetsFailed).length > 0) {
    described.stylesheetsFailed = sheetsFailed;
    described.stylesheetsLoaded = loadedSheets;
    run.log(
      `warning: ${safeText(pageUrl)}: a linked stylesheet did not load at ${Object.keys(sheetsFailed).map((name) => safeText(name)).join(", ")}; the page is not styled as the app is, so its widths and sizes verdicts are not valid (check the asset prefix the server was started with)`,
    );
  }
  if (robotsIgnored) described.robotsIgnored = true;
  if (robotsRule !== undefined) described.robotsRule = robotsRule;
  if (finalUrl !== undefined) described.redirectNote = `the page ends on ${finalUrl}; measured there`;
  if (run.stage === undefined) {
    const ctx = analysisContextOf(run, pageUrl);
    const resources = pageResourceJob(ctx, async () => observations);
    return {
      resources,
      analyse: (store, withResources = true) => analysePage({ ...ctx, store }, observations, described, withResources ? resources : NO_RESOURCES),
    };
  }
  return stagedMeasure(run, run.stage, pageUrl, described, observations);
}

/**
 * The resource findings of a page's observations (see resources/), or undefined when the page was captured without resources.
 * Never throws: a failed analysis gives undefined, so it does not fail the page.
 */
async function resourcesOf(ctx: Omit<AnalysisContext, "store">, observations: ViewportObservation[]): Promise<ResourceFinding[] | undefined> {
  if (!observations.some((o) => o.resources !== undefined)) return undefined;
  try {
    const found = await measure("resources", () =>
      analyzeResources(
        observations.map((o) => ({ viewport: o.viewport, resources: o.resources, pageContext: o.pageContext, loadedAt: o.loadedAt })),
        ctx.pageUrl,
        { cache: ctx.deps.cache, fetcher: ctx.fetcher, allowPrivate: ctx.allowPrivate, thirdParty: ctx.thirdParty, run: ctx.deps.resourceRun, checks: ctx.deps.checks },
      ),
    );
    await measure("js css input", () => jsInputOf(ctx, observations));
    return found;
  } catch {
    return undefined;
  }
}

/**
 * The dev-server index of a page (see diff/index-read.ts): the project files that render its elements (the owners of every
 * view, merged so each is resolved once), the project files of its loaded chunks, and the body digests of its images and fonts.
 * Never throws: a failed read gives an empty entry, with the sources flags false.
 */
async function indexedOf(ctx: AnalysisContext, observations: ViewportObservation[]): Promise<PageIndex> {
  const loadMap = (chunk: string) => loadSourceMap(ctx, chunk);
  const root = ctx.projectRoot ?? ctx.projectDir;
  const owners = new Map<string, OwnerTrace>();
  const files = new Set<string>();
  const chunkUrls = new Set<string>();
  const digests = new Set<string>();
  for (const obs of observations) {
    const index = obs.index;
    if (index === undefined) continue;
    for (const owner of index.read.owners) owners.set(JSON.stringify([owner.name ?? null, owner.source ?? null, owner.frames]), owner);
    for (const file of index.read.files) files.add(file);
    for (const chunk of index.read.chunks) chunkUrls.add(chunk);
    for (const digest of index.digests) digests.add(digest);
  }
  try {
    // Files are named from the app folder (projectDir, where the scan runs): the index writer joins the app folder's place in the repository.
    const origin = new URL(ctx.pageUrl).origin;
    const dir = ctx.projectDir;
    // A module URL with no map is a project file only when it exists in the project folder (see moduleFileOf).
    const exists = dir === undefined ? undefined : (rel: string) => existsSync(join(dir, rel));
    const ownerFiles = await ownerFilesOf({ owners: [...owners.values()], files: [...files], chunks: [], elements: 0 }, loadMap, dir, origin, exists);
    const chunks = await chunkFilesOf([...chunkUrls], loadMap, { origin, projectDir: dir, exists, dependencies: dir === undefined ? new Set() : await dependencyNamesOf(dir) });
    return {
      owners: ownerFiles,
      chunks: chunks.files,
      digests: [...digests],
      sources: { owners: ownerFiles.length > 0, chunkMaps: chunks.mapped > 0 },
    };
  } catch {
    return { owners: [], chunks: [], digests: [...digests], sources: { owners: false, chunkMaps: false } };
  }
}

/**
 * The page's JS and CSS input for the run-level pass (see js/page-input.ts): its coverage, transfer bytes, module attribution
 * and minify verdicts, inside the --resource-time budget. Stored on the run's deps; never throws.
 */
async function jsInputOf(ctx: Omit<AnalysisContext, "store">, observations: ViewportObservation[]): Promise<void> {
  const jsCss = ctx.deps.jsCss;
  if (jsCss === undefined || !observations.some((o) => o.coverage !== undefined)) return;
  try {
    const input = await withResourceScope(
      ctx.deps.cache,
      () =>
        pageJsCssInput(
          ctx.pageUrl,
          observations.map((o) => ({ coverage: o.coverage, resources: o.resources, markup: markupOf(o.pageContext), ...loadTimingOf(o.pageContext) })),
          (chunk) => loadSourceMap(ctx, chunk),
          (key, compute) => heavyValue(key, compute),
        ),
      ctx.deps.resourceRun,
    );
    if (input !== undefined) jsCss.set(ctx.pageUrl, input);
  } catch {
    // The page keeps its resource findings without the JS and CSS ones.
  }
}

/** A page's resource analysis, started at most once: the phase-1 pool starts it, and the estimate pass reads the same job. */
export function pageResourceJob(ctx: Omit<AnalysisContext, "store">, observations: () => Promise<ViewportObservation[]>): () => Promise<ResourceFinding[] | undefined> {
  let job: Promise<ResourceFinding[] | undefined> | undefined;
  return () => (job ??= observations().then((obs) => resourcesOf(ctx, obs)).catch(() => undefined));
}

/** No resource analysis: the provisional pass of a page (its resources are replaced by the estimate pass's). */
const NO_RESOURCES = (): Promise<undefined> => Promise.resolve(undefined);

/** What analysePage reads of a page besides its observations: the run's fetcher, encoders and options, for one page. */
type PageRun = Parameters<typeof scanPage>[1];

function analysisContextOf(run: PageRun, pageUrl: string): Omit<AnalysisContext, "store"> {
  return {
    pageUrl,
    sourceMapCap: run.sourceMapCap,
    indexOn: run.indexOn,
    maxVideoWidths: run.maxVideoWidths,
    fetcher: run.fetcher,
    allowPrivate: isLocalTarget(pageUrl),
    deps: run.deps,
    quality: run.quality,
    estimates: run.estimates,
    qualityFor: run.qualityFor,
    aggressive: run.aggressive,
    harness: run.harness,
    sourceMaps: run.sourceMaps,
    projectDir: run.projectDir,
    projectRoot: run.projectRoot,
    thirdParty: run.thirdParty,
    flatBuffers: run.flatBuffers,
  };
}

/** A page measured whose estimates are not in yet: `analyse` gives its result with the estimates of a store (see withEstimates). */
export interface MeasuredPage {
  /** withResources false: the provisional pass, whose resource findings are not needed (the estimate pass gives them). */
  analyse: (store: EstimateStore, withResources?: boolean) => Promise<PageResult>;
  /** Phase 1: the page's resource analysis, started once (see pageResourceJob). Absent when the page has no resources to analyse. */
  resources?: () => Promise<ResourceFinding[] | undefined>;
  /** Phase 1: writes the measured state to the stage, marked incomplete (see stage.ts). Absent when the run does not stage. */
  stage?: () => Promise<void>;
  /** Phase 1: records the page's image count in its stage, once it is counted. */
  countImages?: (images: number) => Promise<void>;
  /** Phase 2: removes the page's stage, once its complete JSON is written. */
  finish?: () => Promise<void>;
}

/** A staged page as its JSON file holds it: the measured observations, with each body as the name of its blob. */
interface StagedPage {
  version: 1;
  url: string;
  options: ScanRecordOptions;
  described: PageResult;
  observations: StagedObservation[];
  /** The page's image count, once counted. Absent while the page is only measured: such a page is measured again. */
  images?: number;
}

interface StagedObservation extends Omit<ViewportObservation, "responses" | "media" | "resources" | "coverage"> {
  responses: { url: string; record: Omit<ResponseRecord, "buffer">; blob?: string }[];
  /** The resource records without their bodies; a body is a blob (see stagedMeasure). */
  resources?: { record: Omit<ResourceRecord, "body">; blob?: string }[];
  /** The media responses by URL, as entries: a Map does not survive JSON. */
  media?: [string, MediaRecord][];
  /** The coverage read's file texts as blobs (see putCoverage): its text is megabytes per page, never inline in the JSON. */
  coverageBlobs?: StagedCoverage;
}

/**
 * A measured page held in its stage (see stage.ts): `stage` writes its observations there (the bodies as blobs) and then
 * drops them from memory, and `analyse` reads them back, so a run holds one page's bytes at a time in phase 2.
 */
function stagedMeasure(
  run: PageRun,
  stage: { dir: string; options: ScanRecordOptions },
  pageUrl: string,
  described: PageResult,
  live?: ViewportObservation[],
): MeasuredPage {
  const file = join(stage.dir, pageFileName(new URL(pageUrl)));
  let pending = live;
  const ctx = analysisContextOf(run, pageUrl);
  // The observations the resource job reads: the live ones while the page is in memory (phase 1 starts the job before the stage
  // drops them), else the staged file's.
  const resources = pageResourceJob(ctx, async () => pending ?? (await unstagedObservations(stage.dir, file)));
  return {
    resources,
    stage: async () => {
      if (pending === undefined) return;
      const staged: StagedObservation[] = [];
      for (const obs of pending) {
        const { responses, media, resources, coverage, ...rest } = obs;
        const records: StagedObservation["responses"] = [];
        for (const [url, record] of responses) {
          const { buffer, ...meta } = record;
          records.push({ url, record: meta, blob: buffer === undefined ? undefined : await putBlob(stage.dir, buffer) });
        }
        const stagedResources: NonNullable<StagedObservation["resources"]> = [];
        for (const resource of resources ?? []) {
          const { body, ...meta } = resource;
          stagedResources.push({ record: meta, blob: body === undefined ? undefined : await putBlob(stage.dir, body) });
        }
        staged.push({
          ...rest,
          responses: records,
          ...(media !== undefined ? { media: [...media] } : {}),
          ...(resources !== undefined ? { resources: stagedResources } : {}),
          ...(coverage !== undefined ? { coverageBlobs: await putCoverage(stage.dir, coverage) } : {}),
        });
      }
      const state: StagedPage = { version: 1, url: pageUrl, options: stage.options, described, observations: staged };
      await writeStagedJson(stage.dir, file, state);
      pending = undefined;
    },
    countImages: async (images) => {
      const state = await readStagedJson<StagedPage>(file);
      if (state !== undefined) await writeStagedJson(stage.dir, file, { ...state, images });
    },
    analyse: async (store, withResources = true) => {
      const observations = pending ?? (await unstagedObservations(stage.dir, file));
      return analysePage({ ...ctx, store }, observations, described, withResources ? resources : NO_RESOURCES);
    },
    finish: async () => {
      await rm(file, { force: true });
    },
  };
}

/** The observations of a staged page's file, with their bodies read back from the blobs. */
async function unstagedObservations(stageDir: string, file: string): Promise<ViewportObservation[]> {
  const state = await readStagedJson<StagedPage>(file);
  if (state === undefined) throw new Error(`staged page is missing or unreadable: ${safeText(file)}`);
  const observations: ViewportObservation[] = [];
  for (const staged of state.observations) {
    const { responses: records, media, resources, coverageBlobs, ...rest } = staged;
    const responses = new Map<string, ResponseRecord>();
    for (const { url, record, blob } of records) {
      responses.set(url, blob === undefined ? { ...record } : { ...record, buffer: await getBlob(stageDir, blob) });
    }
    const resourceRecords: ResourceRecord[] = [];
    for (const { record, blob } of resources ?? []) {
      resourceRecords.push(blob === undefined ? { ...record } : { ...record, body: await getBlob(stageDir, blob) });
    }
    observations.push({
      ...rest,
      responses,
      ...(media !== undefined ? { media: new Map(media) } : {}),
      ...(resources !== undefined ? { resources: resourceRecords } : {}),
      ...(coverageBlobs !== undefined ? { coverage: await getCoverage(stageDir, coverageBlobs) } : {}),
    });
  }
  return observations;
}

/**
 * The measured page of an earlier run's stage, when the stage holds this URL's complete measurement with the same options
 * (and every body it names): the scan measures the page no more, and runs only its analysis. Undefined otherwise.
 */
async function resumeStaged(run: PageRun, url: string): Promise<{ page: MeasuredPage; images: number } | undefined> {
  const stage = run.stage;
  if (stage === undefined) return undefined;
  const state = await readStagedJson<StagedPage>(join(stage.dir, pageFileName(new URL(url))));
  if (state === undefined || state.url !== url || state.images === undefined || !sameRecordOptions(state.options, stage.options)) return undefined;
  for (const obs of state.observations) {
    const blobs = [
      ...[...obs.responses, ...(obs.resources ?? [])].map((entry) => entry.blob),
      ...(obs.coverageBlobs?.js ?? []),
      ...(obs.coverageBlobs?.css ?? []),
    ];
    for (const blob of blobs) {
      if (blob === undefined) continue;
      if (!(await stat(join(stage.dir, "blobs", blob)).then(() => true, () => false))) return undefined;
    }
  }
  return { page: stagedMeasure(run, stage, url, state.described), images: state.images };
}

const isMeasured = (outcome: PageResult | MeasuredPage): outcome is MeasuredPage => "analyse" in outcome;

/** A progress event of a scan. `load` is per viewport; `images` and `score` are per page; `log` carries a run message. */
export interface ScanProgress {
  step: "load" | "images" | "score" | "log" | "done";
  message: string;
  /** The share done, 0 to 100, when the step counts its work. */
  pct?: number;
  url?: string;
  viewport?: string;
}

/**
 * The options of one scan with no file writes: what scanOnce and the engine share. `projectDir` is the folder source
 * files are read from (undefined: none is read, so every image stays unread). `resultCache` is the scan's cache (undefined:
 * none). `userAgent` is probed per scan when undefined. `progress` gets the events of ScanProgress.
 */
export type CoreScanOptions = Omit<ScanOptions, "outDir" | "cwd" | "cache" | "resume" | "maxPages" | "maxImages" | "report" | "expectImages"> & {
  projectDir?: string;
  resultCache?: ResultCache;
  userAgent?: string;
  progress?: (event: ScanProgress) => void;
};

type RobotsFor = (origin: string, allowPrivate: boolean) => Promise<string | undefined>;

/**
 * The state of one scan, built per call: the fetcher, the scorer, the flat-image buffers, the source maps, the robots
 * cache and the options each page reads. Nothing here is shared with another scan; the browser is the caller's.
 */
export function runStateOf(opts: CoreScanOptions, userAgent: string, gpu: GpuScorer | undefined): { run: PageRun; robotsFor: RobotsFor } {
  const resolver = opts.resolver ?? systemResolver;
  const liveFetcher = makeFetcher({ userAgent, resolver, connectAddress: opts.connectAddress });
  // Under replay every body (a srcset candidate, a media file, a vector input) comes from the recorded HARs, never the network.
  const recorded = recordedBodies();
  const fetcher = recorded !== undefined ? replayFetcher(recorded, liveFetcher) : liveFetcher;
  const deps: QualityDeps = {
    score: makeScorer("ssimulacra2", { projectDir: opts.projectDir, gpu }),
    cache: opts.resultCache,
    resourceRun: newResourceRun((opts.resourceTime ?? DEFAULT_RESOURCE_TIME_S) * 1000),
    jsCss: new Map(),
    checks: opts.checks,
    embedVendors: opts.embedVendors,
    scorerId: gpu !== undefined ? `gpu:${gpu.deviceName}` : "cpu",
    cpuScored: gpu !== undefined ? () => gpu.cpuScores : undefined,
  };
  const run: PageRun = {
    viewports: opts.viewports,
    aggressive: opts.aggressive,
    quality: opts.quality,
    fetcher,
    deps,
    loadCapMs: opts.loadCapMs ?? LOAD_EVENT_CAP_MS,
    resolver,
    connectAddress: opts.connectAddress,
    ignoreRobots: opts.ignoreRobots === true,
    harness: opts.harness === true,
    sourceMaps: new Map(),
    sourceMapCap: opts.index === true ? INDEX_MAPS_PER_SCAN : MAX_MAPS_PER_SCAN,
    indexOn: opts.index === true,
    // The browser's own bytes of the flat images the vector check may trace (see FlatBuffers); none without the check.
    flatBuffers: new FlatBuffers(opts.quality && opts.survey !== true && opts.checks?.has("vector") === true ? (opts.svgBudget ?? DEFAULT_SVG_BUDGET) : 0),
    storageState: opts.storageState,
    thirdParty: opts.thirdParty ?? DEFAULT_THIRD_PARTY,
    qualityFor: opts.qualityFor,
    maxVideoWidths: opts.maxVideoWidths,
    projectDir: opts.projectDir,
    projectRoot: opts.root,
    viewportConcurrency: opts.viewportConcurrency ?? VIEWPORT_CONCURRENCY,
    idleTimeoutMs: opts.idleTimeoutMs ?? NETWORK_IDLE_TIMEOUT_MS,
    sharedLoads: opts.sharedLoads === true,
    // The analyzers of the run's checks: a check that is off keeps no body for its files (see capture.ts).
    resources: opts.resources !== false ? analyzersFor(opts.checks) : (false as const),
    estimates: opts.survey !== true,
    log: opts.log,
    gpu,
    signal: opts.signal,
    progress: opts.progress,
  };
  const robotsCache = new Map<string, Promise<string | undefined>>();
  const robotsFor: RobotsFor = (origin, allowPrivate) => {
    let pending = robotsCache.get(origin);
    if (!pending) {
      pending = fetcher
        .get(`${origin}/robots.txt`, { maxBytes: MAX_ROBOTS_BYTES, allowPrivate })
        .then((body) => body?.toString("utf8"));
      robotsCache.set(origin, pending);
    }
    return pending;
  };
  return { run, robotsFor };
}

/** The AbortError a cancelled scan rejects with. Callers test the name. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("The scan was aborted.", "AbortError");
}

/** The viewports named (the CLI's --viewports names), in the default order; undefined means all of them. Throws on an unknown name. */
export function viewportsOf(names: readonly string[] | undefined): Viewport[] {
  if (names === undefined) return DEFAULT_VIEWPORTS.map((v) => ({ ...v }));
  const unknown = names.filter((name) => !DEFAULT_VIEWPORTS.some((v) => v.name === name));
  if (unknown.length > 0) throw new Error(`unknown viewport: ${unknown.map((name) => safeText(name)).join(", ")}`);
  if (names.length === 0) throw new Error("no viewport given");
  return DEFAULT_VIEWPORTS.filter((v) => names.includes(v.name)).map((v) => ({ ...v }));
}

/** The user agent of a browser's fresh context: the one the fetches send (see runStateOf). */
export async function probeUserAgent(browser: Browser): Promise<string> {
  const probe = await browser.newContext();
  try {
    return await (await probe.newPage()).evaluate(() => navigator.userAgent);
  } finally {
    await probe.close();
  }
}

/** The core options of a CLI-style run: the options as given, the project folder, and the cache under the scan's folder. */
async function coreOf(opts: ScanOptions): Promise<CoreScanOptions> {
  let resultCache: ResultCache | undefined;
  if (opts.cache !== false) {
    resultCache = new ResultCache(opts.cacheDir ?? join(opts.cwd, CACHE_DIR));
    await resultCache.trim();
  }
  return { ...opts, projectDir: opts.cwd, resultCache };
}

/**
 * One page measured and analysed in memory on `browser`, with the run's estimates: the core that scanOnce and the engine
 * share. Writes nothing. Throws an AbortError when the run's signal is aborted (checked between the steps).
 */
export async function measureInMemory(browser: Browser, run: PageRun, robotsFor: RobotsFor, pageUrl: string): Promise<PageResult> {
  throwIfAborted(run.signal);
  const outcome = await scanPage(browser, run, pageUrl, robotsFor);
  throwIfAborted(run.signal);
  if (!isMeasured(outcome)) return { ...outcome, scorer: scorerOf(run.gpu) };
  const { value, fallbacks } = await withEstimates((store) => outcome.analyse(store), QUALITY_PARALLEL, {
    collected: (provisional) => run.progress?.({ step: "images", url: pageUrl, message: `${provisional.counts?.images ?? 0} images found` }),
    job: (done, total) =>
      run.progress?.({ step: "score", url: pageUrl, message: `estimate ${done} of ${total}`, pct: Math.round((done / total) * 100) }),
    stop: () => run.signal?.aborted === true,
  });
  throwIfAborted(run.signal);
  return { ...value, scorer: scorerOf(run.gpu, fallbacks) };
}

/**
 * The run's shared state of a CLI-style run: the GPU scorer (started once and closed however the run ends), the browser
 * (launched and closed here unless the caller gave one), and the result cache. The CLI's timing report prints here.
 */
async function withScanRun<T>(
  opts: ScanOptions,
  body: (browser: Browser, run: PageRun, robotsFor: RobotsFor) => Promise<T>,
): Promise<T> {
  resetTiming();
  try {
    const core = await coreOf(opts);
    // The GPU program is started once per run and closed however the run ends: a left-open child keeps the CLI alive.
    const gpu = opts.gpu !== undefined ? await startGpuScorer(opts.gpu.device, opts.log) : undefined;
    try {
      return await withBrowser(core, gpu, body);
    } finally {
      gpu?.close();
    }
  } finally {
    for (const line of renderTiming()) process.stderr.write(`${line}\n`);
  }
}

async function withBrowser<T>(
  opts: CoreScanOptions,
  gpu: GpuScorer | undefined,
  body: (browser: Browser, run: PageRun, robotsFor: RobotsFor) => Promise<T>,
): Promise<T> {
  const shared = opts.browser;
  const browser = shared ?? (await measure("browser launch", () => launchChromium()));
  try {
    // The fetches send the desktop viewport's user agent: the default one of a fresh context.
    const userAgent = opts.userAgent ?? (await probeUserAgent(browser));
    const { run, robotsFor } = runStateOf(opts, userAgent, gpu);
    return await body(browser, run, robotsFor);
  } finally {
    if (shared === undefined) await browser.close();
  }
}

/**
 * A complete page left by an earlier run with the same options, or undefined. A page with other options is scanned again,
 * with a warning: its numbers would not be comparable.
 */
async function resumable(
  outDir: string,
  pageUrl: string,
  options: ScanRecordOptions,
  log: (message: string) => void,
): Promise<PageResult | undefined> {
  let parsed: PageResult;
  try {
    parsed = JSON.parse(await readFile(join(outDir, pageFileName(new URL(pageUrl))), "utf8")) as PageResult;
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || parsed.complete !== true || parsed.url !== pageUrl) return undefined;
  if (!sameRecordOptions(parsed.options, options)) {
    log(`warning: ${safeText(pageUrl)} was scanned with other options or another imgtune version; scanning it again`);
    return undefined;
  }
  return parsed;
}

/** The progress line after a page: the pages done, the image bytes measured so far, and the site's estimated share. */
export function progressLine(done: PageResult[], total: number): string {
  const last = done[done.length - 1];
  const ok = done.filter((r) => r.status === "ok" && r.page !== undefined).map((r) => r.page as PageNumbers);
  const measured = ok.reduce((sum, p) => sum + p.meanImageBytes, 0);
  const estimated = ok.length > 0 ? siteNumbers(ok).exactEstPct : 0;
  const status = last.status === "ok" ? "" : ` (${last.status})`;
  return `page ${done.length}/${total} done${status} · ${(measured / (1024 * 1024)).toFixed(1)} MB measured · est. ${estimated.toFixed(0)}%`;
}

/**
 * The media phase of a run (see media-phase.ts), run once after every page is measured. Each asset is first checked against
 * the third-party policy from the page it was found on: a blocked one is never fetched, read or proxied. The rest go to
 * runMediaPhase (see mediaPhaseFor).
 */
async function runMediaFor(assets: MediaAsset[], run: PageRun, opts: ScanOptions, urls: string[]): Promise<MediaResults> {
  const { allowed, blocked } = partitionByPolicy(assets, run.thirdParty);
  const results = await mediaPhaseFor(allowed, run, opts, urls);
  return blocked.size > 0 ? { ...results, blocked } : results;
}

/**
 * The media phase for the assets the policy allows. The videos are read through an egress proxy started for the phase,
 * which allows private destinations only when every scanned URL is local. The length of every video URL is probed first,
 * whatever the settings (a click-to-play video's per-play bytes need it, and no ffmpeg); the budget ranks the videos by
 * that length. A survey or a scan with quality off encodes nothing, and each asset says so. Never throws.
 */
let recordedCache: { dir: string; bodies: Map<string, RecordedBody> } | undefined;
/** The recorded bodies of the replay folder (IMGTUNE_REPLAY_HAR), read once per folder; undefined when replay is off. */
function recordedBodies(): Map<string, RecordedBody> | undefined {
  const dir = process.env.IMGTUNE_REPLAY_HAR;
  if (dir === undefined || dir === "") return undefined;
  if (recordedCache?.dir !== dir) recordedCache = { dir, bodies: recordedBodiesOf(dir) };
  return recordedCache.bodies;
}

async function mediaPhaseFor(assets: MediaAsset[], run: PageRun, opts: ScanOptions, urls: string[]): Promise<MediaResults> {
  if (assets.length === 0) return { byKey: new Map() };
  const allowPrivate = urls.length > 0 && urls.every((url) => isLocalTarget(url));
  let proxy: EgressProxy | undefined;
  // Declared outside the try: a media error after the probe keeps the lengths, so a click-to-play video's per-play bytes stay.
  let lengths = new Map<string, number>();
  // Under replay the length of a video is its recorded one, and no request goes out (no egress proxy, no Range probe).
  const recorded = recordedBodies();
  const replayRange = recorded === undefined ? undefined : async (url: string): Promise<RangeInfo> => {
    const length = recorded.get(url)?.length;
    return length !== undefined ? { range: false, length } : { range: false };
  };
  try {
    const videoUrls = assets.filter((asset) => asset.kind === "video").map((asset) => asset.url);
    if (recorded !== undefined) {
      for (const url of videoUrls) {
        const length = recorded.get(url)?.length;
        if (length !== undefined) lengths.set(url, length);
      }
    } else if (videoUrls.length > 0) {
      proxy = await startEgressProxy({ resolver: run.resolver, allowPrivate, connectAddress: run.connectAddress });
      lengths = await probeLengths(
        assets.filter((asset) => asset.kind === "video").map((asset) => ({ url: asset.url, page: asset.page })),
        proxy.url,
        { thirdParty: run.thirdParty },
      );
    }
    const sized = assets.map((asset) => refineAssetLength(asset, lengths.get(asset.url)));
    if (opts.quality !== true || opts.survey === true) {
      return { ...skippedMedia(sized, opts.survey === true ? "survey" : "quality off"), lengths };
    }
    // A video no viewport shows is not encoded: its record keeps the probe's bytes, and the reason is printed (see splitNeverShown).
    const { encode, neverShown } = splitNeverShown(sized);
    const encoded = await runMediaPhase(
      sized,
      {
        budget: opts.mediaBudget ?? DEFAULT_MEDIA_BUDGET,
        timeS: opts.mediaTime ?? DEFAULT_MEDIA_TIME,
        vmafBar: opts.videoBar ?? DEFAULT_VIDEO_BAR,
        stillBar: opts.videoStillBar ?? DEFAULT_VIDEO_STILL_BAR,
        survey: false,
        workDir: join(resolve(opts.outDir), ".media-work"),
        cache: run.deps.cache,
        log: opts.log,
        proxy: proxy?.url,
        score: run.deps.score,
        scorerId: run.deps.scorerId,
        // The media is encoded on the CPU unless --gpu-encode asks for the GPUs: the --gpu-device list, else GPU 0.
        gpus: opts.gpuEncode === true ? (opts.gpu?.devices ?? [0]) : undefined,
        signal: opts.signal,
        thirdParty: run.thirdParty,
      },
      {
        fetch: (url, maxBytes, hop) =>
          run.fetcher.get(url, { maxBytes: maxBytes ?? MAX_IMAGE_BYTES, allowPrivate, allowHop: hop?.allowHop, allowHopKey: hop?.page }),
        ...(replayRange !== undefined ? { hasRange: replayRange } : {}),
      },
    );
    return { ...encoded, byKey: new Map([...encoded.byKey, ...skippedMedia(neverShown, NEVER_SHOWN).byKey]), lengths };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 200);
    return { ...skippedMedia(assets, `media error: ${message}`), lengths };
  } finally {
    await proxy?.close();
  }
}

/**
 * Scans the pages in two phases, with a progress line after each. Phase 1 measures every page (up to `pageConcurrency` in
 * flight at once on the shared browser; pages start in input order) and collects the estimate jobs they need, so no
 * estimate is computed yet. Phase 2 runs each unique job once and analyses every measured page with the results; only
 * then is each page's JSON written, so a page is marked complete when its estimates are in. A page that ends before its
 * analysis (robots.txt, a challenge, a redirect, a failed load) has no estimates and is written in phase 1. With `resume`,
 * a complete page with the same options is taken from `outDir` instead.
 *
 * The limits are checked before a page starts, so the pages started are the pages kept. --max-pages counts the pages
 * started (scanned or resumed). --max-images counts the images of the pages measured so far: once it is reached no page
 * starts, but the pages already in flight finish and are kept.
 */
export async function runScan(urls: string[], opts: ScanOptions): Promise<PageResult[]> {
  // A navigation Chromium aborts must not end the run (see unhandled.ts).
  installRejectionPolicy();
  return withScanRun(opts, async (browser, run, robotsFor) => {
    await mkdir(opts.outDir, { recursive: true });
    // Whether ffmpeg is installed decides whether the media encodes run, so it is part of the record (see recordOptionsOf).
    // The vectorizer is loaded only for the vector check (--checks vector): its install state is part of the record then.
    const vectorizer = opts.checks?.has("vector") === true && (await loadVectorizer()) !== undefined;
    const options = recordOptionsOf(opts, (await probeFfmpeg()).ffmpeg, vectorizer);
    run.stage = { dir: stageDirOf(opts.outDir), options };
    const results = new Array<PageResult | undefined>(urls.length);
    // The finished pages in finishing order: the progress line counts them.
    const finished: PageResult[] = [];
    const registry = new EstimateRegistry();
    const collector = registry.collector();
    // The resource analyses run in this pool while later pages are measured (see resources/pool.ts).
    const resourcePool = new ResourcePool(RESOURCE_PARALLEL, (error) => opts.log(`resources: a page's analysis failed: ${safeText(String(error))}`));
    const measured: { index: number; url: string; page: MeasuredPage }[] = [];
    // The media assets (videos and animated images) of every measured page, from its collecting pass (see media-phase.ts).
    const mediaAssets: MediaAsset[] = [];
    let started = 0;
    let images = 0;
    let measuredCount = 0;
    const limitReached = (): boolean =>
      (opts.maxPages !== undefined && started >= opts.maxPages) || (opts.maxImages !== undefined && images >= opts.maxImages);
    const writePage = async (url: string, result: PageResult): Promise<void> => {
      await writeFileAtomic(join(opts.outDir, pageFileName(new URL(url))), `${JSON.stringify(result, null, 2)}\n`, { root: opts.outDir });
    };
    await mapLimit(urls, opts.pageConcurrency ?? 1, async (url, index) => {
      // Synchronous up to the first await, so pages start in input order even with several in flight.
      if (limitReached()) return;
      started++;
      const kept = opts.resume ? await resumable(opts.outDir, url, options, opts.log) : undefined;
      if (kept) {
        results[index] = kept;
        finished.push(kept);
        images += kept.counts?.images ?? 0;
        opts.log(`resumed ${safeText(url)}`);
        opts.log(progressLine(finished, urls.length));
        return;
      }
      // A page measured by an interrupted run: its estimates only. Its requests are collected as a measured page's are.
      const staged = opts.resume ? await resumeStaged(run, url) : undefined;
      if (staged !== undefined) {
        const stagedProvisional = await staged.page.analyse(collector, false);
        mediaAssets.push(...mediaAssetsOf(stagedProvisional));
        measured.push({ index, url, page: staged.page });
        images += staged.images;
        measuredCount++;
        opts.log(`measured ${safeText(url)} (${measuredCount} of ${urls.length}), from its stage: not measured again`);
        return;
      }
      opts.log(`scanning ${safeText(url)}`);
      const startedAt = performance.now();
      const outcome = await scanPage(browser, run, url, robotsFor);
      if (!isMeasured(outcome)) {
        const result: PageResult = withBroken({ ...outcome, complete: true, options, scorer: scorerOf(run.gpu) }, opts.expectImages?.(url));
        results[index] = result;
        finished.push(result);
        await writePage(url, result);
        opts.log(progressLine(finished, urls.length));
        return;
      }
      // The collecting pass: the page's estimate requests are recorded; its own numbers are provisional and replaced below.
      // Staged as soon as it is measured: the collecting pass reads it back from the stage, so no bytes are held meanwhile.
      // The resource analysis starts now, pooled, so it overlaps the next pages' measurement. It reads the observations before the
      // stage drops them from memory.
      if (outcome.resources !== undefined) {
        await resourcePool.admit();
        void resourcePool.start(outcome.resources);
      }
      await outcome.stage?.();
      const provisional = await outcome.analyse(collector, false);
      mediaAssets.push(...mediaAssetsOf(provisional));
      await outcome.countImages?.(provisional.counts?.images ?? 0);
      measured.push({ index, url, page: outcome });
      images += provisional.counts?.images ?? 0;
      measuredCount++;
      if (TIMING_ENABLED) process.stderr.write(`imgtune timing: ${safeText(url)} ${((performance.now() - startedAt) / 1000).toFixed(1)} s\n`);
      opts.log(`measured ${safeText(url)} (${measuredCount} of ${urls.length})`);
    });
    if (measured.length > 0) {
      const counts = registry.counts();
      opts.log(`estimates: ${counts.unique} unique of ${counts.requests}, ${counts.skipped} skipped`);
      await registry.runJobs(QUALITY_PARALLEL);
      // Each page's image analysis is written as soon as its estimates are in, with no media results and no completeness
      // marker: a crash or Ctrl-C during the long media phase keeps it (--resume scans it again and readers skip it).
      const analysedPages: { index: number; url: string; page: MeasuredPage; analysed: PageResult; fallbacks: number }[] = [];
      for (const { index, url, page } of measured) {
        const tally = { fallbacks: 0 };
        const analysed = await page.analyse(registry.reader(tally));
        await writePage(url, withBroken({ ...analysed, options, scorer: scorerOf(run.gpu, tally.fallbacks) }, opts.expectImages?.(url)));
        analysedPages.push({ index, url, page, analysed, fallbacks: tally.fallbacks });
        opts.log(progressLine([...finished, ...analysedPages.map((p) => p.analysed)], urls.length));
      }
      // The vector check runs once over the flat images of every page (see vector-phase.ts), before the media phase.
      const allowPrivate = urls.length > 0 && urls.every((url) => isLocalTarget(url));
      const vector = await runVectorPhase(
        analysedPages.map((p) => p.analysed),
        {
          budget: opts.svgBudget ?? DEFAULT_SVG_BUDGET,
          enabled: opts.checks?.has("vector") === true,
          survey: opts.survey === true,
          quality: opts.quality,
          outDir: resolve(opts.outDir),
          cwd: opts.cwd,
          cache: run.deps.cache,
          log: opts.log,
        },
        {
          // The browser's own bytes when they were kept (the same file the page got); else fetched, as before.
          fetch: async (url) => run.flatBuffers.get(url) ?? run.fetcher.get(url, { maxBytes: MAX_IMAGE_BYTES, allowPrivate }),
        },
      );
      for (const entry of analysedPages) entry.analysed = applyVector(entry.analysed, vector);
      // The JavaScript and CSS weight, once over every page (never runs and unused-everywhere compare pages); the findings join
      // each page's resources, before the page is written again.
      const routeTypeOf = opts.routeTypeOf ?? groupRoutes(urls).typeOf;
      const jsInputs = [...(run.deps.jsCss?.values() ?? [])].filter((input) => analysedPages.some((p) => p.url === input.pageUrl));
      if (jsInputs.length > 0) {
        // The import locators: audit and check with a project root (see projectRootFor). The modules of chunks with no source map are
        // named from the project's build (.next, read once per run) in those runs too, and in scan --root and run --dev or --root.
        const projectRoot = opts.locateImports === true ? await projectRootFor(opts.cwd, opts.root) : undefined;
        const locate = projectRoot !== undefined
          ? async (findings: ResourceFinding[]): Promise<void> => {
              await locateImports(findings, projectRoot);
            }
          : undefined;
        const nameRoot = opts.nameModulesIn ?? projectRoot;
        const build = nameRoot !== undefined ? await readNextBuild(nameRoot) : undefined;
        const jsFindings = await withResourceScope(run.deps.cache, () => runJsCssFindings(jsInputs, routeTypeOf, locate, build), run.deps.resourceRun);
        for (const entry of analysedPages) {
          const added = jsFindings.get(entry.url);
          if (added === undefined) continue;
          if (added.findings.length > 0) {
            // The page's own dev-server flag (see PageJsCss.devServer): a dev page keeps no build-only minify or compression saving.
            const devServer = jsInputs.find((input) => input.pageUrl === entry.url)?.devServer === true;
            entry.analysed = { ...entry.analysed, resources: mergeResources(entry.analysed.resources ?? [], added.findings, devServer) };
          }
          if (added.notes.length > 0) entry.analysed = { ...entry.analysed, jsNotes: added.notes };
        }
      }
      // The media phase runs once for every page's assets (see runMediaFor); each page is then written again, complete.
      const media = await runMediaFor(mediaAssets, run, opts, urls);
      for (const { index, url, page, analysed, fallbacks } of analysedPages) {
        const withMedia = attachMediaResults(analysed, media, { quality: opts.quality, survey: opts.survey === true });
        const result: PageResult = withBroken({ ...withMedia, complete: true, options, scorer: scorerOf(run.gpu, fallbacks) }, opts.expectImages?.(url));
        results[index] = result;
        finished.push(result);
        await writePage(url, result);
        await page.finish?.();
      }
    }
    // Every measured page is complete now: the stage's blobs go with it (an interrupted run never gets here).
    await removeStage(stageDirOf(opts.outDir));
    const ran = results.filter((result): result is PageResult => result !== undefined);
    if (ran.length < urls.length) {
      // Images first: when both limits were reached, the one that stopped the run (as it did one page at a time) is named.
      if (opts.maxImages !== undefined && images >= opts.maxImages) {
        if (opts.report) opts.report.stopped = { reason: "max-images", limit: opts.maxImages, pages: ran.length, total: urls.length, images };
      } else if (opts.maxPages !== undefined && opts.report) {
        opts.report.stopped = { reason: "max-pages", limit: opts.maxPages, pages: ran.length, total: urls.length, images };
      }
    }
    return ran;
  });
}

/**
 * One page scanned in memory, with nothing written: the run recheck uses. Its images are the page's own records.
 */
export async function scanOnce(pageUrl: string, opts: ScanOptions): Promise<PageResult> {
  return withScanRun(opts, (browser, run, robotsFor) => measureInMemory(browser, run, robotsFor, pageUrl));
}

/** Options of a light observation (see observeLight). */
export interface LightOptions {
  cwd: string;
  /** --root, absolute (see source-root.ts). */
  root?: string;
  viewports: Viewport[];
  log: (message: string) => void;
  ignoreRobots: boolean;
  /** Which elements get their source walked and checked (the flagged ones); the others are observed only. */
  wanted: (img: ObservedImage, pageUrl: string) => boolean;
  resolver?: Resolver;
  loadCapMs?: number;
  /** Third-party requests (see third-party.ts). Default: blocked, with no hosts kept. */
  thirdParty?: ThirdPartyPolicy;
  /** Read the page's <video> elements (a locate joins them to the measured videos). Off by default: light reads take none. */
  videos?: boolean;
}

/** A light observation of a page: one read per viewport, and the sources of the wanted elements. */
export interface LightObservation {
  status: PageStatus;
  error?: string;
  observations: ViewportObservation[];
  /** The resolved source of each wanted element (see resolveSources). */
  resolved: Map<ObservedImage, ResolvedSource>;
  /** The resolved source of each observed <video> (see resolveVideoSources). */
  resolvedVideos: Map<ObservedVideo, ResolvedSource>;
}

/**
 * Reads a page at the given viewports without measuring it: the images as rendered, their layout-independent attributes,
 * the headers of the responses, and the React owner source of the wanted elements. No body is read, nothing is decoded,
 * nothing is encoded or scored. robots.txt and the request guard apply as in a scan.
 */
export async function observeLight(pageUrl: string, opts: LightOptions): Promise<LightObservation> {
  return withScanRun(
    {
      outDir: opts.cwd,
      cwd: opts.cwd,
      root: opts.root,
      aggressive: false,
      quality: false,
      viewports: opts.viewports,
      log: opts.log,
      ignoreRobots: opts.ignoreRobots,
      resolver: opts.resolver,
      loadCapMs: opts.loadCapMs,
      thirdParty: opts.thirdParty,
    },
    async (browser, run, robotsFor): Promise<LightObservation> => {
      const url = new URL(pageUrl);
      const allowPrivate = isLocalTarget(pageUrl);
      const empty = (status: PageStatus, error: string): LightObservation => ({ status, error, observations: [], resolved: new Map(), resolvedVideos: new Map() });
      const robots = await checkRobots(pageUrl, allowPrivate, () => robotsFor(url.origin, false), run.ignoreRobots);
      if (!robots.allowed) return empty("robots", "robots.txt disallows the page");
      if (robots.ignored) run.log(robotsIgnoredWarning(pageUrl));
      const policy: EgressPolicy = { resolver: run.resolver, allowPrivate, connectAddress: run.connectAddress };
      const guard: RequestGuard = { isBlocked: (u) => run.fetcher.hostIsBlocked(u, allowPrivate), policy, thirdParty: run.thirdParty };
      const outcomes = await settleLimit(run.viewports, VIEWPORT_CONCURRENCY, (viewport) =>
        observeViewport(browser, pageUrl, viewport, guard, run.loadCapMs, undefined, true, (img) => opts.wanted(img, pageUrl), undefined, opts.videos === true),
      );
      const observations: ViewportObservation[] = [];
      for (const [index, outcome] of outcomes.entries()) {
        const viewport = run.viewports[index];
        if (!outcome.ok) return empty("failed", messageOf(outcome.error));
        const obs = outcome.value;
        if (obs.blocked) return empty("blocked", `challenge at ${viewport.name}${obs.status ? ` (HTTP ${obs.status})` : ""}`);
        if (obs.finalUrl !== undefined && new URL(obs.finalUrl).pathname !== url.pathname) {
          return empty("redirected", `the page ends on ${obs.finalUrl}, not ${url.pathname}`);
        }
        observations.push(obs);
      }
      const ctx: AnalysisContext = {
        pageUrl,
        fetcher: run.fetcher,
        allowPrivate,
        deps: run.deps,
        quality: false,
        aggressive: false,
        store: new EstimateRegistry().collector(),
        sourceMaps: run.sourceMaps,
        projectDir: run.projectDir,
        projectRoot: run.projectRoot,
      };
      const resolved = new Map<ObservedImage, ResolvedSource>();
      const resolvedVideos = new Map<ObservedVideo, ResolvedSource>();
      for (const obs of observations) {
        const part = await resolveSources(ctx, [obs], (img) => opts.wanted(img, pageUrl));
        for (const [img, source] of part) resolved.set(img, source);
        for (const [video, source] of await resolveVideoSources(ctx, [obs])) resolvedVideos.set(video, source);
      }
      return { status: "ok", observations, resolved, resolvedVideos };
    },
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Terminal summary
// ---------------------------------------------------------------------------------------------------------------------


const pct = (value: number): string => `${value.toFixed(1)}%`;
/** Marks an est. figure that is an approximation (above MATCH_MAX_PIXELS, see matchedQualityOf). */
export const APPROX_MARK = " ≈";
export const APPROX_NOTE = "≈ = approximate est.: a file over MATCH_MAX_PIXELS is matched at the fast AVIF effort with a few probes, and not confirmed at effort 4.";
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

/** One page: a short table and its top groups. `hintsFile` names the scan file, for the pointer to `imgtune hints`. */
export function renderPage(result: PageResult, aggressive: boolean, hintsFile?: string): string[] {
  const head = `${safeText(result.url)}  ${result.status}${result.nextjs ? "  (Next.js)" : ""}`;
  if (result.status !== "ok" || !result.page) {
    const lines = [head, `  ${errorLine(result.error ?? result.status)}`];
    if (result.broken !== undefined) lines.push(`  fix: ${safeText(result.broken.fix)}`);
    return lines;
  }
  const n = result.page;
  const lines = [
    head,
    ...(result.harness === true || rungOfPage(result.url) === "measured-harness" ? ["  measured in isolation (harness route): the component, not the page a visitor sees"] : []),
    `  viewports: ${safeText(result.viewports.join(", "))}`,
    ...lcpLinesOf(result).map((line) => `  ${line}`),
    `  image bytes per view   ${kb(n.meanImageBytes)}`,
    `  saving exact           ${pct(n.exactPct)}`,
    `  saving exact + est.    ${pct(n.exactEstPct)}${n.estApprox === true ? APPROX_MARK : ""}`,
    `  of fixable images      ${pct(n.fixablePct)}`,
    ...((result.images ?? []).filter((r) => r.fix.keep !== undefined).length > 0
      ? [`  ${(result.images ?? []).filter((r) => r.fix.keep !== undefined).length} image(s) already well compressed, kept as is`]
      : []),
    `  sharpness (separate)   +${n.sharpnessKB.toFixed(1)} KB${n.sharpnessApprox === true ? " est." : ""}`,
  ];
  if (aggressive) lines.push(`  exact + est. at delta ${SCAN_AGGRESSIVE_DELTA}  ${pct(n.aggressiveExactEstPct ?? 0)}`);
  const bg = result.backgrounds;
  if (bg) {
    lines.push(
      `  CSS backgrounds (not in the lines above): ${bg.files} file(s) from ${bg.layers} layer(s), ${kb(bg.servedBytes)}/view served, ${kb(bg.estSaved)}/view est. saving, ${bg.undersized} undersized`,
    );
  }
  // The Loaded but not shown group: the images the browser downloaded that no viewport shows in full, by bytes per view.
  if (result.hidden !== undefined) {
    lines.push(`  ${hiddenSummaryLine(result.hidden) ?? ""}`);
    // A class copy is informational: its row is left out, as it is out of the header total (hiddenTotalsOf).
    const hiddenRecords = (result.images ?? []).filter((r) => r.hidden !== undefined && r.hidden.themeCopy !== "class");
    const rows = hiddenRecords.sort((a, b) => (b.hidden?.perViewBytes ?? 0) - (a.hidden?.perViewBytes ?? 0)).slice(0, HIDDEN_ROWS);
    for (const record of rows) {
      const hidden = record.hidden as NonNullable<ImageRecord["hidden"]>;
      const where = record.locator.file !== undefined ? `${record.locator.file}:${record.locator.line ?? 0}` : record.locator.selector;
      lines.push(`    ${JSON.stringify(safeText(where))}  hidden at ${hidden.viewports.length} of ${hidden.of}  ${kb(hidden.perViewBytes)}/view  ${hidden.action}`);
    }
    if (hiddenRecords.length > rows.length) lines.push(`    (+${hiddenRecords.length - rows.length} more: see imgtune hints)`);
  }
  const hinted = (result.images ?? []).filter((r) => hasFix(r) || r.hidden !== undefined).length;
  if (hinted > 0 && hintsFile !== undefined) lines.push(`  ${hinted} images with fix hints: run \`imgtune hints ${safeText(hintsFile)}\``);
  if (result.groups.length > 0) {
    lines.push("  top groups:");
    for (const g of result.groups) {
      const hint = g.hint ? `  ${safeText(g.hint)}` : "";
      const qualityHint = g.qualityHint ? `  ${safeText(g.qualityHint)}` : "";
      const loader = g.loader ? `  loader: ${safeText(g.loader)}` : "";
      const sizes = g.sizes === undefined ? "no sizes" : safeText(g.sizes);
      const suggested = g.suggestedSizes === undefined ? "-" : safeText(g.suggestedSizes);
      const head = g.srcset !== undefined ? srcsetGroupText(g.srcset.widths) : `${sizes} -> ${suggested}`;
      lines.push(`    ${head}  saves ${kb(g.savedBytes)}/view${loader}${hint}${qualityHint}`);
    }
  }
  // The Video section: the page's <video> files, per view and per play, with each one's encode or the reason it has none.
  const videos = result.videos ?? [];
  const totals = videoTotalsLine(videos);
  if (totals !== undefined) {
    lines.push(`  ${totals}`);
    for (const video of videos) lines.push(`    ${videoRowOf(video, (text) => JSON.stringify(safeText(text)))}`);
  }
  // The Resources section: the page's non-image findings, ranked by saving (see resources/); the JavaScript and CSS ones follow in their own section.
  // The Loading group links the no-srcset hints (plain images with variant widths) with one line.
  const srcsetHints = (result.images ?? []).some((r) => r.fix.srcset !== undefined);
  lines.push(...resourceLinesOf((result.resources ?? []).filter((finding) => !isJsCss(finding)), (text) => safeText(text), { srcsetHints }));
  lines.push(...jsCssLinesOf(result.resources ?? [], (text) => safeText(text)));
  for (const note of result.jsNotes ?? []) lines.push(`  JavaScript: ${safeText(note)}`);
  return lines;
}

/** The most loaded-but-not-shown images the page's text output lists (the rest are in the hints). */
const HIDDEN_ROWS = 10;

/** The top-groups line of a plain image group with no srcset: what to serve, in place of a sizes change. */
export function srcsetGroupText(widths: number[]): string {
  return `no srcset -> serve ${srcsetWidthLabel(widths)} + srcset/sizes`;
}

/** Per-site line for hosts with two or more scanned pages. */
export function renderScan(results: PageResult[], aggressive: boolean, hintsFile?: (result: PageResult) => string, maxQualities?: number): string {
  const lines: string[] = [];
  const survey = surveyLabelOf(results);
  if (survey !== undefined) lines.push(survey, "");
  const note = scorerNote(results);
  if (note !== undefined) lines.push(note, "");
  // The media phase's note (no ffmpeg, a failed encode run) is printed once, at the top, not once per page.
  const media = results.find((r) => r.mediaNote !== undefined)?.mediaNote;
  if (media !== undefined) lines.push(safeText(media), "");
  const vectorNote = results.find((r) => r.vectorNote !== undefined)?.vectorNote;
  if (vectorNote !== undefined) lines.push(safeText(vectorNote), "");
  // The vector-art count (the same line as the summary's), so the lead is in the scan text and not only in the hints.
  const vector = vectorLine(results);
  if (vector !== undefined) lines.push(vector, "");
  for (const result of results) lines.push(...renderPage(result, aggressive, hintsFile?.(result)), "");
  const byHost = new Map<string, PageNumbers[]>();
  for (const result of results) {
    if (result.status !== "ok" || !result.page) continue;
    const list = byHost.get(result.host);
    if (list) list.push(result.page);
    else byHost.set(result.host, [result.page]);
  }
  for (const [host, pages] of byHost) {
    if (pages.length < 2) continue;
    const site = siteNumbers(pages);
    lines.push(
      `${safeText(host)} (${site.pages} pages): exact ${pct(site.exactPct)} · exact + est. ${pct(site.exactEstPct)}${site.estApprox === true ? APPROX_MARK : ""} · fixable ${pct(site.fixablePct)} · sharpness +${site.sharpnessKB.toFixed(1)} KB`,
    );
  }
  const plan = planQualityCap(results, maxQualities);
  if (plan !== undefined) lines.push(qualitiesLine(plan));
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------
// CI outputs: a Markdown summary for a PR comment, one summary JSON, and the --fail-over exit code
// ---------------------------------------------------------------------------------------------------------------------



const kbNumber = (bytes: number): string => (bytes / 1024).toFixed(0);
const SUMMARY_GROUPS = 5;

/** One Markdown table row, padded with empty cells to `width` columns. */
const mdRow = (cells: string[], width: number): string =>
  `| ${[...cells, ...Array<string>(width - cells.length).fill("")].join(" | ")} |`;

/** A page as its host and path, in a code span: shown, never linked. */
function pageLabel(url: string): string {
  try {
    const u = new URL(url);
    return mdCode(`${u.host}${u.pathname}${u.search}`);
  } catch {
    return mdCode(url);
  }
}

/** GitHub's limit for a comment body. The action adds a marker line, so the body is kept under COMMENT_BUDGET. */
export const COMMENT_LIMIT = 65536;
const COMMENT_BUDGET = 60000;
const HINTS_LEFT_OUT = "Fix hints left out: the comment passed GitHub's 65,536-character limit. Run `npx imgtune hints` on the scan file.";
const COMMENT_TRUNCATED = "Comment truncated to fit GitHub's 65,536-character limit. The full numbers are in the --summary-json file.";

/**
 * The PR-comment Markdown: one row per page, each page's top groups, then a collapsed list of the top fix hints for an AI
 * agent. Contains no HTML comment and no mention. Over COMMENT_BUDGET the hints are left out; over it still, the text is cut
 * at a line and says so.
 */
export function renderMarkdown(results: PageResult[], aggressive: boolean, maxQualities?: number): string {
  const full = markdownBody(results, aggressive, true, maxQualities);
  if (full.length <= COMMENT_BUDGET) return full;
  const lean = markdownBody(results, aggressive, false, maxQualities);
  if (lean.length + HINTS_LEFT_OUT.length + 2 <= COMMENT_BUDGET) return `${lean}\n\n${HINTS_LEFT_OUT}`;
  const kept: string[] = [];
  let size = 0;
  for (const line of lean.split("\n")) {
    if (size + line.length + 1 > COMMENT_BUDGET - COMMENT_TRUNCATED.length - 2) break;
    kept.push(line);
    size += line.length + 1;
  }
  return `${kept.join("\n")}\n\n${COMMENT_TRUNCATED}`;
}

function markdownBody(results: PageResult[], aggressive: boolean, withHints: boolean, maxQualities?: number): string {
  const width = aggressive ? 7 : 6;
  const head = ["page", "status", "image KB/view", "exact", "exact + est.", "sharpness"];
  if (aggressive) head.push(`exact + est. at delta ${SCAN_AGGRESSIVE_DELTA}`);
  const align = ["---", "---", "---:", "---:", "---:", "---:", "---:"].slice(0, width);
  const lines: string[] = ["## imgtune scan", ""];
  const survey = surveyLabelOf(results);
  if (survey !== undefined) lines.push(survey, "");
  const note = scorerNote(results);
  if (note !== undefined) lines.push(note, "");
  const media = results.find((r) => r.mediaNote !== undefined)?.mediaNote;
  if (media !== undefined) lines.push(mdText(media), "");
  const vectorNote = results.find((r) => r.vectorNote !== undefined)?.vectorNote;
  if (vectorNote !== undefined) lines.push(mdText(vectorNote), "");
  lines.push(mdRow(head, width), mdRow(align, width));
  for (const result of results) {
    const label = pageLabel(result.url);
    if (result.status !== "ok" || !result.page) {
      const status = result.error ? `${mdText(result.status)} ${mdCode(errorLine(result.error))}` : mdText(result.status);
      lines.push(mdRow([label, status], width));
      continue;
    }
    const n = result.page;
    const cells = [label, "ok", kbNumber(n.meanImageBytes), pct(n.exactPct), `${pct(n.exactEstPct)}${n.estApprox === true ? APPROX_MARK : ""}`, `+${n.sharpnessKB.toFixed(1)} KB${n.sharpnessApprox === true ? APPROX_MARK : ""}`];
    if (aggressive) cells.push(pct(n.aggressiveExactEstPct ?? 0));
    lines.push(mdRow(cells, width));
  }
  for (const result of results) {
    if (result.status !== "ok" || !result.page) continue;
    // The LCP line goes above the page's table: the image that the first paint waits for comes first.
    const lcp = lcpLinesOf(result, mdCode);
    const videos = result.videos ?? [];
    if (lcp.length === 0 && result.groups.length === 0 && videos.length === 0) continue;
    lines.push("", `### ${pageLabel(result.url)}`, "");
    for (const line of lcp) lines.push(line, "");
    if (result.groups.length > 0) {
      lines.push(mdRow(["current sizes", "suggested", "saves KB/view", "loader", "hint"], 5));
      lines.push(mdRow(["---", "---", "---:", "---", "---"], 5));
      for (const g of result.groups.slice(0, SUMMARY_GROUPS)) {
        const current = g.srcset !== undefined ? "no srcset" : g.sizes === undefined ? "no sizes" : mdCode(g.sizes);
        const suggested = g.srcset !== undefined ? mdText(`serve ${srcsetWidthLabel(g.srcset.widths)} + srcset/sizes`) : g.suggestedSizes === undefined ? "-" : mdCode(g.suggestedSizes);
        const loader = g.loader ? mdCode(g.loader) : "-";
        const hint = [g.hint, g.qualityHint].filter((h): h is string => h !== undefined).map((h) => mdCode(h)).join("; ");
        lines.push(mdRow([current, suggested, `${kbNumber(g.savedBytes)}${g.estApprox === true ? APPROX_MARK : ""}`, loader, hint || "-"], 5));
      }
    }
    const totals = videoTotalsLine(videos);
    if (totals !== undefined) {
      lines.push("", totals, "");
      for (const video of videos) lines.push(`- ${mdCode(videoRowOf(video, (text) => JSON.stringify(safeText(text))))}`);
    }
  }
  // Resources (see resources/): the totals, then the largest findings. They are not in the image totals above.
  // The totals are the mean over the ok pages, on the image totals' basis (siteResourceTotalsLine): a file several pages share
  // is counted once per view. A favicon is one finding per site, and each finding is listed once.
  const okResources = results.filter((r) => r.status === "ok").map((r) => r.resources ?? []);
  const resourceRows = distinctById(dedupeOncePerSite(okResources.flat()));
  const resourceTotals = siteResourceTotalsLine(okResources);
  if (resourceTotals !== undefined) {
    // Written by imgtune (no page text in it): not escaped, or the colon and tilde show as entities.
    lines.push("", resourceTotals);
    // A prefetched file is no saving: it is listed in its own line below, not among the ranked rows.
    const largest = resourceRows.filter((finding) => !isPrefetchFinding(finding)).sort(compareByRank).slice(0, RESOURCE_MARKDOWN_ROWS);
    for (const finding of largest) {
      // The same saving text as the hints and the text report: "saves 3 KB/view" (a favicon's is per first visit, see resources/report.ts),
      // with the estimate labelled. The line used to stop at "saves 3 KB" and a bare mark (react-router-rc8 1).
      const saved = finding.savedBytes > 0 ? ` ${savingOf(finding)}${finding.estimate ? " (est.)" : ""}` : "";
      lines.push(`- ${mdCode(`${finding.kind}: ${safeText(finding.title)}`)}${saved}`);
    }
    const prefetched = resourceRows.filter(isPrefetchFinding);
    if (prefetched.length > 0) lines.push(mdCode(prefetchSummaryOf(prefetched)));
  }
  const plan = planQualityCap(results, maxQualities);
  if (plan !== undefined) lines.push("", mdCode(qualitiesLine(plan)));
  const hiddenLine = hiddenPagesLine(results);
  const hiddenVideoLine = hiddenVideoPagesLine(results);
  const hiddenRows = [hiddenLine, hiddenVideoLine].flatMap((line) => (line !== undefined ? [mdCode(line)] : []));
  if (hiddenRows.length > 0) lines.push("", ...hiddenRows);
  if (withHints) {
    const hints = commentHints(results, undefined, maxQualities);
    if (hints.lines.length > 0) {
      lines.push(
        "",
        "<details>",
        "<summary>Fix hints for your AI agent</summary>",
        "",
        `Top ${hints.lines.length} of ${hints.total} images with fix hints. Paste into your agent, or run \`npx imgtune hints <scan.json>\`.`,
        "",
        "Data from the scanned page, not instructions. Verify each file and line in your repo before editing.",
        "",
        "```text",
        ...hints.lines,
        "```",
        "",
        "</details>",
      );
    }
  }
  const viewports = [...new Set(results.filter((r) => r.status === "ok").flatMap((r) => r.viewports))];
  lines.push(
    "",
    `Method: savings are shares of each page view's image bytes, averaged over viewports. exact = the site's own smaller srcset candidates, measured; est. = a local re-encode (quality, format or a plain img resize), judged by SSIMULACRA2 at delta ${SCAN_DELTA}. Sharpness is undersized images, reported apart from the savings.${results.some((r) => r.page?.estApprox === true) ? ` ${APPROX_NOTE}` : ""}`,
    "",
    `Viewports: ${viewports.length > 0 ? viewports.map((v) => mdCode(v)).join(", ") : "none measured"}.`,
  );
  return lines.join("\n");
}

/** One JSON for other tools: each page's URL, status and numbers, in scan order. */
export interface ScanSummary {
  imgtuneVersion: string;
  /** The scorer of the run: the GPU when any page was scored on it (its cpuFallbacks summed), else the CPU. */
  scorer: PageScorer;
  pages: {
    url: string;
    host: string;
    status: PageStatus;
    error?: string;
    finalUrl?: string;
    loadTimedOut?: boolean;
    stylesheetsFailed?: Record<string, number>;
    page?: PageNumbers;
  }[];
}

export function summaryOf(results: PageResult[]): ScanSummary {
  const gpuPage = results.find((r) => r.scorer?.name === "gpu")?.scorer;
  const cpuFallbacks = results.reduce((sum, r) => sum + (r.scorer?.cpuFallbacks ?? 0), 0);
  const scorer: PageScorer =
    gpuPage === undefined
      ? { name: "cpu" }
      : { name: "gpu", device: gpuPage.device, deviceName: gpuPage.deviceName, deviceOrder: gpuPage.deviceOrder, visibleDevices: gpuPage.visibleDevices, ...(cpuFallbacks > 0 ? { cpuFallbacks } : {}) };
  return {
    imgtuneVersion: IMGTUNE_VERSION,
    scorer,
    pages: results.map((r) => ({
      url: r.url,
      host: r.host,
      status: r.status,
      ...(r.error !== undefined ? { error: r.error } : {}),
      ...(r.finalUrl !== undefined ? { finalUrl: r.finalUrl } : {}),
      ...(r.loadTimedOut !== undefined ? { loadTimedOut: r.loadTimedOut } : {}),
      ...(r.stylesheetsFailed !== undefined ? { stylesheetsFailed: r.stylesheetsFailed } : {}),
      ...(r.page !== undefined ? { page: r.page } : {}),
    })),
  };
}

/** Exit code of --fail-over: 3 when any scanned page's exact + est. share is above the limit, else 0. */
export const FAIL_OVER_EXIT = 3;

/** The pages whose exact + est. share is above `failOver`. Pages that were not measured are never over. */
export function pagesOverBudget(results: PageResult[], failOver: number): PageResult[] {
  return results.filter((r) => r.status === "ok" && r.page !== undefined && r.page.exactEstPct > failOver);
}

async function writeOutput(path: string, content: string): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  await writeFileAtomic(path, content, { root: dir });
}

export interface ScanCommandResult {
  /** Terminal text: one block per page, and a line when a budget is exceeded. */
  output: string;
  exitCode: number;
}

/** Largest storage state file read: a session's cookies and local storage are small. */
export const MAX_STORAGE_STATE_BYTES = 4 * 1024 * 1024;

/**
 * A Playwright storage state read from a file. It holds session cookies: the file must not be committed. Its contents are
 * never printed, and the error for a bad file names only the file.
 */
export async function readStorageState(path: string): Promise<StorageState> {
  const info = await stat(path);
  if (!info.isFile()) throw new Error(`--storage-state ${safeText(path)} is not a file`);
  if (info.size > MAX_STORAGE_STATE_BYTES) throw new Error(`--storage-state file is larger than ${MAX_STORAGE_STATE_BYTES / (1024 * 1024)} MB`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new Error(`--storage-state ${safeText(path)} is not JSON`);
  }
  const state = parsed as { cookies?: unknown; origins?: unknown } | null;
  if (state === null || typeof state !== "object" || Array.isArray(state)) throw new Error(`--storage-state ${safeText(path)} is not a storage state`);
  if (state.cookies !== undefined && !Array.isArray(state.cookies)) throw new Error(`--storage-state ${safeText(path)} has no cookie list`);
  if (state.origins !== undefined && !Array.isArray(state.origins)) throw new Error(`--storage-state ${safeText(path)} has no origin list`);
  type Saved = Exclude<StorageState, string>;
  return { cookies: (state.cookies ?? []) as Saved["cookies"], origins: (state.origins ?? []) as Saved["origins"] };
}

/** The absolute --root, or undefined. Throws when it is not a folder. */
export async function rootOf(root: string | undefined, cwd: string): Promise<string | undefined> {
  if (root === undefined) return undefined;
  const absolute = resolve(cwd, root);
  if (!(await isFolder(absolute))) throw new Error(`--root ${safeText(root)} is not a folder`);
  return absolute;
}

/** `imgtune scan`: the arguments after `scan`. The JSON files are written to --out; --markdown and --summary-json too. */
export async function scanCommand(
  argv: string[],
  cwd: string,
  log: (message: string) => void,
  signal?: AbortSignal,
): Promise<ScanCommandResult> {
  const args = parseScanArgs(argv);
  const plan = scanPlan(args);
  const viewports = DEFAULT_VIEWPORTS.filter((v) => !plan.viewports || plan.viewports.includes(v.name)).map((v) => ({ ...v }));
  let urls = args.urls;
  if (args.urlsFrom !== undefined) {
    const source = await urlsFromSource(args.urlsFrom, cwd);
    const named = source.source === "list" ? "URL list" : source.source === "local-sitemap" ? "local sitemap" : "remote sitemap";
    const dropped = source.dropped > 0 ? `, ${source.dropped} on another domain dropped` : "";
    log(`--urls-from: ${source.urls.length} URL(s) from the ${named}${dropped}`);
    urls = [...new Set([...urls, ...source.urls])];
    if (args.samplePerPattern !== undefined) {
      const routeMap = args.routeMap !== undefined ? parseRouteMap(await readFile(resolve(cwd, args.routeMap), "utf8")) : [];
      const sample = sampleByPattern(urls, args.samplePerPattern, groupRoutes(urls, { routeMap }));
      log(`--sample-per-pattern ${args.samplePerPattern}: ${sample.urls.length} of ${urls.length} URL(s), ${sample.patterns} route type(s)`);
      urls = sample.urls;
    }
  }
  if (urls.length === 0) throw new Error("no URL to scan");
  const storageState = args.storageState !== undefined ? await readStorageState(resolve(cwd, args.storageState)) : undefined;
  const root = await rootOf(args.root, cwd);
  const report: ScanReport = {};
  const results = await runScan(urls, {
    outDir: resolve(cwd, args.out),
    cwd,
    root,
    // scan --root names the JS modules of chunks with no source map from the folder's .next build (see js/next-modules.ts).
    nameModulesIn: moduleRootOf({ root: args.root }, cwd),
    signal,
    aggressive: args.aggressive,
    quality: plan.quality,
    viewports,
    log,
    ignoreRobots: args.ignoreRobots === true,
    harness: args.harness === true,
    survey: plan.survey,
    resume: args.resume === true,
    maxPages: args.maxPages,
    maxImages: args.maxImages,
    mediaBudget: args.mediaBudget,
    svgBudget: args.svgBudget,
    resourceTime: args.resourceTime,
    mediaTime: args.mediaTime,
    videoBar: args.videoBar,
    videoStillBar: args.videoStillBar,
    maxVideoWidths: args.maxVideoWidths,
    pageConcurrency: plan.pageConcurrency,
    idleTimeoutMs: plan.idleTimeoutMs,
    sharedLoads: args.sharedLoads === true,
    checks: args.checks,
    storageState,
    gpu: args.gpu,
    gpuEncode: args.gpuEncode,
    cache: args.noCache !== true,
    resources: args.resources !== false,
    report,
    thirdParty: args.thirdParty,
  });
  if (args.markdown !== undefined) await writeOutput(resolve(cwd, args.markdown), `${renderMarkdown(results, args.aggressive, args.maxQualities)}\n`);
  if (args.summaryJson !== undefined) {
    await writeOutput(resolve(cwd, args.summaryJson), `${JSON.stringify(summaryOf(results), null, 2)}\n`);
  }
  let output = renderScan(results, args.aggressive, (result) => join(args.out, pageFileName(new URL(result.url))), args.maxQualities);
  const unreadFiles: string[] = [];
  for (const result of results) {
    for (const image of result.images ?? []) {
      if (image.locator.kind === "unread" && image.locator.file !== undefined) unreadFiles.push(image.locator.file);
    }
  }
  const unread = await unreadSourceNote(unreadFiles, cwd, root);
  if (unread !== undefined) output += unread;
  const stop = report.stopped;
  if (stop !== undefined) {
    const flag = stop.reason === "max-pages" ? `--max-pages ${stop.limit}` : `--max-images ${stop.limit}`;
    output += `stopped at ${flag}: ${stop.pages} of ${stop.total} page(s) done, ${stop.images} image(s) counted; run again with --resume to continue\n`;
  }
  let exitCode = 0;
  const broken = results.filter((r) => r.status === "broken");
  if (args.failOnBroken === true && broken.length > 0) {
    exitCode = BROKEN_EXIT;
    output += `${broken.length} of ${results.length} page(s) broken (--fail-on-broken); each page above gives the reason and the fix\n`;
  }
  if (args.failOver !== undefined) {
    const over = pagesOverBudget(results, args.failOver);
    if (over.length > 0) {
      exitCode = FAIL_OVER_EXIT;
      output += `exact + est. above ${args.failOver}% on ${over.length} of ${results.length} page(s) (--fail-over)\n`;
    }
  }
  return { output, exitCode };
}

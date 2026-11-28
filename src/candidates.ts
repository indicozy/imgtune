// Which srcset candidate a `sizes` value picks, and whether a proposed `sizes` leaves any measured viewport with an undersized
// file. The browser's choice depends only on the sizes value, the viewport width and the DPR (not on layout), so a proposal
// can be checked against every measured viewport before it is printed as a saving.

import { sizesBranchAt } from "./sizes.js";
import { parseSrcset, type Candidate } from "./srcset-parse.js";

/** A srcset candidate that is this far below the need (and below the largest) is an undersized file. */
export const UNDERSIZED_RATIO = 0.9;

/**
 * The largest file the page offers is below what the display needs (the uncapped need, rendered CSS width x dpr). A separate
 * signal from `undersized`: a srcset cannot be the fix for it, only a larger variant can (val4 react-dev 2). Undefined when the
 * largest file covers the need.
 */
export function belowNeedOf(largestPx: number, wantedPx: number): { largestPx: number; wantedPx: number } | undefined {
  return largestPx > 0 && largestPx < UNDERSIZED_RATIO * wantedPx ? { largestPx, wantedPx } : undefined;
}

/** Device pixels the image needs: rendered CSS width x dpr, capped at the largest candidate. */
export function neededWidth(renderedWidth: number, dpr: number, largest: number): number {
  return Math.min(Math.ceil(renderedWidth * dpr), largest);
}

/** The smallest candidate at or above `needed`; the largest when none reaches it. Candidates must not be empty. */
export function rightCandidate(candidates: Candidate[], needed: number): Candidate {
  const sorted = [...candidates].sort((a, b) => a.width - b.width);
  return sorted.find((c) => c.width >= needed) ?? sorted[sorted.length - 1];
}

/** The device-pixel step a plain image's variant widths are rounded up to. */
export const SRCSET_WIDTH_STEP = 10;

/** A plain image gets at most this many variant widths, one file each. */
export const SRCSET_MAX_WIDTHS = 3;

/** The widths of a srcset as printed: "190w, 270w, 380w". */
export function srcsetWidthLabel(widths: number[]): string {
  return widths.map((w) => `${w}w`).join(", ");
}

/**
 * The width of the variant a plain image's need is served from: the need rounded up to SRCSET_WIDTH_STEP, capped at the SOURCE's
 * width when it is known (no variant is larger than its source). Without a known source nothing is capped: the variant is the need.
 * The variants are whole steps, so the resize that predicts a variant's bytes is taken at this width, not at the exact need.
 */
export function plainVariantNeed(need: number, sourcePx?: number): number {
  const step = Math.ceil(need / SRCSET_WIDTH_STEP) * SRCSET_WIDTH_STEP;
  return sourcePx !== undefined && sourcePx > 0 ? Math.min(step, sourcePx) : step;
}

/** A transform in an Astro build's name: a second hash after the first (name.HASH_HASH2.ext). A plain original has one hash. */
const ASTRO_TRANSFORM = /\/_astro\/[^/]+\.[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]+\.(?:avif|webp|png|jpe?g|gif|svg)$/i;
/** A width, size, resize or format query: the URL asks a service for a derivative. */
const DERIVATIVE_QUERY = /[?&](?:w|width|h|height|resize|fit|q|quality|dpr|format|f)=/i;
/** The path of an image transform service (Astro dev, next/image, Cloudflare, ImageKit-style IPX, Cloudinary). */
const DERIVATIVE_PATH = /\/(?:_image|_next\/image|cdn-cgi\/image|_ipx|image\/upload)(?:\/|$)/i;

/**
 * Whether a served image URL is a derivative of a source file, so its own pixels are not the original's: a transform query, a
 * transform path, an Astro transform name, or a loader whose original is known (`hasOriginal`). An unmarked URL is an original.
 */
export function isDerivativeUrl(src: string, pageUrl: string, hasOriginal: boolean): boolean {
  if (hasOriginal) return true;
  let url: URL;
  try {
    url = new URL(src, pageUrl);
  } catch {
    return false;
  }
  return DERIVATIVE_QUERY.test(url.search) || DERIVATIVE_PATH.test(url.pathname) || ASTRO_TRANSFORM.test(url.pathname);
}

/** The source width an Astro dev image's href says it was made from (`origWidth`), or undefined. */
export function origWidthOf(src: string, pageUrl: string): number | undefined {
  try {
    const value = new URL(src, pageUrl).searchParams.get("origWidth");
    const n = value === null ? Number.NaN : Number(value);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The widths the variants of a plain image (no srcset today) need: each device-pixel need rounded up to SRCSET_WIDTH_STEP
 * and capped at the file's own width. More than SRCSET_MAX_WIDTHS are merged by joining the closest pair and keeping the
 * larger, so every need is still covered by a file at least as wide. Sorted ascending; empty when no need is known.
 */
export function srcsetWidthsOf(needs: number[], sourcePx: number | undefined): number[] {
  const widths = [...new Set(needs.filter((n) => n > 0).map((n) => plainVariantNeed(n, sourcePx)))].sort((a, b) => a - b);
  while (widths.length > SRCSET_MAX_WIDTHS) {
    let at = 0;
    for (let i = 1; i < widths.length - 1; i++) if (widths[i + 1] - widths[i] < widths[at + 1] - widths[at]) at = i;
    widths.splice(at, 1);
  }
  return widths;
}

/**
 * The exponent that turns a width ratio into a byte ratio for a file re-served wider (an upscale no measured file shows). Bytes
 * grow a little less than the pixel count (exponent 2): on rc5, the starlight avatars went x2.19 in bytes for x1.56 in width
 * (exponent 1.76), and the astro-bloomfolio photo x2.36 for x1.98 (1.25). 1.5 is the midpoint: about 20% either way.
 */
export const UPSCALE_BYTES_EXPONENT = 1.5;

/**
 * Without a known source width, an estimated upscale is capped at this multiple of the served width (Fable review 3): a
 * 3x-wider file is already far beyond what the exponent was calibrated on.
 */
export const UPSCALE_MAX_RATIO = 3;

/**
 * The bytes a file would have at a wider width, estimated from its own bytes (see UPSCALE_BYTES_EXPONENT). The target is capped at the
 * source's width when it is known (no file is wider than its source), otherwise at UPSCALE_MAX_RATIO times the served width. Unchanged
 * when the capped target is not wider than the file, or the inputs are not positive. The result is always an estimate.
 */
export function upscaledBytesOf(bytes: number, fromWidth: number, toWidth: number, sourceWidth?: number): number {
  if (!(bytes > 0) || !(fromWidth > 0)) return bytes;
  const cap = sourceWidth !== undefined && sourceWidth > 0 ? sourceWidth : UPSCALE_MAX_RATIO * fromWidth;
  const target = Math.min(toWidth, cap);
  if (!(target > fromWidth)) return bytes;
  return Math.round(bytes * Math.pow(target / fromWidth, UPSCALE_BYTES_EXPONENT));
}

/**
 * The sharpness growth of a plain image (no srcset today) under the variant widths the fix proposes: the file the browser would pick
 * is the smallest proposed width at or above the wanted device pixels (the largest when none reaches it). A wider pick adds its
 * estimated bytes over the file served; a narrower or equal pick adds nothing (its saving is a resize, est.).
 */
export function plainGrowthOf(bytes: number, servedWidth: number, wanted: number, widths: number[], sourceWidth?: number): number {
  if (widths.length === 0) return 0;
  const picked = widths.find((w) => w >= wanted) ?? widths[widths.length - 1];
  if (!(picked > servedWidth)) return 0;
  return Math.max(0, upscaledBytesOf(bytes, servedWidth, picked, sourceWidth) - bytes);
}

/** The served file is undersized: its pixels are below 0.9 x need, and a larger candidate exists. */
export function isUndersized(servedWidth: number, needed: number, largest: number): boolean {
  return servedWidth < UNDERSIZED_RATIO * needed && servedWidth < largest;
}

// ---------------------------------------------------------------------------------------------------------------------
// The CSS width a sizes value gives: px, vw, unitless numbers, + - * /, parentheses, calc, min, max and clamp.
// ---------------------------------------------------------------------------------------------------------------------

const TOKEN_RE = /\s*(\d+(?:\.\d+)?(?:px|vw)?|[A-Za-z]+|[()+*/,-])/y;

/**
 * The px width a sizes slot (one value, no media condition) gives at `viewportWidth`. Undefined when the text is not a value
 * this evaluator reads: such a proposal cannot be checked, so it is not emitted.
 */
export function evalSizesSlot(value: string, viewportWidth: number): number | undefined {
  const tokens: string[] = [];
  TOKEN_RE.lastIndex = 0;
  let at = 0;
  const text = value.trim();
  while (at < text.length) {
    TOKEN_RE.lastIndex = at;
    const m = TOKEN_RE.exec(text);
    if (!m) return undefined;
    tokens.push(m[1]);
    at = TOKEN_RE.lastIndex;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = (t?: string) => {
    const got = tokens[pos++];
    return t === undefined || got === t ? got : undefined;
  };
  // A number is px already, or a unitless factor; vw is converted with the viewport width.
  const unitValue = (t: string): number | undefined => {
    const n = /^(\d+(?:\.\d+)?)(px|vw)?$/.exec(t);
    if (!n) return undefined;
    const x = Number(n[1]);
    return n[2] === "vw" ? (x / 100) * viewportWidth : x;
  };
  const fail = Symbol("fail");
  const primary = (): number => {
    const t = eat();
    if (t === undefined) throw fail;
    if (t === "(") {
      const v = sum();
      if (eat(")") === undefined) throw fail;
      return v;
    }
    if (t === "-") return -primary();
    if (/^[A-Za-z]+$/.test(t)) {
      if (eat("(") === undefined) throw fail;
      const args = [sum()];
      while (peek() === ",") {
        eat(",");
        args.push(sum());
      }
      if (eat(")") === undefined) throw fail;
      if (t === "calc" && args.length === 1) return args[0];
      if (t === "min") return Math.min(...args);
      if (t === "max") return Math.max(...args);
      if (t === "clamp" && args.length === 3) return Math.max(args[0], Math.min(args[1], args[2]));
      throw fail;
    }
    const v = unitValue(t);
    if (v === undefined) throw fail;
    return v;
  };
  const product = (): number => {
    let v = primary();
    while (peek() === "*" || peek() === "/") {
      const op = eat();
      const r = primary();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  function sum(): number {
    let v = product();
    while (peek() === "+" || peek() === "-") {
      const op = eat();
      const r = product();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const result = sum();
    if (pos !== tokens.length || !Number.isFinite(result)) return undefined;
    return Math.max(0, result);
  } catch (err) {
    if (err === fail) return undefined;
    throw err;
  }
}

/** The slot a whole sizes attribute gives at `viewportWidth`: the first media branch that holds, then its value. */
export function sizesPxAt(sizes: string, viewportWidth: number): number | undefined {
  const branch = sizesBranchAt(sizes, viewportWidth);
  return branch === undefined ? undefined : evalSizesSlot(branch.value, viewportWidth);
}

/** One measured viewport of an element: what the proposal is checked against. */
export interface ProposalPoint {
  viewport: string;
  viewportWidth: number;
  dpr: number;
  /** The rendered CSS width on the measured server at this viewport. */
  renderedWidth: number;
  /** The element's srcset (the same candidates at every viewport of one URL). */
  srcset: string;
}

/**
 * The first measured viewport where the proposed sizes make the browser load an undersized file, as text. Undefined when no
 * measured viewport is undersized. A viewport where the value cannot be evaluated counts as undersized: an unproven
 * proposal is not a saving.
 */
export function undersizedProposal(
  sizes: string,
  points: ProposalPoint[],
  parse: (srcset: string) => Candidate[],
): string | undefined {
  for (const p of points) {
    if (!(p.renderedWidth >= 1)) continue;
    const candidates = parse(p.srcset);
    if (candidates.length === 0) continue;
    const slot = sizesPxAt(sizes, p.viewportWidth);
    if (slot === undefined) return `${p.viewport} (${p.viewportWidth} px): the proposed sizes cannot be evaluated there`;
    const largest = Math.max(...candidates.map((c) => c.width));
    const needed = neededWidth(p.renderedWidth, p.dpr, largest);
    const served = rightCandidate(candidates, Math.ceil(slot * p.dpr));
    if (isUndersized(served.width, needed, largest)) {
      return `${p.viewport} (${p.viewportWidth} px, dpr ${p.dpr}): the proposed sizes load ${served.width}w, below the ${needed} px needed`;
    }
  }
  return undefined;
}

/** A <picture>'s <source> element as the observer reads it: its media type and srcset. */
export interface PictureSource {
  type: string;
  srcset: string;
  /** The source's media condition (art direction: a different image per viewport), empty when it has none. */
  media?: string;
}

/**
 * The srcset candidates the browser chooses from for the file it serves. A <picture> hands the choice to a <source> (an AVIF
 * source beside a JPEG <img>): the candidates of the first source whose srcset holds the served file, else the img's own srcset.
 * The sharpness estimate reads the file the browser would get at a wider width, so it must come from the same source, not the
 * JPEG fallback (a JPEG and an AVIF of one width differ by a third or more in bytes).
 */
export function servedCandidatesOf(img: { currentSrc: string; srcset: string; sources?: PictureSource[] }, pageUrl: string): Candidate[] {
  return parseSrcset(servedSrcsetOf(img, pageUrl), pageUrl);
}

/**
 * The srcset text the browser chooses from for the served file (see servedCandidatesOf): the <source> that holds the served file,
 * else the img's own srcset (the fallback the browser served). Empty when that has no candidates.
 */
export function servedSrcsetOf(img: { currentSrc: string; srcset: string; sources?: PictureSource[] }, pageUrl: string): string {
  const sources = (img.sources ?? []).filter((s) => s.srcset.trim() !== "");
  const served = img.currentSrc;
  if (served !== "") {
    const holding = sources.find((source) => parseSrcset(source.srcset, pageUrl).some((c) => c.url === served));
    if (holding !== undefined) return holding.srcset;
  }
  // The served file is in no source: it is the <img>'s own fallback, and its candidates are the img's own (no other source's).
  return img.srcset;
}

/**
 * Every candidate the browser could choose from for this image: its own srcset and the srcset of each <source> of its picture,
 * joined into one srcset text. A width check over these never misses a larger source the picture offers.
 */
export function allSrcsetOf(img: { srcset: string; sources?: PictureSource[] }): string {
  return [img.srcset, ...(img.sources ?? []).map((s) => s.srcset)].filter((t) => t.trim() !== "").join(", ");
}

/**
 * The candidates a size proposal is checked against: the img's own srcset and the sources WITHOUT a media condition. An
 * art-directed source (`<source media>`) shows a different picture at its viewports, so its candidates are not the same image's
 * widths and do not judge a sizes value (val3 review 8).
 */
export function sizeCheckSrcsetOf(img: { srcset: string; sources?: PictureSource[] }): string {
  return [img.srcset, ...(img.sources ?? []).filter((s) => (s.media ?? "").trim() === "").map((s) => s.srcset)].filter((t) => t.trim() !== "").join(", ");
}

/**
 * Which parts of a hint's change a URL already carries, read separately (Fable review 3 on f6c1929): `resize` when its w parameter is the
 * largest need over the viewports (no single width is left to resize to), `format` when its format parameter is the best format. A URL
 * that carries only one part keeps the other part's saving.
 */
export interface CarriedParts {
  resize: boolean;
  format: boolean;
}

export function urlCarriedParts(src: string, loader: string, width: number | undefined, best: string | undefined): CarriedParts {
  const none: CarriedParts = { resize: false, format: false };
  if (urlParamsOf(loader, src) !== "params") return none;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return none;
  }
  const w = Number(url.searchParams.get("w"));
  const format = url.searchParams.get("fm") ?? url.searchParams.get("format");
  return {
    resize: width !== undefined && width > 0 && w > 0 && Math.round(width) === w,
    format: best === undefined || format === best,
  };
}

/**
 * How a URL takes a width on request: a named adapter (Cloudinary, imgix, Unsplash and the like) or a width/format parameter in the URL
 * ("params"), or Cloudinary's path syntax ("cloudinary"). Undefined for a plain file on a host, which can only be re-made, not re-requested.
 */
export function urlParamsOf(loader: string, src: string): "cloudinary" | "params" | undefined {
  if (loader === "cloudinary") return "cloudinary";
  const named = loader !== "" && loader !== "plain-img" && loader !== "generic" && loader !== "unknown" && !loader.startsWith("cdn:");
  if (named) return "params";
  return /[?&](w|width|h|fm|format|auto|f|q)=/.test(src) ? "params" : undefined;
}

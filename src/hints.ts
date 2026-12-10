// `imgtune hints <scan.json>`: a compact batch of the per-image fix records of one scanned page, for an AI agent to work
// through. Sorted by the bytes a fix saves; each hint is a few short lines so ten of them fit in a small context.

import { urlParamsOf } from "./candidates.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { hasFix, OWNER_PLACEHOLDERS, type HiddenAction, type HiddenFix, type ImageRecord } from "./images.js";
import { safeText } from "./text.js";
import type { PageResult } from "./remote.js";
import type { HiddenPage } from "./images.js";
import { cleanLocate, resolvedCountOf } from "./locate-join.js";
import type { OwnerSource } from "./locate.js";
import { DEFAULT_VIEWPORTS } from "./config.js";
import { fitSizes, maxPerWidth, type SizePoint } from "./group-sizes.js";
import { srcsetWidthLabel, srcsetWidthsOf } from "./candidates.js";
import { MAX_MAX_QUALITIES, MIN_MAX_QUALITIES, planQualityCap, qualitiesLine, type QualityCapPlan } from "./qualities-cap.js";
import type { CandidateResult, MediaCodec } from "./media-encode.js";
import { reasonText, type WidthPlan } from "./media-model.js";
import { NEVER_SHOWN, THIRD_PARTY_BLOCKED } from "./media-phase.js";
import type { AnimatedFix, VideoRecord } from "./video-analysis.js";
import { resourceLinesOf } from "./resources/report.js";
import { VECTOR_BAR, VECTOR_LOOKS_MIN_BYTES, type VectorFix } from "./vector-art.js";
import { perViewBytesOf } from "./vector-phase.js";
import { isFirstParty } from "./third-party.js";

export const DEFAULT_HINT_LIMIT = 10;

export interface HintsArgs {
  /** The scan files, one per page. Call sites are grouped across all of them (a shared component is one call site). */
  files: string[];
  /** The first file (kept for the single-file reader). */
  file: string;
  page?: string;
  component?: string;
  limit: number;
  /** True when --limit was passed. JSON output is unlimited without it; text output keeps DEFAULT_HINT_LIMIT. */
  limitGiven: boolean;
  offset: number;
  minKb?: number;
  format: "text" | "json";
  /** One hint per image instead of one entry per file:line (the default groups them). */
  flat: boolean;
  /** The framework's allowed quality values (Next: images.qualities). Targets are snapped up to one of them. */
  qualities?: number[];
  /** `--top N`: the N call sites that save the most per view, one line each (no batch, no offset). */
  top?: number;
  /** `--max-qualities N`: the most values the next/image `images.qualities` list may have (1 to 4; default 2). */
  maxQualities?: number;
}

/** The vector check of one image, as a hint: the record's fix.vector, and its served bytes per view. */
export interface VectorHint extends VectorFix {
  servedPerView: number;
}

/** One hint: an image record reduced to what an agent needs to make the fix. */
export interface Hint {
  id: string;
  page: string;
  /** The resize bytes are a local estimate (an unreadable srcset candidate): printed est. (see ImageFix.resizeEst). */
  resizeEst?: true;
  /** Component names, nearest first, and the source file and line when they resolved. */
  component: string[];
  file?: string;
  line?: number;
  /** The source check (see LocatorKind): `owner` means the file:line is the call site of the component that renders the image. */
  kind?: string;
  /** False unless the source line was read from a local project and renders an image: printed as unverified. */
  verified?: boolean;
  testid?: string;
  alt?: string;
  classes?: string;
  /** Where to look for the element in the project when no file resolved (see SearchHints). */
  find?: { component: string; glob: string };
  /** A CSS background layer: there is no sizes attribute, so the fix is a file at the width, or image-set(). */
  background?: true;
  /**
   * A plain image with no srcset (see isPlainNoSrcset): serve variants at these device-pixel widths and add a srcset and a
   * sizes. `largest` is the largest device px any viewport needs; `sizes` is the measured value, when one passed the check.
   */
  srcset?: {
    widths: number[];
    largest: number;
    sizes?: string;
    /** The source's width (device px), when it is known. The variants stop at it. */
    source?: number;
    /** The width of the file the browser gets (device px), when it was decoded. */
    served?: number;
    /** The largest device px the layout wants (whole), and the DPR of the viewport that wants it. */
    display?: number;
    displayDpr?: number;
  };
  /** How the file:line was found (see ImageLocator.via). */
  via?: string;
  /** The project owner chain above the element, nearest first; its first entry is file:line (see ImageLocator.ownerChain). */
  ownerChain?: OwnerSource[];
  /** The rendered width range over the viewports the image was measured at, in CSS px. */
  rendered?: { min: number; max: number };
  /** The element's width attribute (absolute px) when it has one: the base of Astro's densities (astro-docs-rc8 1). */
  attrWidth?: number;
  /** Each measured viewport's width and the rendered width of the image there (the points a group's sizes is fitted to). */
  measured?: SizePoint[];
  selector: string;
  sizes: { current?: string; proposed?: string; basis?: string };
  /** The resolved sizes slot at the reference viewport (see sizesSlotOf): CSS px, DPR, and the device px it gives. */
  sizesSlot?: { viewport: string; cssPx: number; dpr: number; devicePx: number; wantedPx?: number };
  /** The largest file is below the need at some viewport: the largest file, and the most device px the display needs. */
  belowNeed?: { largestPx: number; wantedPx: number; dpr: number; viewport: string };
  width?: number;
  quality?: {
    current: number;
    target?: number;
    samples: number;
    group: string;
    /** The target before the images.qualities cap moved it up (see qualities-cap.ts). Set with `approx`. */
    cappedFrom?: number;
    /** The saving is scaled to the capped target, not estimated there. */
    approx?: true;
    /** The target before it was snapped up to an allowed quality (--qualities). */
    snapFrom?: number;
    /** The allowed qualities the target was snapped to. */
    allowed?: number[];
    /** The snap left the quality saving unknown: it was estimated at the unsnapped target, so it is not counted. */
    void?: boolean;
  };
  format?: { current?: string; best?: string };
  /**
   * The lossless AVIF target (ImageFix.avif): the AVIF quality the format change is scored at. It is not a quality of the served
   * format, so it is never snapped to --qualities nor capped by images.qualities, and it is not in the quality target.
   */
  avif?: { quality: number; group: string; samples: number };
  /** `saved` = sizes + resize + quality (see ImageFix.bytes). `resize` is set only for a plain image with no srcset. */
  /** `notShown`: the bytes a loaded-but-not-shown element spends per view. Not a saving (the lazy or removal fix is not measured). */
  bytes: { saved: number; addedForSharpness: number; sizes?: number; quality?: number; resize?: number; notShown?: number; served?: number };
  /** Set when the file is already well compressed and kept as is (ImageFix.keep): no format or quality change is proposed. */
  keep?: "well-compressed";
  /** The largest device px any viewport needs, for a URL whose width parameter is the target (see makeFileLine). */
  urlWidthPx?: number;
  /** A larger variant's bytes per view, an estimate, for a below-need image with no wider real file: shown, never counted. */
  belowNeedAdds?: number;
  /** The source file's width, when known, with or without a srcset: the below-need line names the source as the limit from it. */
  sourcePx?: number;
  /** "approx": the sharpness bytes are an upscale estimate (the wider file was not measured). Printed as "est.". */
  sharpnessApprox?: true;
  /** For a text-search location: "sizes" when the sizes attribute found the line, "name" for a URL, asset or rendition (see textSearchLine). */
  textVia?: "sizes" | "name";
  /** The element is the page's largest contentful paint at some viewport (`lcpViewports`): sorted first (see lcp.ts). */
  lcp?: true;
  lcpViewports?: string[];
  /** The `sizes="auto, <proposed>"` alternative: a lazy image whose only fix is its sizes (never an LCP or eager image). */
  sizesAuto?: string;
  /** The CDN's auto quality: "quality handled by <loader> (q_auto)", or the explicit quality the CDN leaves out. */
  qualityNote?: string;
  /** The CDN negotiates the format of a jpeg or png: no format change is proposed. */
  formatNote?: string;
  /** The framework whose component builds the variant files, from the loader or the file (see makeFileLine). */
  framework?: "next" | "astro";
  /**
   * The image's URL already resizes or converts on request (a named adapter, or a width or format parameter in the URL): the variant
   * is a URL parameter to change, not a file to make (see makeFileLine). `cloudinary` names its own transformation syntax.
   */
  urlParams?: "cloudinary" | "params";
  /**
   * The browser loaded the file but the element is not shown at some viewports (see HiddenFix). Its bytes are not in the
   * saving (bytes.saved counts the shown viewports' fixes only).
   */
  hidden?: HiddenFix;
  /** A third-party image with no width parameter: the host serves the variants (see ImageFix.vendor). Not a saving of the repo. */
  vendor?: { host: string; saved: number };
  /** An animated image (GIF, animated WebP or APNG): its animation and encode candidates (see video-analysis.ts). */
  animated?: AnimatedFix;
  /** The image's served URL, named by the animated hint's fallback. Set with `animated`. */
  src?: string;
  /**
   * The vector check of a flat image (see vector-art.ts): a passing SVG is the lead, and a flat image that was not traced
   * gets one note. `servedPerView` is the image's served bytes per view, the figure the SVG is compared with.
   */
  vector?: VectorHint;
  rung: string;
  notes: string[];
}

const usage =
  "usage: imgtune hints <scan.json> [<scan.json> ...] [--page <text>] [--component <name>] [--limit N] [--offset N] [--min-kb N] [--format text|json] [--flat] [--qualities 75,85,100] [--max-qualities N]";

function nonNegativeInteger(name: string, text: string): number {
  if (!/^\d+$/.test(text)) throw new Error(`${name} needs a whole number, not ${safeText(text)}`);
  return Number(text);
}

const OPTIONS: readonly string[] = ["--page", "--component", "--limit", "--offset", "--min-kb", "--format", "--qualities", "--top", "--max-qualities"];

/** A list of allowed quality values: whole numbers 1 to 100, separated by commas. Sorted, without repeats. */
export function parseQualities(text: string): number[] {
  const values = text.split(",").map((v) => v.trim());
  if (values.some((v) => !/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > 100)) {
    throw new Error(`--qualities needs a list of qualities from 1 to 100, like 75,85,100, not ${safeText(text)}`);
  }
  return [...new Set(values.map(Number))].sort((a, b) => a - b);
}

/**
 * The allowed quality a target is raised to: the smallest allowed value that is not below it. A target above every
 * allowed value gets the largest (the framework cannot go higher).
 */
export function snapUp(target: number, allowed: number[]): number {
  const sorted = [...allowed].sort((a, b) => a - b);
  return sorted.find((q) => q >= target) ?? sorted[sorted.length - 1];
}

/** The arguments after `hints`: one scan JSON file and the filters. Throws with the message the CLI prints. */
export function parseHintsArgs(argv: string[]): HintsArgs {
  const args: HintsArgs = { files: [], file: "", limit: DEFAULT_HINT_LIMIT, limitGiven: false, offset: 0, format: "text", flat: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      args.files.push(arg);
      continue;
    }
    if (arg === "--flat") {
      args.flat = true;
      continue;
    }
    if (!OPTIONS.includes(arg)) throw new Error(`Unknown option ${safeText(arg)} (${usage})`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
    i++;
    if (arg === "--page") args.page = value;
    else if (arg === "--component") args.component = value;
    else if (arg === "--limit") {
      args.limit = nonNegativeInteger(arg, value);
      args.limitGiven = true;
      if (args.limit === 0) throw new Error("--limit needs a number of at least 1");
    } else if (arg === "--offset") args.offset = nonNegativeInteger(arg, value);
    else if (arg === "--min-kb") {
      if (!/^\d+(\.\d+)?$/.test(value)) throw new Error(`--min-kb needs a number, not ${safeText(value)}`);
      args.minKb = Number(value);
    } else if (arg === "--qualities") {
      args.qualities = parseQualities(value);
    } else if (arg === "--top") {
      args.top = nonNegativeInteger(arg, value);
      if (args.top === 0) throw new Error("--top needs a number of at least 1");
    } else if (arg === "--max-qualities") {
      if (!/^\d+$/.test(value) || Number(value) < MIN_MAX_QUALITIES || Number(value) > MAX_MAX_QUALITIES) {
        throw new Error(`--max-qualities needs a whole number from ${MIN_MAX_QUALITIES} to ${MAX_MAX_QUALITIES}, not ${safeText(value)}`);
      }
      args.maxQualities = Number(value);
    } else if (arg === "--format") {
      if (value !== "text" && value !== "json") throw new Error(`--format is text or json, not ${safeText(value)}`);
      args.format = value;
    }
  }
  if (args.files.length === 0) throw new Error(usage);
  args.file = args.files[0];
  return args;
}

/**
 * The hints of one page: its image records that have a fix, as hints. `plan` is the site's images.qualities cap (see
 * planQualityCap); it applies only when no --qualities list was given (that list is the framework's own).
 */
export function hintsOf(result: PageResult, qualities?: number[], plan?: QualityCapPlan): Hint[] {
  // An animated image is a hint even without a sizes or byte saving: its saving is an encode (see animatedLines). So is a
  // loaded-but-not-shown image: its bytes are the fix's (see hiddenLines).
  return (result.images ?? []).filter((record) => hasFix(record) || record.fix.animated !== undefined || vectorHinted(record) || record.hidden !== undefined).map((record) => {
    const served = record.current.format;
    const rawTarget = served !== undefined ? record.fix.quality?.perFormat[served] : undefined;
    // With the framework's allowed qualities, the target goes up to one of them. The quality saving was estimated at the
    // raw target, so after a snap it is not counted, and the hint says so.
    const snapped = rawTarget !== undefined && qualities !== undefined ? snapUp(rawTarget, qualities) : undefined;
    const snapFrom = snapped !== undefined && snapped !== rawTarget ? rawTarget : undefined;
    // The cap moves the target up to a listed value; its quality saving is scaled to that value (approx).
    const capped = qualities === undefined ? plan?.byRecord.get(record.id) : undefined;
    const target = snapped ?? capped?.to ?? rawTarget;
    const hint: Hint = {
      id: record.id,
      page: record.page,
      // A placeholder name (the app's fallback component) says nothing: it is not printed as the component.
      component: record.locator.component.filter((c) => !OWNER_PLACEHOLDERS.has(c)),
      selector: record.locator.selector,
      sizes: { current: record.current.sizes, proposed: record.fix.sizes?.value, basis: record.fix.sizes?.basis },
      // A raise (the list has no lower value for this usage) adds bytes: its quality saving is then none, not negative.
      bytes:
        capped !== undefined
          ? { ...record.fix.bytes, saved: (record.fix.bytes.sizes ?? 0) + (record.fix.bytes.resize ?? 0) + Math.max(0, capped.saved), quality: Math.max(0, capped.saved) }
          : { ...record.fix.bytes },
      rung: record.evidence.rung,
      notes: record.evidence.notes,
    };
    if (record.fix.sharpnessApprox === true) hint.sharpnessApprox = true;
    if (record.fix.sourcePx !== undefined) hint.sourcePx = record.fix.sourcePx;
    if (record.fix.belowNeedAdds !== undefined) hint.belowNeedAdds = record.fix.belowNeedAdds;
    const lcpViewports = record.lcpViewports ?? [];
    if (lcpViewports.length > 0) {
      hint.lcp = true;
      hint.lcpViewports = lcpViewports;
    }
    // A lazy image's sizes can be "auto" (Chrome, Edge, Firefox 150+; the proposed value elsewhere). Only for an image whose
    // only fix is its sizes: the quality saving and the format change are both none. Never for an eager or LCP image.
    const sizesOnly = (hint.bytes.quality ?? 0) <= 0 && (record.fix.format === undefined || record.fix.format === served);
    if (record.lazy === true && lcpViewports.length === 0 && hint.sizes.proposed !== undefined && record.fix.width === undefined && sizesOnly) {
      hint.sizesAuto = `auto, ${hint.sizes.proposed}`;
    }
    if (record.fix.formatHandled === true) hint.formatNote = `format handled by ${record.locator.loader} (f_auto)`;
    if (record.locator.textVia !== undefined) hint.textVia = record.locator.textVia;
    if (record.locator.file !== undefined) {
      hint.file = record.locator.file;
      hint.line = record.locator.line;
      hint.verified = record.locator.verified;
    }
    if (record.locator.kind !== undefined) hint.kind = record.locator.kind;
    if (record.kind === "css-background") hint.background = true;
    if (record.locator.via !== undefined) hint.via = record.locator.via;
    if (record.locator.ownerChain !== undefined) hint.ownerChain = record.locator.ownerChain;
    if (record.locator.testid !== undefined) hint.testid = record.locator.testid;
    if (record.locator.alt !== undefined) hint.alt = record.locator.alt;
    if (record.locator.classes) hint.classes = record.locator.classes;
    const search = record.locator.searchHints;
    if (record.locator.file === undefined && search?.component !== undefined && search.glob !== undefined) {
      hint.find = { component: search.component, glob: search.glob };
    }
    const widths = record.perViewport.map((p) => p.renderedCssPx).filter((w) => w > 0);
    if (widths.length > 0) hint.rendered = { min: Math.min(...widths), max: Math.max(...widths) };
    const measured = record.perViewport.flatMap((p): SizePoint[] => {
      const width = DEFAULT_VIEWPORTS.find((v) => v.name === p.viewport)?.width;
      return width !== undefined && p.renderedCssPx > 0 ? [{ width, rendered: p.renderedCssPx }] : [];
    });
    if (measured.length > 0) hint.measured = measured;
    if (record.fix.width !== undefined) hint.width = record.fix.width;
    if (record.current.attrWidth !== undefined) hint.attrWidth = record.current.attrWidth;
    const slot = sizesSlotOf(record);
    if (slot !== undefined) hint.sizesSlot = slot;
    const below = belowNeedOfRecord(record);
    if (below !== undefined) hint.belowNeed = below;
    if (record.fix.srcset !== undefined) hint.srcset = { ...record.fix.srcset };
    if (record.fix.vendor !== undefined) hint.vendor = { ...record.fix.vendor };
    if ((record.locator.loader ?? "").startsWith("next")) hint.framework = "next";
    else if (hint.file?.endsWith(".astro")) hint.framework = "astro";
    const urlParams = urlParamsOf(record.locator.loader ?? "", record.current.src ?? "");
    if (urlParams !== undefined) {
      hint.urlParams = urlParams;
      // The URL's own width parameter is the target's: the largest need over the viewports (not the reference viewport's), in device px.
      // The URL's height, when it has one, scales with it (makeFileLine).
      const needs = record.perViewport.map((p) => p.wantedPx ?? p.neededPx).filter((n) => n > 0);
      if (needs.length > 0) hint.urlWidthPx = Math.max(...needs);
      hint.src = record.current.src;
    }
    const cdn = record.fix.cdnQuality;
    if (cdn !== undefined) {
      hint.qualityNote = cdn.handled
        ? `quality handled by ${record.locator.loader} (q_auto)`
        : `${record.locator.loader}: q_auto leaves ${kb(cdn.saved)} per view; an explicit q_${target ?? "<N>"} passes SSIMULACRA2`;
    }
    // The cap leaves the usage at its current quality or raises it: no target to print (its saving is none).
    const current = record.current.quality;
    const capKept = capped !== undefined && current !== undefined && capped.to >= current && capped.from < current;
    if (capKept && capped !== undefined && current !== undefined) {
      hint.qualityNote =
        capped.to > current
          ? `quality raised to ${capped.to} by images.qualities: adds bytes, not counted`
          : `quality kept at ${current}: no listed value from ${capped.from} to ${current}`;
    }
    // A CDN-handled quality has no target to print: its saving is not counted.
    if (record.fix.quality !== undefined && current !== undefined && cdn?.handled !== true && !capKept) {
      const quality: NonNullable<Hint["quality"]> = {
        current,
        target,
        samples: record.fix.quality.samples,
        group: record.fix.quality.group,
      };
      if (capped !== undefined && rawTarget !== undefined && capped.to !== rawTarget) {
        quality.cappedFrom = rawTarget;
        quality.approx = true;
      }
      if (qualities !== undefined) quality.allowed = [...new Set(qualities)].sort((a, b) => a - b);
      if (snapFrom !== undefined) {
        quality.snapFrom = snapFrom;
        quality.void = true;
        if (hint.bytes.sizes !== undefined) hint.bytes = { ...hint.bytes, saved: hint.bytes.sizes + (hint.bytes.resize ?? 0), quality: 0 };
      }
      hint.quality = quality;
    }
    if (record.fix.format !== undefined || served !== undefined) hint.format = { current: served, best: record.fix.format };
    if (record.fix.avif !== undefined && record.fix.format === "avif") hint.avif = { ...record.fix.avif };
    if (record.fix.vector !== undefined) hint.vector = { ...record.fix.vector, servedPerView: Math.round(perViewBytesOf(record)) };
    if (record.fix.keep !== undefined) hint.keep = record.fix.keep;
    if (record.fix.resizeEst === true) hint.resizeEst = true;
    if (record.hidden !== undefined) {
      hint.hidden = record.hidden;
      // The loaded-but-not-shown bytes, kept out of `saved` and printed as "not in the saving": the JSON carries them too.
      hint.bytes = { ...hint.bytes, notShown: record.hidden.perViewBytes };
    }
    if (record.fix.animated !== undefined) {
      hint.animated = record.fix.animated;
      if (record.current.src !== undefined) hint.src = record.current.src;
      // The animated saving is the encode's alone (est.): the target is encoded at the needed width, so perViewBytes less the
      // target's bytes already holds the width change. Adding the record's sizes part would count it twice. A real sizes
      // proposal is still printed as information (renderHint), but it adds nothing to the saving.
      const encoded = animatedSavingOf(record.fix.animated);
      // The loaded-but-not-shown bytes (notShown) are not the encode's saving, but they stay in the JSON (val3 review 10).
      hint.bytes = { saved: encoded, addedForSharpness: record.fix.bytes.addedForSharpness, quality: encoded, ...(hint.bytes.notShown !== undefined ? { notShown: hint.bytes.notShown } : {}) };
    }
    return hint;
  });
}

/**
 * An image gets a vector hint when its SVG passed the check (a claim), or when it is flat, was not traced to a passing SVG,
 * and is big enough to matter (an informational note with no byte claim).
 */
export function vectorHinted(record: ImageRecord): boolean {
  const vector = record.fix.vector;
  if (vector === undefined) return false;
  if (vector.passed === true || vector.notChecked === "time limit") return true;
  return perViewBytesOf(record) >= VECTOR_LOOKS_MIN_BYTES;
}

/** The vector check's lines of a hint: the SVG that passed, or the note on a flat image with no passing SVG. */
export function vectorLines(vector: VectorHint): string[] {
  if (vector.passed === true && vector.svgBytes !== undefined && vector.score !== undefined) {
    const traced = vector.tracedFile !== undefined ? `, traced one: ${safeText(vector.tracedFile)}` : "";
    return [
      `   vector art: serve SVG, ~${kb1(vector.svgBytes)} (br) vs ${kb1(vector.servedPerView)} now, sharp at every DPR; fidelity ${Math.round(vector.score)} at half size (bar ${VECTOR_BAR}); prefer your source SVG${traced}`,
    ];
  }
  // A trace that hit the time limit is said on the record, whatever the size (see vectorHinted).
  const timedOut = vector.notChecked === "time limit" ? ["   not traced: time limit"] : [];
  if (vector.servedPerView >= VECTOR_LOOKS_MIN_BYTES) return ["   looks like vector art (flat colors); if a source SVG exists, serve it", ...timedOut];
  return timedOut;
}

/**
 * The one-line summary of a page's loaded-but-not-shown images: the count, bytes per view and the cases, as the text, Markdown
 * and check outputs all print it. Undefined when there are none.
 */
export function hiddenSummaryLine(hidden: HiddenPage | undefined): string | undefined {
  if (hidden === undefined || hidden.images === 0) return undefined;
  const { responsive, lazy, "never-shown-on-load": never } = hidden.cases;
  // The render-on-demand count is named only when there is one, so a run without a clipped carousel reads as before.
  const demand = hidden.cases["render-on-demand"] ?? 0;
  const demandPart = demand > 0 ? `, render on demand ${demand}` : "";
  return `loaded but not shown: ${hidden.images} image(s), ${kb(hidden.bytesPerView)}/view (responsive ${responsive}, lazy ${lazy}${demandPart}, never shown on load ${never}); not in the savings`;
}

/** The hints an argument set asks for: filtered, sorted by bytes saved (largest first), then offset and limited. */
export function selectHints(hints: Hint[], args: Pick<HintsArgs, "page" | "component" | "minKb" | "limit" | "offset">): Hint[] {
  const page = args.page?.toLowerCase();
  const component = args.component?.toLowerCase();
  return hints
    .filter((h) => page === undefined || h.page.toLowerCase().includes(page))
    .filter((h) => {
      if (component === undefined) return true;
      return h.component.some((c) => c.toLowerCase().includes(component)) || (h.file ?? "").toLowerCase().includes(component);
    })
    .filter((h) => args.minKb === undefined || h.bytes.saved >= args.minKb * 1024)
    .sort((a, b) => Number(b.lcp === true) - Number(a.lcp === true) || b.bytes.saved - a.bytes.saved || a.id.localeCompare(b.id))
    .slice(args.offset, args.offset + args.limit);
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;
const kb1 = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;
/**
 * A saving as the hint prints it: whole bytes under 1 KB, whole KB above. Rounding every figure to KB showed 154 B and 224 B as
 * "saves 0 KB/view" (astro-docs-rc5 3).
 */
export const saveKb = (bytes: number): string => (Math.abs(bytes) < 1024 ? `${Math.round(bytes)} B` : kb(bytes));

/** The mark after a hint's file:line: an owner call site, or an unverified source. */
export function locationNote(hint: Hint): string {
  if (hint.via === "text-search") return " (text search)";
  if (hint.kind === "owner") return " (owner call site)";
  return hint.verified === false ? " (unverified)" : "";
}

/** The quality target as printed: "-> 85", or "q82 -> 85 (allowed: 75,85,100)" when the target was snapped to an allowed value. */
export function qualityTarget(quality: NonNullable<Hint["quality"]>): string {
  if (quality.target === undefined) return "";
  if (quality.cappedFrom !== undefined) return ` q${quality.cappedFrom} -> ${quality.target} (capped to the listed qualities, approx)`;
  const allowed = quality.allowed !== undefined ? ` (allowed: ${quality.allowed.join(",")})` : "";
  return quality.snapFrom !== undefined ? ` q${quality.snapFrom} -> ${quality.target}${allowed}` : ` -> ${quality.target}${allowed}`;
}

/**
 * A srcset advice whose layout wants more device px than the KNOWN source has (its display need is above its source width): the
 * variants stop at the source, so they do not cover the need, and the advice says so.
 */
export function isLimitedSrcset(srcset: Hint["srcset"] | undefined): boolean {
  return srcset?.source !== undefined && srcset.display !== undefined && srcset.display > srcset.source;
}

/**
 * A srcset advice with no known source, whose layout wants more device px than the served file has: the advice cannot say what the
 * source holds, so it says the served width and asks for a larger request or more densities.
 */
export function isServedShortSrcset(srcset: Hint["srcset"] | undefined): boolean {
  return srcset?.source === undefined && srcset?.served !== undefined && srcset.display !== undefined && srcset.display > srcset.served;
}

/** The srcset advice of a plain image with no srcset: the variants to serve, and the srcset and sizes to add. */
export function srcsetLineOf(srcset: NonNullable<Hint["srcset"]>, framework?: Hint["framework"], base?: { width: number; rendered: number }): string {
  const candidates = srcset.widths.map((w) => `… ${w}w`).join(", ");
  const sizes = srcset.sizes !== undefined ? safeText(srcset.sizes) : "the rendered CSS width per viewport";
  const head = `srcset: no srcset today; serve variants at ${srcsetWidthLabel(srcset.widths)}`;
  const dpr = srcset.displayDpr !== undefined ? ` at DPR ${srcset.displayDpr}` : "";
  if (isLimitedSrcset(srcset) && srcset.source !== undefined && srcset.display !== undefined) {
    // The layout wants more pixels than the known source has: the variants stop at the source, so they do not cover the need.
    return (
      `${head} and add srcset="${candidates}" sizes="${sizes}"; ` +
      `the source is ${srcset.source} px; the display needs up to ${srcset.display} px${dpr}; a larger source would be sharper ` +
      `(the variants stop at ${srcset.source} px, so they do not cover that need)`
    );
  }
  if (isServedShortSrcset(srcset)) {
    // No known source: the served file is all there is to say, and the variants may need a larger request or more densities.
    return (
      `${head} and add srcset="${candidates}" sizes="${sizes}"; ` +
      `served at ${srcset.served} px, the display needs up to ${srcset.display} px${dpr}: ${morePixelsAdvice(framework, base)}`
    );
  }
  return `${head} (largest needed ${srcset.largest} px) and add srcset="${candidates}" sizes="${sizes}"`;
}

/**
 * The srcset advice of a call site, when every image in it is a plain image with no srcset: the union of their widths (at
 * most the variant limit), the largest need, and the first measured sizes value. Undefined for any other group.
 */
export function groupSrcsetOf(group: { hints: Hint[] }): NonNullable<Hint["srcset"]> | undefined {
  const all = group.hints.flatMap((h) => (h.srcset !== undefined ? [h.srcset] : []));
  if (all.length === 0 || all.length !== group.hints.length) return undefined;
  const widths = srcsetWidthsOf(all.flatMap((s) => s.widths), undefined);
  const sizes = all.find((s) => s.sizes !== undefined)?.sizes;
  // The widest layout of the group keeps its display need, DPR, and the source or served width it was judged against.
  let top: NonNullable<Hint["srcset"]> | undefined;
  for (const s of all) {
    if (s.display !== undefined && (top?.display ?? 0) < s.display) top = s;
  }
  return {
    widths,
    largest: Math.max(...all.map((s) => s.largest)),
    ...(sizes !== undefined ? { sizes } : {}),
    ...(top?.source !== undefined ? { source: top.source } : {}),
    ...(top?.served !== undefined ? { served: top.served } : {}),
    ...(top?.display !== undefined ? { display: top.display, displayDpr: top.displayDpr } : {}),
  };
}

/**
 * The saving of one image or one call site, per view, split into its parts when the scan gave them: "saves 15 KB/view =
 * sizes 12 KB + quality 3 KB". A quality part that a snap voided is printed as void, not as a number.
 */
export function savesText(hint: Hint): string {
  const { saved, sizes, quality, resize } = hint.bytes;
  if (resize !== undefined) {
    // A resize estimate (an unreadable srcset candidate) is marked est. wherever it is printed.
    const resizePart = `resize ${saveKb(resize)}${hint.resizeEst === true ? " est." : ""}`;
    const parts = [sizes !== undefined && sizes > 0 ? `sizes ${saveKb(sizes)}` : undefined, resizePart, (quality ?? 0) > 0 ? `quality ${saveKb(quality ?? 0)}` : undefined];
    return `saves ${saveKb(saved)}/view = ${parts.filter((p): p is string => p !== undefined).join(" + ")}`;
  }
  if (sizes === undefined) return `saves ${saveKb(saved)}/view`;
  const qualityPart = hint.quality?.void === true ? "quality void after snap" : `quality ${saveKb(quality ?? 0)}`;
  return `saves ${saveKb(saved)}/view = sizes ${saveKb(sizes)} + ${qualityPart}`;
}

/** The media condition that splits a responsive twin's viewports: a min-width or max-width at the default widths. */
function twinMediaOf(hidden: HiddenFix): string {
  const hiddenAt = hidden.viewports.map((name) => hidden.widths[name]);
  const shownAt = hidden.shownIn.map((name) => hidden.widths[name]);
  if (hiddenAt.some((w) => !(w > 0)) || shownAt.some((w) => !(w > 0))) return "(min-width: <breakpoint>px)";
  // Shown at the wider viewports: the file goes from the breakpoint up, at the narrowest shown width.
  if (Math.max(...hiddenAt) < Math.min(...shownAt)) return `(min-width: ${Math.min(...shownAt)}px)`;
  // Shown at the narrower viewports: the file goes up to the widest shown width.
  if (Math.min(...hiddenAt) > Math.max(...shownAt)) return `(max-width: ${Math.max(...shownAt)}px)`;
  return "(min-width: <breakpoint>px)";
}

/**
 * The lines of a loaded-but-not-shown image: where it is hidden, its bytes per view (kept apart from the saving), and the fix
 * for its case (see HiddenFix.action). Page-derived viewport names are printed as JSON strings.
 */
/** The hint of a colour-scheme copy (HiddenFix.themeCopy): the copy is loaded and shown only in the other scheme. Never "remove". */
export const THEME_COPY_HINT =
  'loaded but shown only in the other colour scheme. If the theme follows the system setting, serve both through `<picture>` with `media="(prefers-color-scheme: dark)"` so only one loads. If the theme is a class toggle, keep it.';
export const THEME_CLASS_COPY_HINT = "loaded but shown only in the other colour scheme (a class toggle): keep it; informational, not in the totals.";

export function themeCopyLines(hidden: HiddenFix): string[] {
  const text = hidden.themeCopy === "system" ? THEME_COPY_HINT : THEME_CLASS_COPY_HINT;
  const lines = [`   ${text} (${hidden.viewports.join(", ") || "no viewport"}): ${kb(hidden.perViewBytes)}/view`];
  if (hidden.unstable === "unknown") lines.push("   unstable: unknown (not verified: a name on the page did not resolve, or the candidate cap was reached): the reason is the first read's; check it in a browser");
  return lines;
}

export function hiddenLines(hidden: HiddenFix): string[] {
  if (hidden.themeCopy !== undefined) return themeCopyLines(hidden);
  const names = (list: string[]): string => list.map((v) => JSON.stringify(safeText(v))).join(", ");
  const reasons = [
    ...hidden.reasons,
    ...(hidden.inPanel ? ["in a tab panel, a hidden subtree or a closed details"] : []),
    ...(hidden.hover === true ? ["shown on hover"] : []),
    ...(hidden.revealed === true ? ["shown on interaction"] : []),
  ].join(", ");
  const lines = [
    hidden.sharedWith !== undefined
      ? `   loaded but not shown on load: the same file as ${safeText(hidden.sharedWith)} (shared at ${names(hidden.viewports)}); its bytes are counted on that item, not here; not in the saving`
      : `   loaded but not shown on load: ${kb(hidden.perViewBytes)}/view, hidden at ${hidden.viewports.length} of ${hidden.of} viewport(s) (${names(hidden.viewports)}): ${safeText(reasons)}; not in the saving`,
  ];
  if (hidden.unstable === "unknown") lines.push("   unstable: unknown (not verified: a name on the page did not resolve, or the candidate cap was reached): the reason is the first read's; check it in a browser");
  if (hidden.action === "responsive") {
    lines.push(
      `   responsive twin, shown on load at ${names(hidden.shownIn)}: serve one file per viewport. Replace the two elements with <picture><source media="${twinMediaOf(hidden)}" srcset="<the file shown there>"><img …></picture>, or delete the hidden copy if the design does not need it.`,
    );
  } else if (hidden.action === "render-on-demand") {
    // loading="lazy" does not defer this element: it is rendered on demand, and no lazy line is given. Three cases: a clipped element in an
    // overflow:hidden box that is not a scroll container (hedged: a transform or marquee track), a clipped element inside the vertical lazy band
    // (loaded at once), and an element already loading="lazy" that still loaded (its distance, or a component that fetches it first).
    const sideways = hidden.hover !== true && hidden.revealed !== true && !hidden.inPanel;
    // The subject names a carousel only when the clipping box is one (carousel); any other clipped row is "clipped" (FacePile, astro-docs-rc8 4).
    const subject = hidden.carousel === true ? "a carousel slide, marquee item or other clipped element" : "a clipped element";
    // A collapsed box (an accordion or "show more" panel, height 0 or a max-height under overflow hidden) is hidden until it is opened.
    const demand = hidden.carousel === true
      ? "Render the off-screen slides on demand (the carousel's lazy option, or mount each slide when it scrolls into view)."
      : hidden.collapsed === true
        ? "It is hidden until opened: render it when opened, or lazy-load it."
        : "It never scrolls into view while clipped: do not render it, or render it when it is shown.";
    if (!sideways) {
      const what = hidden.hover === true ? "a hover swap" : hidden.revealed === true ? "shown on interaction" : "a tab panel, a hidden subtree or a closed details";
      // loading="lazy" is there and the browser still loads it: inside its distance of a viewport, or fetched by the component before it renders the img
      // (Radix Avatar's new Image() preloads src, which no attribute on the rendered img can defer).
      lines.push(`   ${what} (${names(hidden.viewports)}): already loading="lazy" and still loaded (within the browser's lazy-load distance, or a component that fetches the file before it renders the img, such as Radix Avatar's new Image(), which lazy on the rendered element cannot reach). Render it on activation (when the tab, details, menu or hover opens); do not add lazy again.`);
    } else if (hidden.bandHedged === true) {
      lines.push(
        `   ${subject} (${names(hidden.viewports)}): clipped by an overflow: hidden box that is not a scroll container, where loading="lazy" may not defer it; rendering it on demand does. ${demand}`,
      );
    } else if (hidden.alreadyLazy === true) {
      lines.push(
        `   ${subject} (${names(hidden.viewports)}): already loading="lazy" and still loaded: a clipped element sideways sits in the vertical lazy band, which lazy does not defer. ${demand} Do not add lazy again.`,
      );
    } else {
      lines.push(
        `   ${subject} (${names(hidden.viewports)}): inside the lazy band, where loading="lazy" loads it at once. Render it on demand. ${demand} Do not add loading="lazy".`,
      );
    }
  } else if (hidden.action === "lazy") {
    // The subject is a carousel slide only when the clipping box is one (carousel flag); any other clipped element is "the element".
    const slide = hidden.carousel === true;
    const what = hidden.hover === true ? "a hover swap" : hidden.revealed === true ? "shown on interaction" : hidden.inPanel ? "a tab panel, a hidden subtree or a closed details" : slide ? "a carousel slide or other clipped box" : "a clipped element";
    // A slide clipped sideways is "lazy" only where lazy defers it: below the vertical band, or past the horizontal band of a scroll container
    // (an element inside the band, or already loading="lazy", is "render-on-demand" instead; see hiddenFixCore).
    if (hidden.revealed === true && hidden.hover !== true && !hidden.inPanel) {
      lines.push(`   shown on interaction (${names(hidden.viewports)}): load it on demand (when the menu, dialog, tooltip or popover opens); not on load.`);
    } else if (hidden.hover !== true && hidden.revealed !== true && !hidden.inPanel) {
      const fix = slide
        ? `add loading="lazy" only if the slide is outside the vertical lazy band (lazy does not defer a slide clipped sideways inside it); otherwise render the off-screen slides on demand (the carousel's lazy option, or mount each slide when it scrolls into view).`
        : `add loading="lazy" only if the element is outside the vertical lazy band (lazy does not defer an element clipped sideways inside it); otherwise render it on demand (mount it when it is shown).`;
      lines.push(`   ${what} (${names(hidden.viewports)}): ${fix}`);
    } else {
      lines.push(`   ${what} (${names(hidden.viewports)}): add loading="lazy", or load it on demand (when the tab, details or hover opens).`);
    }
  } else if (hidden.unstable === "unknown") {
    // Not verified (a dark read failed, or a name did not resolve): the element may show in another state, so the advice is to check it,
    // never to remove it (Fable review 9).
    lines.push(
      `   not shown on the first read at any of ${hidden.of} viewport(s), and not verified: check it in a browser before changing it; load it on demand if it is shown.`,
    );
  } else {
    lines.push(
      `   never shown on load at any of ${hidden.of} viewport(s): remove it, or load it on demand (when the menu, modal or hover opens).`,
    );
  }
  return lines;
}

/**
 * The loaded-but-not-shown lines of one video (see HiddenFix): its bytes per view, the case and the fix. The responsive case
 * names the one element with <source media>; the lazy one preload none, no autoplay until shown; the never-shown one removal
 * or an on-demand load. The bytes are not in the saving, as an image's are not.
 */
export function videoHiddenLines(hidden: HiddenFix): string[] {
  const names = (list: string[]): string => list.map((v) => JSON.stringify(safeText(v))).join(", ");
  const reasons = [
    ...hidden.reasons,
    ...(hidden.inPanel ? ["in a tab panel, a hidden subtree or a closed details"] : []),
    ...(hidden.hover === true ? ["shown on hover"] : []),
    ...(hidden.revealed === true ? ["shown on interaction"] : []),
  ].join(", ");
  const lines = [
    `   loaded but not shown on load: ${kb(hidden.perViewBytes)}/view, hidden at ${hidden.viewports.length} of ${hidden.of} viewport(s) (${names(hidden.viewports)}): ${safeText(reasons)}; not in the savings`,
  ];
  if (hidden.unstable === "unknown") lines.push("   unstable: unknown (not verified: a name on the page did not resolve, or the candidate cap was reached): the reason is the first read's; check it in a browser");
  if (hidden.action === "responsive") {
    const media = twinMediaOf(hidden);
    lines.push(
      `   responsive twin, shown on load at ${names(hidden.shownIn)}: one <video> for both viewports, not two: <video autoplay muted playsinline poster="<first frame>"> with <source media="${media}" src="<the file shown at ${names(hidden.viewports)}>" type="video/mp4"> first, then <source src="<the file shown at ${names(hidden.shownIn)}>" type="video/mp4"> with no media. Or delete the hidden copy if the design does not need it.`,
    );
    lines.push(
      `     <source media> on video: Chrome and Edge 120+ and Firefox 120+ restored support; Safari has always supported it. A browser that ignores it takes the first source, so the fallback is a script that sets src from matchMedia("${media}") and reloads on change.`,
    );
  } else if (hidden.action === "lazy") {
    const what = hidden.hover === true ? "a hover swap" : hidden.revealed === true ? "shown on interaction" : hidden.inPanel ? "a tab panel, a hidden subtree or a closed details" : "a carousel slide or other clipped box";
    lines.push(
      `   ${what} (${names(hidden.viewports)}): preload="none", no autoplay until it is shown (an IntersectionObserver, or the tab, details or hover opens), and the poster only.`,
    );
  } else if (hidden.action === "render-on-demand") {
    // A video lazy does not defer (inside the band, in a clip box, or already loading="lazy") is mounted when it is shown, like an image.
    lines.push(
      `   ${hidden.inPanel ? "a tab panel, a hidden subtree or a closed details" : "a carousel slide or other clipped box"} (${names(hidden.viewports)}): loading="lazy" does not defer it here; render the <video> on demand (mount it when the slide scrolls into view or the tab opens), with preload="none" and no autoplay until it is shown, and the poster only.`,
    );
  } else {
    lines.push(`   never shown on load at any of ${hidden.of} viewport(s): remove it, or load it on demand (when the modal, menu or hover opens).`);
  }
  return lines;
}

/** One hint as four short lines: where, sizes, quality and format, bytes and rung. */
export function renderHint(hint: Hint, rank: number): string[] {
  // Page-derived names and attributes are printed as JSON strings, so a newline or an instruction inside them stays data.
  const where =
    hint.file !== undefined
      ? `${JSON.stringify(`${hint.file}:${hint.line ?? 0}`)}${locationNote(hint)}`
      : JSON.stringify(hint.component[0] ?? hint.selector);
  const component = hint.component.length > 0 && hint.file !== undefined ? ` (${JSON.stringify(hint.component[0])})` : "";
  const lcpPrefix = hint.lcp === true ? `LCP image (${(hint.lcpViewports ?? []).map((v) => safeText(v)).join(", ")}): ` : "";
  const lines = [`${rank}. ${lcpPrefix}${hint.id}  ${where}${component}  ${safeText(hint.page)}`];
  const attributes = [
    hint.alt !== undefined ? `alt ${JSON.stringify(hint.alt)}` : undefined,
    hint.testid !== undefined ? `testid ${JSON.stringify(hint.testid)}` : undefined,
    hint.classes !== undefined ? `class ${JSON.stringify(hint.classes)}` : undefined,
  ].filter((a): a is string => a !== undefined);
  if (attributes.length > 0) lines.push(`   ${attributes.join("  ")}`);
  // A vector check that wins leads the hint; otherwise it follows the raster fixes (see below).
  const vector = hint.vector !== undefined ? vectorLines(hint.vector) : [];
  if (hint.vector?.wins === true) lines.push(...vector);
  // The name is an identifier (COMPONENT_NAME), so it prints bare; the glob is built from the same name.
  if (hint.kind === "owner") {
    const name = hint.component[0];
    lines.push(
      name !== undefined
        ? `   owner call site: the image is rendered inside <${name}>; search that component for the <img>`
        : "   owner call site: the image is rendered inside an unnamed component; search the file's imports",
    );
  }
  if (hint.find) lines.push(`   find: ${hint.find.component} in ${hint.find.glob}`);
  if (hint.hidden !== undefined) lines.push(...hiddenLines(hint.hidden));
  // An image never shown has no sizes, quality or format change to print: its fix is the hidden block above.
  if (hint.hidden !== undefined && hint.hidden.shownIn.length === 0) {
    if (hint.file === undefined && hint.find === undefined && hint.kind !== "owner") lines.push("   owner unknown");
    lines.push(`   rung ${hint.rung}`);
    return lines;
  }
  // A limited srcset's line gives the file's width and the wanted width: the capped width line would repeat only one of them.
  if (hint.vendor !== undefined) {
    // A third-party image with no width parameter: no variant, sizes or format change is the repo's to make (ImageFix.vendor).
    lines.push(
      `   fix at the image host ${JSON.stringify(safeText(hint.vendor.host))}: the URL names no width, so the host serves the variants and the format. ` +
        `Ask the vendor, or use its resize parameters. The saving below is counted in the totals.`,
    );
  }
  if (hint.belowNeed !== undefined) {
    const b = hint.belowNeed;
    const source = hint.srcset?.source ?? hint.sourcePx;
    // The variants stop at the source's own width (srcsetWidthsOf caps them there): when the largest file is that width, no larger
    // variant can be made, and the make-it widths only save bytes. The line says so, so it does not ask for a larger variant (rc5
    // astro-docs 1, bakerydemo 3).
    if (source !== undefined && source <= b.largestPx) {
      lines.push(
        `   the largest variant is ${b.largestPx} px, the source's own width (the source is ${source} px): no larger variant can be made; the display needs up to ${b.wantedPx} px at DPR ${b.dpr}. A larger source is the only fix for the need; a smaller variant saves bytes but does not sharpen.`,
      );
    } else {
      // A plain or Next image keeps the resize target next to the larger-variant advice (review 8).
      const target = hint.width !== undefined ? ` (resize target ${hint.width} px)` : "";
      const cap = source !== undefined ? `, up to the source's ${source} px` : "";
      // The larger variant's bytes are an estimate the page does not realise yet: shown, not counted in the saving or the sharpness.
      const adds = hint.belowNeedAdds !== undefined && hint.belowNeedAdds > 0 ? `; a larger variant would add about ${saveKb(hint.belowNeedAdds)} (est., not counted)` : "";
      lines.push(`   the largest variant is ${b.largestPx} px; the display needs up to ${b.wantedPx} px at DPR ${b.dpr}: add a larger variant${cap}; for more pixels without a larger rendered size, ${morePixelsAdvice(hint.framework, densityBaseOf(hint))}${target}${adds}`);
    }
  } else if (hint.width !== undefined && !isLimitedSrcset(hint.srcset) && hint.vendor === undefined) {
    lines.push(`   width ${hint.width}px (device pixels needed)`);
  }
  if (hint.vendor !== undefined) {
    // No srcset or sizes line: the host's variants are the fix (see above).
  } else if (hint.srcset !== undefined) {
    // A limited srcset says the same as the below-need line (the largest variant is below the need): one line for that fact.
    if (!(hint.belowNeed !== undefined && isLimitedSrcset(hint.srcset))) lines.push(`   ${srcsetLineOf(hint.srcset, hint.framework, densityBaseOf(hint))}`);
  }
  // A sizes proposal is printed whatever the resize width: a listing card with a width target and a layout-formula sizes is one change
  // (bakerydemo-rc6 2: the width suppressed the sizes line that hints.json carried).
  else if ((hint.width === undefined || hint.sizes.proposed !== undefined) && (hint.animated === undefined || hint.sizes.proposed !== undefined)) {
    lines.push(`   sizes ${safeText(hint.sizes.current ?? "none")} -> ${safeText(hint.sizes.proposed ?? "-")} (${hint.sizes.basis ?? "-"})`);
    if (hint.sizesSlot !== undefined) lines.push(sizesSlotLine(hint.sizesSlot));
  }
  if (hint.sizesAuto !== undefined) lines.push(`   alternative: sizes="${safeText(hint.sizesAuto)}" (Chrome, Edge, Firefox 150+; Safari falls back to ${safeText(hint.sizes.proposed ?? "-")})`);
  if (hint.via === "prod-sourcemap") {
    lines.push("   located via the production source map: the component's definition; the image is inside it");
  } else if (hint.via === "text-search") {
    lines.push(`   ${textSearchLine(hint.textVia)}`);
  }
  if (hint.background === true) {
    lines.push("   css background: no sizes in CSS; serve a file at that width, or image-set() with the density or width variants");
  } else if (hint.file === undefined && hint.find === undefined && hint.kind !== "owner") lines.push("   owner unknown");
  if (hint.animated !== undefined) lines.push(...animatedLines(hint.animated, hint.src, hint.alt));
  const parts: string[] = [];
  if (hint.quality) parts.push(`quality ${hint.quality.current}${qualityTarget(hint.quality)} (max of ${hint.quality.samples}, ${safeText(hint.quality.group)})`);
  // The format only when it changes: a format that already is the best one is no recommendation, so it is not printed.
  if (hint.format) {
    const changed = Boolean(hint.format.best) && hint.format.best !== hint.format.current;
    const avif = changed && hint.avif !== undefined && hint.format.best === "avif" ? hint.avif : undefined;
    const avifPart = avif !== undefined ? ` at quality ${avif.quality} (max of ${avif.samples}, ${safeText(avif.group)})` : "";
    if (changed) parts.push(`format ${hint.format.current ?? "?"} -> ${hint.format.best}${avifPart}${hint.formatNote !== undefined ? ` (${safeText(hint.formatNote)})` : ""}`);
    else if (hint.formatNote !== undefined) parts.push(`(${safeText(hint.formatNote)})`);
  }
  if (parts.length > 0) lines.push(`   ${parts.join("  ")}`);
  if (hint.qualityNote !== undefined) lines.push(`   ${safeText(hint.qualityNote)}`);
  // An animated hint's saving is an estimate from the sample encodes, and its rung is that estimate, not the image measurement.
  const animated = hint.animated !== undefined;
  // A loaded-but-not-shown copy with no counted saving or sharpness: its bytes are the finding, not a saving, so the line says that
  // instead of "saves 0 KB/view" (astro-docs-rc5 2, 3).
  const noSaving = hint.bytes.saved <= 0 && hint.bytes.addedForSharpness <= 0;
  if (hint.hidden !== undefined && noSaving && hint.bytes.notShown !== undefined) {
    lines.push(`   no saving counted: ${saveKb(hint.bytes.notShown)}/view loaded but not shown (see above)  rung ${hint.rung}`);
  } else {
    lines.push(
      `   ${savesText(hint)}${animated ? " est." : ""}, +${hint.bytes.addedForSharpness > 0 ? saveKb(hint.bytes.addedForSharpness) : kb(hint.bytes.addedForSharpness)} sharpness${hint.sharpnessApprox === true ? " est." : ""} (separate)  rung ${animated ? "estimate" : hint.rung}`,
    );
  }
  // The served bytes per view and what the file would weigh after the saving (the saving is estimated, when a quality part is in it).
  if (hint.bytes.served !== undefined && hint.bytes.saved > 0) {
    const served = hint.bytes.served;
    const after = Math.max(0, served - hint.bytes.saved);
    const pct = served > 0 ? Math.round((hint.bytes.saved / served) * 100) : 0;
    lines.push(`   served ${kb(served)}/view -> ${kb(after)}/view (-${pct}%)${(hint.bytes.quality ?? 0) > 0 ? " est." : ""}`);
  }
  if (hint.keep === "well-compressed") lines.push("   keep as is: already well compressed");
  const make = makeFileLine(hint);
  if (make !== undefined) lines.push(`   ${make}`);
  if (hint.vector !== undefined && hint.vector.wins !== true) lines.push(...vector);
  return lines;
}

/**
 * Whether the image's own URL already resizes or converts on request: Cloudinary, or a named adapter (imgix, Unsplash and the like,
 * whose loader is not a plain or unknown host), or a width or format parameter in the URL. Undefined for a plain file on a host.
 */

/**
 * How to get more pixels for a need above the largest file without changing the rendered size (astrowind-rc7 2). The framework's own
 * props keep the layout: Astro's width sets the rendered size in layout="fixed" and "constrained", and next/image's width and height
 * set the layout. A plain img keeps its width attribute. The framework is the one the make-it line uses (hint.framework).
 */
/**
 * The Astro densities base: densities multiply the `width` attribute, so a width that differs from the rendered CSS size makes 1x, 2x and 3x
 * the wrong files (astro-docs-rc8 1: width 72 rendered at 48 px gave 216 px where 144 was needed). Undefined when the two agree, or the
 * rendered size is not one value.
 */
export function densityBaseOf(hint: Pick<Hint, "attrWidth" | "rendered">): { width: number; rendered: number } | undefined {
  if (hint.attrWidth === undefined || hint.rendered === undefined) return undefined;
  if (hint.rendered.min !== hint.rendered.max) return undefined;
  const rendered = Math.round(hint.rendered.max);
  return hint.attrWidth !== rendered ? { width: hint.attrWidth, rendered } : undefined;
}

export function morePixelsAdvice(framework: Hint["framework"], base?: { width: number; rendered: number }): string {
  if (framework === "astro") {
    if (base !== undefined) {
      return `Astro <Image>/<Picture>: densities are relative to width=${base.width}, but the image renders at ${base.rendered} px: set width to ${base.rendered} and add densities={[1, 2, 3]} (or widths with sizes); the 1x, 2x and 3x files are then ${base.rendered}, ${base.rendered * 2} and ${base.rendered * 3} px`;
    }
    return `Astro <Image>/<Picture>: add densities={[1, 2, 3]} (or widths with sizes) and keep width, which sets the rendered size in layout="fixed" and "constrained"`;
  }
  if (framework === "next") {
    return "next/image: pass a larger sizes prop, or let the loader pick from deviceSizes; keep width and height, which set the layout";
  }
  return "<img>: add srcset with 2x and 3x files and keep the width attribute";
}

/**
 * How an agent makes the new files a hint asks for (variant widths, a new format): the framework prop that builds them where the
 * component is Next.js or Astro, else a command on the source file (sharp, the library the image step already uses). Undefined
 * when the hint asks for no new file (a vendor image, or a format already in use with no variants).
 */
export function makeFileLine(hint: Hint): string | undefined {
  // The AVIF quality is a setting of the new file: a sharp command gets `--quality N` (sharp-cli), any other make-it line names it
  // beside the format, as the format line does.
  const avifQuality = hint.avif !== undefined && hint.format?.best === "avif" && hint.format.best !== hint.format.current ? hint.avif.quality : undefined;
  const line = makeFileLineOf(hint, avifQuality);
  if (line === undefined || avifQuality === undefined || line.includes("npx sharp-cli")) return line;
  return `${line}; AVIF quality ${avifQuality}`;
}

function makeFileLineOf(hint: Hint, avifQuality: number | undefined): string | undefined {
  const qualityFlag = avifQuality !== undefined ? ` --quality ${avifQuality}` : "";
  if (hint.vendor !== undefined) return undefined;
  const widths = hint.srcset?.widths ?? [];
  const best = hint.format?.best !== undefined && hint.format.best !== hint.format.current && hint.formatNote === undefined ? hint.format.best : undefined;
  // A URL that takes a width parameter: its make-it names the width (the resize target, in device px) beside the format, so the
  // agent changes both (radix-website-rc5 1: the line named fm=avif and not w=).
  const urlWidth = hint.urlParams === "params" && (hint.urlWidthPx ?? hint.width) !== undefined && widths.length === 0 ? (hint.urlWidthPx ?? hint.width) : undefined;
  if (widths.length === 0 && best === undefined && urlWidth === undefined) return undefined;
  const ext = best ?? hint.format?.current ?? "webp";
  if (hint.framework === "next") {
    return `make it: next/image builds the variants from the width and sizes props (no file to make); the format comes from next.config images.formats (avif, webp)`;
  }
  // A URL that already resizes on request: the variant is a parameter of its URL, not a sharp file (val3 review 9).
  if (hint.urlParams === "cloudinary") {
    const transforms = widths.length > 0 ? widths.map((w) => `w_${w}`).join(" and ") : "";
    return `make it: no file to make: request the image through its transformation URL with ${transforms ? `${transforms}, ` : ""}f_${ext} (Cloudinary's transformation syntax in the path)`;
  }
  if (hint.urlParams === "params") {
    const formatPart = best !== undefined ? `fm=${ext}` : undefined;
    // A height parameter scales with the width, so the crop keeps its ratio: h = h x (new w) / (current w).
    const heightPart = urlWidth !== undefined ? urlHeightFor(hint.src, urlWidth) : undefined;
    const params =
      widths.length > 0
        ? widths.map((w) => `w=${w}&fm=${ext}`).join(" or ")
        : urlWidth !== undefined
          ? [`w=${urlWidth}`, heightPart, formatPart].filter((p): p is string => p !== undefined).join("&")
          : `fm=${ext}`;
    // The dpr note only when the URL has a dpr to drop (radix/mantine: a URL with only w and q has none, so the note would name nothing).
    const devicePx = urlWidth !== undefined ? (urlHasParam(hint.src, "dpr") ? " (w is the device width the image needs; the URL's dpr is then dropped)" : " (w is the device width the image needs)") : "";
    return `make it: no file to make: change the image URL's parameters to ${params}${devicePx} (the host resizes or converts on request; check the host supports them)`;
  }
  if (hint.framework === "astro") {
    const formats = ext === "avif" ? '["avif", "webp"]' : `["${ext}"]`;
    return widths.length > 0
      ? `make it: Astro <Image> or <Picture> builds the files: widths={[${widths.join(", ")}]} formats={${formats}} (the build writes them)`
      : `make it: Astro <Image> or <Picture> writes the file: formats={${formats}}`;
  }
  const input = hint.src !== undefined ? "<the file the page serves>" : "<source file>";
  if (widths.length > 0) {
    const steps = widths.map((w) => `npx sharp-cli -i ${input} -o <name>-${w}w.${ext}${qualityFlag} resize ${w}`).join("; ");
    return `make it (sharp, one file per width): ${steps}`;
  }
  return `make it (sharp): npx sharp-cli -i ${input} -o <name>.${ext}${qualityFlag}`;
}

/** Whether a URL carries the query parameter (an unparsable URL has none). */
export function urlHasParam(src: string | undefined, name: string): boolean {
  try {
    return new URL(src ?? "").searchParams.has(name);
  } catch {
    return false;
  }
}

/**
 * The height parameter of a URL whose width becomes `width` (device px): h scales in proportion to the width the URL now asks for, so a
 * crop keeps its ratio. Undefined when the URL has no height; the scaled value names both when the current width is not known.
 */
export function urlHeightFor(src: string | undefined, width: number): string | undefined {
  let url: URL;
  try {
    url = new URL(src ?? "");
  } catch {
    return undefined;
  }
  const h = Number(url.searchParams.get("h"));
  if (!(h > 0)) return undefined;
  const w = Number(url.searchParams.get("w"));
  return w > 0 ? `h=${Math.round((h * width) / w)}` : `h=<${h} scaled to w=${width}>`;
}

/** The hints of one file:line across pages: the grouped view, one entry per call site. */
export interface HintGroup {
  key: string;
  hints: Hint[];
  /** The pages the group's images are on, in the order they were scanned. */
  pages: string[];
  /** Bytes the group saves per page view, summed over its images (each image's own per-view saving). */
  saved: number;
}

/** The group a hint belongs to: its file:line, else its nearest component, else its selector. */
export function groupKeyOf(hint: Hint): string {
  if (hint.file !== undefined) return `file:${hint.file}:${hint.line ?? 0}`;
  return `${hint.component[0] !== undefined ? "component" : "selector"}:${hint.component[0] ?? hint.selector}`;
}

/**
 * A caller of a shared call site: the project owner at one level of the owner chain above the image. `file` is null when
 * that usage has no project owner at this level (the chain is shorter there).
 */
export interface CallerEntry {
  file: string | null;
  line: number | null;
  /** The owner's component name at this level, when it has one. */
  component?: string;
  /** Images of the group whose usage reaches this caller. */
  count: number;
  pages: string[];
  saved: number;
  /** The sizes fitted to this caller's measured widths, or null when its images were not measured. */
  sizes: string | null;
}

/** The caller map of a shared call site: the level of the chain that differs between usages, and its callers. */
export interface CallerMap {
  /** The index in the owner chain (0 is the located source; the map reads from 1 up). */
  level: number;
  callers: CallerEntry[];
}

const CHAIN_KEY = (owner: OwnerSource | undefined): string => (owner ? `${owner.file}:${owner.line}` : "-");

/**
 * The caller map of a group, or undefined when its usages all reach the same callers (the call site is not shared, or
 * the chains say nothing). It reads the owner chain above the located source: the first level, nearest first, at which
 * the usages differ is the level of the map, and each usage is listed under the caller it reaches there.
 */
export function callerMapOf(group: HintGroup): CallerMap | undefined {
  const chains = group.hints.map((h) => h.ownerChain ?? []);
  const longest = Math.max(0, ...chains.map((c) => c.length));
  for (let level = 1; level < longest; level++) {
    if (new Set(chains.map((c) => CHAIN_KEY(c[level]))).size < 2) continue;
    const byKey = new Map<string, { hints: Hint[]; owner?: OwnerSource }>();
    group.hints.forEach((hint, i) => {
      const owner = chains[i][level];
      const key = CHAIN_KEY(owner);
      const entry = byKey.get(key) ?? { hints: [], owner };
      entry.hints.push(hint);
      byKey.set(key, entry);
    });
    const callers: CallerEntry[] = [...byKey.values()].map(({ hints, owner }) => {
      const points = maxPerWidth(hints.flatMap((h) => h.measured ?? []));
      const fit = points.length > 0 ? fitSizes(points) : undefined;
      return {
        file: owner?.file ?? null,
        line: owner?.line ?? null,
        ...(owner?.component !== undefined ? { component: owner.component } : {}),
        count: hints.length,
        pages: [...new Set(hints.map((h) => h.page))],
        saved: hints.reduce((sum, h) => sum + h.bytes.saved, 0),
        sizes: fit?.value ?? null,
      };
    });
    callers.sort((a, b) => b.saved - a.saved || `${a.file}:${a.line}`.localeCompare(`${b.file}:${b.line}`));
    return { level, callers };
  }
  return undefined;
}

/** Groups hints by call site across pages, largest saving first. The hints keep the order they came in. */
export function groupHints(hints: Hint[]): HintGroup[] {
  const groups = new Map<string, HintGroup>();
  for (const hint of hints) {
    const key = groupKeyOf(hint);
    const group = groups.get(key) ?? { key, hints: [], pages: [], saved: 0 };
    group.hints.push(hint);
    if (!group.pages.includes(hint.page)) group.pages.push(hint.page);
    group.saved += hint.bytes.saved;
    groups.set(key, group);
  }
  const hasLcp = (group: HintGroup): number => Number(group.hints.some((h) => h.lcp === true));
  return [...groups.values()].sort((a, b) => hasLcp(b) - hasLcp(a) || b.saved - a.saved || a.key.localeCompare(b.key));
}

/**
 * A call site's sizes, fitted to its measured widths (group-sizes.ts). `one`: one formula covers every image and page of the
 * call site (the pages need the same widths, or there is one page). `per-caller`: the pages need different widths at the
 * same viewport, so the component is shared and each caller passes its own formula.
 */
export interface GroupSizes {
  mode: "one" | "per-caller";
  /** The formula of `one` mode. */
  value?: string;
  /** Each caller's formula (the page's). In `one` mode they are all the same formula. */
  callers: { page: string; value: string }[];
  /** The distinct viewport widths the formula was checked at. */
  views: number;
  /** The most clauses any of the formulas has. */
  clauses: number;
}

/** Whether the pages need different widths: at a viewport width they all measured, the largest and smallest differ by more than the tolerance. */
function pagesDiffer(perPage: SizePoint[][]): boolean {
  const widths = perPage[0].map((p) => p.width).filter((w) => perPage.every((points) => points.some((p) => p.width === w)));
  return widths.some((w) => {
    const values = perPage.map((points) => points.find((p) => p.width === w)?.rendered ?? 0);
    const top = Math.max(...values);
    return top - Math.min(...values) > Math.max(4, 0.02 * top);
  });
}

/**
 * The fitted sizes of a call site, or undefined when it has no measurement for every image, or when its images propose one
 * value and the pages need the same widths (that value stands, as before). See GroupSizes.
 */
export function groupSizesOf(group: HintGroup): GroupSizes | undefined {
  const proposals = new Set(group.hints.map((h) => h.sizes.proposed).filter((v): v is string => v !== undefined));
  if (group.hints.some((h) => h.measured === undefined || h.measured.length === 0)) return undefined;
  const pointsOf = (hints: Hint[]): SizePoint[] => hints.flatMap((h) => h.measured ?? []);
  const perPage = group.pages.map((page) => ({ page, points: maxPerWidth(pointsOf(group.hints.filter((h) => h.page === page))) }));
  const views = new Set(pointsOf(group.hints).map((p) => p.width)).size;
  const differ = group.pages.length > 1 && pagesDiffer(perPage.map((p) => p.points));
  if (!differ && proposals.size <= 1) return undefined;
  if (differ) {
    const callers: { page: string; value: string; clauses: number }[] = [];
    for (const { page, points } of perPage) {
      const fit = fitSizes(points);
      if (fit === undefined) return undefined;
      callers.push({ page, value: fit.value, clauses: fit.clauses });
    }
    return { mode: "per-caller", callers: callers.map(({ page, value }) => ({ page, value })), views, clauses: Math.max(...callers.map((c) => c.clauses)) };
  }
  const fit = fitSizes(pointsOf(group.hints));
  if (fit === undefined) return undefined;
  return {
    mode: "one",
    value: fit.value,
    callers: perPage.map(({ page }) => ({ page, value: fit.value })),
    views,
    clauses: fit.clauses,
  };
}

/**
 * One sizes value for a group, or the reason there is none. A fitted formula (groupSizesOf) when the images are measured;
 * otherwise the pages' values: when they differ, the component is shared and each caller passes its own sizes.
 */
export function combinedSizes(group: HintGroup): string {
  if (groupSrcsetOf(group) !== undefined) return "no sizes: the images have no srcset (see srcset)";
  const fitted = groupSizesOf(group);
  if (fitted?.mode === "one") {
    return `${fitted.value} (one formula over ${group.hints.length} image(s), checked at ${fitted.views} viewport(s): never below a measured width)`;
  }
  if (fitted?.mode === "per-caller") return "shared component: pass sizes per caller (each caller's formula is listed below)";
  const proposals = [...new Set(group.hints.map((h) => h.sizes.proposed).filter((v): v is string => v !== undefined))];
  if (proposals.length === 0) return "no sizes change";
  if (proposals.length === 1) return `${proposals[0]} (the same on ${group.hints.length} image(s))`;
  if (group.pages.length > 1) return "shared component: pass sizes from each caller (listed below)";
  const widest = Math.max(...group.hints.map((h) => h.rendered?.max ?? 0));
  return `max-safe: ${widest}px, the widest measured width (the images on this page differ; one value covers them all)`;
}

/** The heading of a call site: where, the images and pages, and the bytes it saves per view (split when the scan gave the split). */
export function groupHeadLine(group: HintGroup, rank: number): string {
  const first = group.hints[0];
  const where =
    first.file !== undefined
      ? `${JSON.stringify(`${first.file}:${first.line ?? 0}`)}${locationNote(first)}`
      : JSON.stringify(first.component[0] ?? first.selector);
  const name = first.file !== undefined && first.component[0] !== undefined ? ` (${JSON.stringify(first.component[0])})` : "";
  const sizes = group.hints.every((h) => h.bytes.sizes !== undefined) ? group.hints.reduce((sum, h) => sum + (h.bytes.sizes ?? 0), 0) : undefined;
  // A mixed group (some hints carry a resize, others a quality saving) still names the resize: the sum over the hints that have it.
  const resize = group.hints.some((h) => h.bytes.resize !== undefined) ? group.hints.reduce((sum, h) => sum + (h.bytes.resize ?? 0), 0) : undefined;
  let split = sizes !== undefined ? ` = sizes ${kb(sizes)} + quality ${kb(group.saved - sizes)}` : "";
  if (resize !== undefined) {
    const sized = sizes ?? 0;
    const quality = Math.max(0, group.saved - sized - resize);
    const parts = [sized > 0 ? `sizes ${kb(sized)}` : undefined, `resize ${kb(resize)}`, quality > 0 ? `quality ${kb(quality)}` : undefined];
    split = ` = ${parts.filter((p): p is string => p !== undefined).join(" + ")}`;
  }
  const lcp = group.hints.find((h) => h.lcp === true);
  const lcpPrefix = lcp !== undefined ? `LCP image (${(lcp.lcpViewports ?? []).map((v) => safeText(v)).join(", ")}): ` : "";
  return `${rank}. ${lcpPrefix}${where}${name}  ${group.hints.length} image(s), ${group.pages.length} page(s)  saves ${kb(group.saved)}/view${split}`;
}

/** `--top`: the call sites that save the most per view, one line each. */
export function renderTop(groups: HintGroup[]): string {
  if (groups.length === 0) return "no images with fix hints\n";
  return `${groups.map((group, i) => groupHeadLine(group, i + 1)).join("\n")}\n`;
}

/**
 * The line that says how a text search found the image: by its URL, asset or rendition (the line names the image), or by its sizes
 * attribute (the line writes the sizes this image renders with, so it is the element's own file).
 */
export function textSearchLine(textVia: Hint["textVia"]): string {
  const head = "located by text search (no framework source data on the page): ";
  if (textVia === "sizes") return `${head}the project's source writes this image's sizes attribute on this line; check the line before you edit it`;
  return `${head}the project's source names this image's URL or asset on this line; check the line before you edit it`;
}

/** The text of a group: its call site, the combined sizes, each page's sizes and rendered widths, the ids, and the quality. */
export function renderGroup(group: HintGroup, rank: number): string[] {
  const first = group.hints[0];
  const lines = [groupHeadLine(group, rank)];
  if (first.via === "text-search") {
    lines.push(`   ${textSearchLine(first.textVia)}`);
  }
  if (first.kind === "owner") {
    lines.push(
      first.component[0] !== undefined
        ? `   owner call site: the image is rendered inside <${first.component[0]}>; search that component`
        : "   owner call site: the image is rendered inside an unnamed component; search the file's imports",
    );
  }
  const callers = callerMapOf(group);
  if (callers) {
    lines.push(`   callers: ${callers.callers.length} caller(s) above the image (owner level ${callers.level}, the first that differs between usages)`);
    for (const caller of callers.callers) {
      const where = caller.file !== null ? JSON.stringify(safeText(`${caller.file}:${caller.line ?? 0}`)) : "\"no project owner\"";
      const name = caller.component !== undefined ? ` (${JSON.stringify(safeText(caller.component))})` : "";
      const pages = caller.pages.map((p) => JSON.stringify(safeText(pathOf(p)))).join(", ");
      const sizes = caller.sizes !== null ? JSON.stringify(safeText(caller.sizes)) : "not measured";
      lines.push(`     ${where}${name}  ${caller.count} image(s), ${caller.pages.length} page(s) ${pages}  sizes ${sizes}`);
    }
  }
  const fitted = groupSizesOf(group);
  const srcset = groupSrcsetOf(group);
  lines.push(srcset !== undefined ? `   ${srcsetLineOf(srcset)}` : `   sizes: ${safeText(combinedSizes(group))}`);
  for (const page of group.pages) {
    const mine = group.hints.filter((h) => h.page === page);
    const current = [...new Set(mine.map((h) => h.sizes.current ?? "none"))].map((v) => JSON.stringify(safeText(v))).join(", ");
    const caller = fitted?.callers.find((c) => c.page === page)?.value;
    const proposed =
      caller !== undefined
        ? JSON.stringify(safeText(caller))
        : [...new Set(mine.map((h) => h.sizes.proposed ?? "-"))].map((v) => JSON.stringify(safeText(v))).join(", ");
    const widths = mine.flatMap((h) => (h.rendered ? [h.rendered.min, h.rendered.max] : []));
    const rendered = widths.length > 0 ? `${Math.min(...widths)}-${Math.max(...widths)} px` : "not rendered";
    // A srcset group has no sizes change to print: its page line keeps the images and the rendered widths only.
    if (srcset !== undefined) lines.push(`   ${JSON.stringify(pathOf(page))}  ${mine.length} image(s)  rendered ${rendered}`);
    else lines.push(`   ${JSON.stringify(pathOf(page))}  ${mine.length} image(s)  current ${current}  proposed ${proposed}  rendered ${rendered}`);
  }
  const targets = group.hints.flatMap((h) => (h.quality ? [h.quality] : []));
  if (targets.length > 0) {
    const current = Math.max(...targets.map((q) => q.current));
    const withTarget = targets.filter((q) => q.target !== undefined).map((q) => q.target as number);
    // The group's target is the max of the images' targets; when any was snapped, the raw max is shown as the start.
    const snapped = targets.some((q) => q.snapFrom !== undefined);
    const raw = Math.max(...targets.map((q) => q.snapFrom ?? q.target ?? 0));
    const target = withTarget.length > 0 ? qualityTarget({ ...targets[0], current, target: Math.max(...withTarget), snapFrom: snapped ? raw : undefined }) : "";
    lines.push(`   quality ${current}${target} (max of ${targets[0].samples}, ${safeText(targets[0].group)})`);
  }
  const ids = group.hints.map((h) => h.id);
  const shown = ids.slice(0, 8).join(" ");
  lines.push(`   ids ${shown}${ids.length > 8 ? ` (+${ids.length - 8} more; --flat lists each image)` : ""}`);
  // An animated image's hint is its own (its target and bytes are not a sizes or quality change), so it is printed here.
  for (const hint of group.hints) {
    if (hint.animated !== undefined) lines.push(`   ${safeText(hint.id)}`, ...animatedLines(hint.animated, hint.src));
  }
  return lines;
}

/** The text of a grouped selection: a count line, then each group. */
export function renderGroups(groups: HintGroup[], totalGroups: number, totalImages: number, offset: number, page?: string): string {
  if (groups.length === 0) return `no images with fix hints${totalGroups > 0 ? " match the filters" : ""}\n`;
  const head = `${totalGroups} call site(s), ${totalImages} image(s) with fix hints${page ? ` (page ${safeText(page)})` : ""}; showing ${offset + 1}-${offset + groups.length}\n`;
  const body = groups.flatMap((group, i) => renderGroup(group, offset + i + 1));
  return `${head}${body.join("\n")}\n`;
}

/** The text of a selection: a count line, then each hint. */
export function renderHints(hints: Hint[], total: number, offset: number, page?: string): string {
  if (hints.length === 0) return `no images with fix hints${total > 0 ? " match the filters" : ""}\n`;
  const head = `${total} image(s) with fix hints${page ? ` (page ${safeText(page)})` : ""}; showing ${offset + 1}-${offset + hints.length}\n`;
  const body = hints.flatMap((hint, i) => renderHint(hint, offset + i + 1));
  return `${head}${body.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Animated images and `<video>` (Task 8): the text of their hints and of the Video section of a page. Every estimated byte
// figure is marked "est."; a hint names the sample encodes once. Page-derived names and attributes are JSON strings.
// ---------------------------------------------------------------------------------------------------------------------

/** The note that marks a figure as an estimate from the 2-second sample encodes. A hint says it once. */
export const SAMPLE_NOTE = "(estimate from 2 s samples)";
/** The `type` of the two sources a video hint names: AV1 first, H.264 as the fallback. */
const AV1_TYPE = 'video/mp4; codecs=av01.0.08M.08';
const H264_TYPE = 'video/mp4; codecs=avc1.640028';
/** The H.264 fallback recipe an animated GIF's video hint gives. It is not encoded by imgtune (performance first). */
const H264_RECIPE = "libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -movflags +faststart -an";
const FORMAT_LABEL: Record<AnimatedFix["info"]["format"], string> = { gif: "GIF", webp: "WebP", apng: "APNG" };

/**
 * The label of a candidate's bytes. An NVENC candidate's bytes are its GPU encode scaled to a CPU encode (÷1.4), so the label
 * says so: performance before precision, but the number is never presented as a measured CPU encode.
 */
export function estLabel(c: CandidateResult): string {
  return c.encoder === "nvenc" ? "est. (GPU-encoded, scaled to a CPU encode ÷1.4)" : "est.";
}

/**
 * The quality mark of a candidate: an NVENC candidate's cq is read as the CPU CRF (the same number, a fixed offset of 0), so
 * the recipe's CRF is approximate. Empty for a CPU encode.
 */
export function qualityApprox(c: CandidateResult): string {
  return c.encoder === "nvenc" ? " (approx.)" : "";
}

/** The smallest candidate of one codec, or undefined. The first of equal bytes wins. */
export function smallestCandidate(candidates: CandidateResult[] | undefined, codec: MediaCodec): CandidateResult | undefined {
  let best: CandidateResult | undefined;
  for (const c of candidates ?? []) {
    if (c.codec === codec && (best === undefined || c.bytes < best.bytes)) best = c;
  }
  return best;
}

/**
 * The quality evidence of an encode: VMAF with its bar, and the still-frame guard with its bar. A bar the candidate does not
 * carry is said so, not guessed: the run's flag is not in the scan file.
 */
export function evidenceOf(c: CandidateResult & { vmafBar?: number }): string {
  const bar = (value: number | undefined): string => (value === undefined ? "bar not recorded" : `bar ${value}`);
  return `VMAF ${c.vmaf.toFixed(1)} (${bar(c.vmafBar)}), still ${c.still.toFixed(1)} (${bar(c.stillBar)})`;
}

/** The codec as a hint names it: "av1", "h264", or the codec's own name. */
function codecName(codec: MediaCodec): string {
  return codec === "av1-mp4" ? "av1" : codec === "h264-mp4" ? "h264" : codec;
}

/** The encode candidates an animated image offers, and the one its hint leads with (`main`). */
export interface AnimatedTargets {
  avif?: CandidateResult;
  webp?: CandidateResult;
  av1?: CandidateResult;
  h264?: CandidateResult;
  /** True when the hint is the `<video>` replacement (AV1 is the main target). */
  video: boolean;
  /** The main target: the AV1 video, else the AVIF, else the WebP. Undefined when nothing was encoded. */
  main?: CandidateResult;
}

/** The targets of an animated image's encode (see AnimatedTargets). The main one's bytes are the saving's basis. */
export function animatedTargetsOf(animated: AnimatedFix): AnimatedTargets {
  const avif = smallestCandidate(animated.estimate, "animated-avif");
  const webp = smallestCandidate(animated.estimate, "animated-webp");
  const av1 = smallestCandidate(animated.estimate, "av1-mp4");
  const h264 = smallestCandidate(animated.estimate, "h264-mp4");
  const video = av1 !== undefined && (animated.target?.main === "video" || (avif === undefined && webp === undefined));
  return { avif, webp, av1, h264, video, main: video ? av1 : (avif ?? webp) };
}

/**
 * The resolved sizes slot in device pixels, at the reference viewport: the widest measured need's viewport that has a resolved
 * slot. The CSS px the slot resolves to times the DPR is the device px, the same unit as neededPx and wantedPx (val4 astro-docs 4).
 */
export function sizesSlotOf(record: ImageRecord): Hint["sizesSlot"] | undefined {
  const withSlot = record.perViewport.filter((p) => p.sizesResolvedPx !== undefined && p.sizesResolvedPx > 0);
  if (withSlot.length === 0) return undefined;
  const pick = withSlot.reduce((best, p) => ((p.wantedPx ?? p.neededPx) > (best.wantedPx ?? best.neededPx) ? p : best));
  const cssPx = pick.sizesResolvedPx as number;
  return {
    viewport: pick.viewport,
    cssPx,
    dpr: pick.dpr,
    devicePx: Math.round(cssPx * pick.dpr),
    ...(pick.wantedPx !== undefined ? { wantedPx: pick.wantedPx } : {}),
  };
}

/** The sizes slot line: the CSS px the slot resolves to, and the device px that gives, against the layout's wanted px. */
export function sizesSlotLine(slot: NonNullable<Hint["sizesSlot"]>): string {
  const wanted = slot.wantedPx !== undefined ? ` (wanted ${slot.wantedPx} device px)` : "";
  return `   slot at ${safeText(slot.viewport)}: ${slot.cssPx} CSS px x DPR ${slot.dpr} = ${slot.devicePx} device px${wanted}`;
}

/** The below-need signal of a record at its worst viewport: the largest file, and the widest uncapped need with its DPR. */
export function belowNeedOfRecord(record: ImageRecord): Hint["belowNeed"] | undefined {
  const rows = record.perViewport.filter((p) => p.belowNeed !== undefined);
  if (rows.length === 0) return undefined;
  const worst = rows.reduce((best, p) => (p.belowNeed!.wantedPx > best.belowNeed!.wantedPx ? p : best));
  return { largestPx: worst.belowNeed!.largestPx, wantedPx: worst.belowNeed!.wantedPx, dpr: worst.dpr, viewport: worst.viewport };
}

/** The bytes per view an animated image saves: its bytes per view less the main target's encode, floored at 0 (est.). */
export function animatedSavingOf(animated: AnimatedFix): number {
  const main = animatedTargetsOf(animated).main;
  return main === undefined ? 0 : Math.max(0, animated.perViewBytes - main.bytes);
}

/**
 * The fallback of an image-target hint, built only from the candidates that exist: the `<picture>` with an AVIF source (for
 * AVIF, with or without WebP), a plain `src` swap for WebP alone (WebP animates everywhere it shows an image), and for a CSS
 * background an `image-set()` with the existing types.
 */
function imageFallbackOf(context: AnimatedFix["context"], targets: AnimatedTargets, src: string | undefined): string {
  if (context === "css-background") {
    const types = [
      targets.avif !== undefined ? 'url(<avif>) type("image/avif")' : undefined,
      targets.webp !== undefined ? 'url(<webp>) type("image/webp")' : undefined,
    ].filter((t): t is string => t !== undefined);
    return `fallback: image-set(${types.join(", ")})`;
  }
  if (targets.avif !== undefined) {
    return `fallback: <picture><source type="image/avif" srcset="…"><img src=${JSON.stringify(src ?? "")}></picture>`;
  }
  return "plain src swap to the animated WebP (WebP animates in every browser that shows the image)";
}

/** Browser coverage of each option, as the hint states it (the caniuse data is not in the repo: these are the stated facts). */
const COVERAGE = {
  webp: "animated WebP: all current browsers",
  avif: "animated AVIF: Chrome 85+, Firefox 113+, Safari 16.4+",
  av1: "AV1 video: Chrome, Firefox, Edge; Safari only on devices with AV1 hardware decode, so keep the H.264 fallback",
} as const;

/**
 * The exact encoder settings of a candidate, as an agent runs them: the encoder, its preset and CRF (or q), and the pixel
 * format and container options that follow. An AV1 CRF is a CRF, never a q (see the quality label in animatedLines).
 */
export function encoderRecipe(codec: MediaCodec, c: CandidateResult): string {
  const av1 = c.av1Encoder === "libaom-av1" ? `libaom-av1 -cpu-used 8 -row-mt 1 -crf ${c.quality} -b:v 0` : `libsvtav1 -preset 10 -crf ${c.quality}`;
  switch (codec) {
    case "av1-mp4":
      return `${av1} -pix_fmt yuv420p -movflags +faststart`;
    case "animated-avif":
      return `${av1}, -f avif`;
    case "animated-webp":
      return `libwebp_anim -q:v ${c.quality} -loop 0`;
    case "h264-mp4":
      return `libx264 -preset veryfast -crf ${c.quality} -pix_fmt yuv420p -movflags +faststart -an`;
  }
}

/**
 * The line that says a target is capped at the file's own width: the device width needs more than the file has, so the
 * target is the file's width and a wider one would add bytes, not detail. Undefined when the target is not capped.
 */
export function sourceCapLine(need: number | undefined, sourceWidth: number | undefined, served: number): string | undefined {
  if (need === undefined || sourceWidth === undefined || !(need > sourceWidth) || served !== sourceWidth) return undefined;
  return `   source is ${sourceWidth}px wide; needed ${need}px: serve ${sourceWidth}px (upscaling adds bytes, not detail)`;
}

/**
 * The lines of an animated image's hint. An image target (AVIF and/or WebP, with a fallback built from the candidates that
 * exist) when the encode offers one; the `<video>` replacement with its AV1 source and the H.264 recipe when the target is
 * video. With no encode, the bytes per view and the reason. `src` is the served file's URL, printed as a JSON string; `alt`
 * is the image's alt text, which the `<video>` keeps as its accessible name.
 */
export function animatedLines(animated: AnimatedFix, src?: string, alt?: string): string[] {
  const { info, perViewBytes } = animated;
  const head = `animated ${FORMAT_LABEL[info.format]} ${(info.durationMs / 1000).toFixed(1)} s, ${info.frames} frames`;
  const targets = animatedTargetsOf(animated);
  const { avif, webp, av1, h264, main } = targets;
  if (main === undefined) {
    return [`   ${head}: ${kb(perViewBytes)}/view; not encoded: ${safeText(reasonText(animated.notEncoded ?? "no passing quality"))}`];
  }
  const saves = animatedSavingOf(animated);
  const offered = [
    avif !== undefined ? `animated AVIF CRF ${avif.quality}${qualityApprox(avif)} at ${avif.width}px (${encoderRecipe("animated-avif", avif)}): ${kb(avif.bytes)} ${estLabel(avif)}` : undefined,
    webp !== undefined ? `animated WebP q${webp.quality} at ${webp.width}px (${encoderRecipe("animated-webp", webp)}): ${kb(webp.bytes)} ${estLabel(webp)}` : undefined,
  ].filter((part): part is string => part !== undefined);
  const coverage: string[] = [];
  if (avif !== undefined) coverage.push(COVERAGE.avif);
  if (webp !== undefined) coverage.push(COVERAGE.webp);
  const cap = sourceCapLine(animated.need, animated.sourceWidth, main.width);
  if (targets.video && av1 !== undefined) {
    // An empty alt is a decorative image: the <video> is hidden from assistive technology, with no label. Otherwise the alt is
    // kept as the accessible name (role="img", aria-label).
    const decorative = alt !== undefined && alt.trim() === "";
    const altPart = decorative
      ? ' aria-hidden="true"'
      : alt !== undefined
        ? ` role="img" aria-label=${JSON.stringify(safeText(alt))}`
        : "";
    const lines = [`   ${head}: replace with <video autoplay muted loop playsinline poster="<first frame>"${altPart}>`];
    if (decorative) lines.push('     the image is decorative (alt=""): the <video> is aria-hidden, with no label');
    else if (alt !== undefined) lines.push("     the image's alt text is kept as the <video>'s aria-label (role=\"img\"): the accessible name does not change");
    lines.push(`     <source src="…-${av1.width}.av1.mp4" type="${AV1_TYPE}"> AV1 MP4 (${encoderRecipe("av1-mp4", av1)}), CRF ${av1.quality}${qualityApprox(av1)}, ${av1.width}px, ${kb(av1.bytes)} ${estLabel(av1)}`);
    lines.push(
      h264 !== undefined
        ? `     <source src="…-${h264.width}.h264.mp4" type="${H264_TYPE}"> H.264 MP4 (${encoderRecipe("h264-mp4", h264)}), ${h264.width}px, ${kb(h264.bytes)} ${estLabel(h264)}`
        : `     <source src="…-${av1.width}.h264.mp4" type="${H264_TYPE}"> H.264 fallback, not measured: ${H264_RECIPE} at ${av1.width}px wide`,
    );
    if (cap !== undefined) lines.push(cap);
    lines.push(`   evidence: ${evidenceOf(av1)}`);
    lines.push(`   browsers: ${COVERAGE.av1}`);
    if (offered.length > 0) lines.push(`   alternative: ${offered.join(", ")}`);
    if (offered.length > 0) lines.push(...coverage.map((line) => `   browsers: ${line}`));
    lines.push(`   saves ${kb(saves)}/view est. ${SAMPLE_NOTE}`);
    return lines;
  }
  const fallback = imageFallbackOf(animated.context, targets, src);
  const lines = [`   ${head}: serve ${offered.join(", ")}; ${fallback}; saves ${kb(saves)}/view est. ${SAMPLE_NOTE}`];
  if (cap !== undefined) lines.push(cap);
  lines.push(`   evidence: ${evidenceOf(main)}`);
  lines.push(...coverage.map((line) => `   browsers: ${line}`));
  return lines;
}

/** The name a video records by: where it is in the page, a file or component, else its selector. */
export function videoWhere(video: VideoRecord): string {
  if (video.locator.file !== undefined) return `${video.locator.file}:${video.locator.line ?? 0}`;
  return video.locator.component[0] ?? video.locator.selector;
}

/**
 * The bytes a view and a play save, est. The lever steps are per play (the full file less the encode); the view's share is
 * the same fraction of the bytes the page loads per view.
 */
export function videoSavingOf(video: VideoRecord): { view: number; play: number } {
  // A blocked host's video is not encoded: it has no saving, and its line says so (the totals and the lines agree).
  if (video.notEncoded === THIRD_PARTY_BLOCKED) return { view: 0, play: 0 };
  if (video.steps === undefined || video.estimate === undefined) return { view: 0, play: 0 };
  const { audio, resolution, codec, quality } = video.steps;
  const play = audio + resolution + codec + quality;
  const { perView, perPlay } = video.bytes;
  return { view: perPlay > 0 ? (play * perView) / perPlay : 0, play };
}

/**
 * One record per file of each page: a URL that two `<video>` elements of a page use is one file, fetched once per page view.
 * Of the records sharing a URL, the one with the most bytes per view stands for it (the page's own elements keep their rows).
 */
export function onePerFile(videos: VideoRecord[]): VideoRecord[] {
  const byFile = new Map<string, VideoRecord>();
  for (const video of videos) {
    const key = `${video.page}\n${video.src}`;
    const current = byFile.get(key);
    if (current === undefined || video.bytes.perView > current.bytes.perView) byFile.set(key, video);
  }
  return [...byFile.values()];
}

/**
 * The Video section's totals: bytes per view and per play over the files (each URL once per page, see onePerFile), and the
 * saveable bytes (an estimate, marked when any video has steps). Undefined with no video.
 */
export function videoTotalsLine(videos: VideoRecord[]): string | undefined {
  if (videos.length === 0) return undefined;
  const files = onePerFile(videos);
  const sum = (values: number[]): number => values.reduce((total, v) => total + v, 0);
  const savings = files.map(videoSavingOf);
  const est = files.some((v) => v.steps !== undefined && v.estimate !== undefined) ? " est." : "";
  const hidden = hiddenVideoTotalOf(videos);
  const loaded = hidden === undefined ? "" : `; loaded but not shown ${kb(hidden.bytes)}/view in ${hidden.count} video(s), not in the savings`;
  return `video: ${kb(sum(files.map((v) => v.bytes.perView)))}/view, ${kb(sum(files.map((v) => v.bytes.perPlay)))}/play, saveable ${kb(sum(savings.map((s) => s.view)))}/view (${kb(sum(savings.map((s) => s.play)))}/play)${est}${loaded}`;
}

/**
 * True when some video of the list has bytes the summary prints as non-zero KB: a per-view, per-play or saveable total, or a
 * loaded-but-not-shown video. The summary leaves a page out when this is false (the same rounding as the printed line).
 */
export function videosHaveBytes(videos: VideoRecord[]): boolean {
  if (hiddenVideoTotalOf(videos) !== undefined) return true;
  const files = onePerFile(videos);
  const savings = files.map(videoSavingOf);
  const values = [
    ...files.map((v) => v.bytes.perView),
    ...files.map((v) => v.bytes.perPlay),
    ...savings.map((s) => s.view),
    ...savings.map((s) => s.play),
  ];
  return values.some((bytes) => Math.round(bytes / 1024) > 0);
}

/**
 * The loaded-but-not-shown total of some videos: the records that have a hidden fix, their count and bytes per view. A file
 * several hidden records share (the same src) counts its bytes once, at its largest record, as the images do (hiddenTotalsOf).
 */
function hiddenVideoTotalOf(videos: VideoRecord[]): { count: number; bytes: number; cases: Record<HiddenAction, number> } | undefined {
  const hidden = videos.flatMap((v, index) => (v.hidden !== undefined ? [{ key: v.src || `#${index}`, fix: v.hidden }] : []));
  if (hidden.length === 0) return undefined;
  const cases: Record<HiddenAction, number> = { responsive: 0, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 };
  const perFile = new Map<string, number>();
  for (const { key, fix } of hidden) {
    cases[fix.action]++;
    perFile.set(key, Math.max(perFile.get(key) ?? 0, fix.perViewBytes));
  }
  return { count: hidden.length, bytes: [...perFile.values()].reduce((sum, bytes) => sum + bytes, 0), cases };
}

/**
 * The one-line summary of a page's loaded-but-not-shown videos, as the text, Markdown and check outputs print it. Undefined
 * when no video has a hidden fix.
 */
export function hiddenVideoSummaryLine(videos: VideoRecord[]): string | undefined {
  const total = hiddenVideoTotalOf(videos);
  return total === undefined ? undefined : hiddenVideoLine(total);
}

/** The one-line text of a video total (the page's line, or the PR comment's over all pages). */
function hiddenVideoLine(total: { count: number; bytes: number; cases: Record<HiddenAction, number> }): string {
  const { responsive, lazy, "never-shown-on-load": never } = total.cases;
  return `loaded but not shown: ${total.count} video(s), ${kb(total.bytes)}/view (responsive ${responsive}, lazy ${lazy}, never shown on load ${never}); not in the savings`;
}

/**
 * The loaded-but-not-shown line of the PR comment for videos: all ok pages together. Each page counts its own files (a file
 * shared between two pages is two files' bytes), as hiddenPagesLine does for images.
 */
export function hiddenVideoPagesLine(results: PageResult[]): string | undefined {
  const totals: { count: number; bytes: number; cases: Record<HiddenAction, number> } = {
    count: 0,
    bytes: 0,
    cases: { responsive: 0, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 },
  };
  for (const page of results) {
    if (page.status !== "ok") continue;
    const total = hiddenVideoTotalOf(page.videos ?? []);
    if (total === undefined) continue;
    totals.count += total.count;
    totals.bytes += total.bytes;
    for (const key of Object.keys(totals.cases) as (keyof typeof totals.cases)[]) totals.cases[key] += total.cases[key];
  }
  if (totals.count === 0) return undefined;
  return hiddenVideoLine(totals);
}

/** A video's encode in one phrase: the encode at its width with its bytes, or why it was not encoded. */
export function videoStatusOf(video: VideoRecord): string {
  const e = video.estimate;
  if (e === undefined) return `not encoded: ${safeText(reasonText(video.notEncoded ?? "no passing quality"))}`;
  return `${codecName(e.codec)} CRF ${e.quality}${qualityApprox(e)}, ${e.width}px, ${kb(e.bytes)} ${estLabel(e)}`;
}

/** One video as a row of a page's Video section: its place (quoted by the caller), its bytes, and its encode or reason. */
export function videoRowOf(video: VideoRecord, quote: (text: string) => string): string {
  return `${quote(videoWhere(video))}: ${kb(video.bytes.perView)}/view, ${kb(video.bytes.perPlay)}/play; ${videoStatusOf(video)}`;
}

/** What the bytes per view are, as a hint says it: the autoplay full file, the bytes seen in the scan, or none. */
function viewBasisOf(video: VideoRecord): string {
  const b = video.bytes;
  if (b.perViewBasis === "full-file") return "autoplay: full file";
  if (b.perViewBasis === "none") return "not loaded before play";
  return b.browserDependent ? "preload=auto: browser-dependent, bytes seen in the scan" : "bytes seen in the scan";
}

/**
 * The bytes per view of a width plan (audit), est. (scaled): each viewport's bytes at its width are the encode's bytes times
 * (w / w_encoded)², the pixel ratio, and the per-view share of the file. They are summed over the viewports and divided by
 * their count, the same average the image savings use. Without an encode, "not encoded" and the reason.
 */
function bytesAtPlan(video: VideoRecord, plan: WidthPlan): string {
  const est = video.estimate;
  if (est === undefined || video.bytes.perPlay <= 0) {
    return `not encoded${video.notEncoded !== undefined ? `: ${safeText(reasonText(video.notEncoded))}` : ""}`;
  }
  if (plan.perViewport.length === 0) return "-";
  const ratio = video.bytes.perView / video.bytes.perPlay;
  const total = plan.perViewport.reduce((sum, v) => sum + est.bytes * (v.width / est.width) ** 2 * ratio, 0);
  return `${kb(total / plan.perViewport.length)}/view est. (scaled)`;
}

/** Audit: each viewport's need, and the bytes per view at one, two and three widths. No pick: the agent chooses. */
function widthOptionLines(options: WidthPlan[]): string[] {
  const lines: string[] = [];
  const first = options[0];
  if (first !== undefined && first.perViewport.length > 0) {
    lines.push(`   viewports: ${first.perViewport.map((v) => `${JSON.stringify(safeText(v.viewport))} needs ${v.need}px`).join(", ")}`);
  }
  lines.push("   widths → bytes/view (audit: no pick)");
  return lines;
}

/**
 * The line that says a video's served width is capped at its file's own: a viewport needs more than the file has, and the
 * plan serves the file's width. Undefined when no viewport is capped (or the file's width is not known).
 */
export function videoSourceCapLine(video: VideoRecord): string | undefined {
  const source = video.probe?.width;
  const plan = video.widths;
  if (plan === undefined || source === undefined || !(source > 0)) return undefined;
  // The plan's needs are already capped at the file's width, so the need is taken from the boxes: what the page shows.
  const need = Math.max(0, ...video.perViewport.filter((v) => v.boxWidth > 0).map((v) => Math.ceil(v.boxWidth * v.dpr)));
  if (!(need > source) || !plan.perViewport.some((row) => row.width === source)) return undefined;
  return sourceCapLine(need, source, source);
}

/** Scan: the `<source>` list of the planned widths, AV1 then H.264 for each, with the encode's CRF and bytes at its width. */
function targetLines(video: VideoRecord, plan: WidthPlan): string[] {
  if (plan.containerDriven) {
    return plan.perViewport.map((row) => {
      const box = video.perViewport.find((v) => v.viewport === row.viewport);
      const boxText = box !== undefined ? `box ${box.boxWidth} px at ${box.dpr}x` : "box not read";
      return `     viewport ${JSON.stringify(safeText(row.viewport))}: ${boxText}, serve ${row.width}px`;
    });
  }
  const est = video.estimate;
  const lines: string[] = [];
  for (const source of plan.sources) {
    const media = source.media !== undefined ? `media="${source.media}" ` : "";
    for (const kind of ["av1", "h264"] as const) {
      const codec = kind === "av1" ? "av1-mp4" : "h264-mp4";
      const label = kind === "av1" ? "AV1" : "H.264";
      // Every source names the exact encoder settings an agent runs: the estimate's codec, preset and CRF. At the estimate's
      // own width that is measured; at another width the same settings apply, which is not measured there.
      const same = est !== undefined && est.codec === codec ? est : undefined;
      let at: string;
      if (same !== undefined && same.width === source.width) {
        at = ` ${label} MP4 (${encoderRecipe(codec, same)}), CRF ${same.quality}${qualityApprox(same)}, ${same.width}px, ${kb(same.bytes)} ${estLabel(same)}`;
      } else if (same !== undefined) {
        at = ` ${label} MP4 (${encoderRecipe(codec, same)}), CRF ${same.quality}${qualityApprox(same)}, ${source.width}px: same settings, not measured at this width`;
      } else if (kind === "h264") {
        at = ` H.264 MP4 (${H264_RECIPE}), ${source.width}px: not measured (no H.264 encode for this video)`;
      } else {
        at = ` AV1 MP4 (libsvtav1 -preset 10 -pix_fmt yuv420p -movflags +faststart), CRF not measured: no AV1 encode passed for this video`;
      }
      lines.push(`     <source ${media}src="…-${source.width}.${kind}.mp4" type="${kind === "av1" ? AV1_TYPE : H264_TYPE}">${at}`);
    }
  }
  return lines;
}

/**
 * The lines of one video's hint: where and the bytes; the levers of the encode (audio, resolution, re-encode, one line each
 * with its bytes per play; never a quality line, as the encode's quality is the re-encode); the loading, codec and poster
 * levers; the target sources (or the widths table in audit); the evidence; and the saving. Without steps, the target and its
 * bytes only. Without an encode, the reason.
 */
/**
 * The host a video is hosted on, when its file is on another site than its page; undefined for the page's own site. A relative
 * source is the page's own file.
 */
export function hostedOnOf(video: VideoRecord): string | undefined {
  let absolute: string;
  try {
    absolute = new URL(video.src, video.page).href;
  } catch {
    return undefined;
  }
  if (isFirstParty(video.page, absolute)) return undefined;
  return new URL(absolute).host;
}

/** The loading lever's line: the preload's bytes per view and the action (the markup's own attribute). */
function loadingLineOf(video: VideoRecord): string {
  const loading = video.levers.loading as NonNullable<VideoRecord["levers"]["loading"]>;
  const attr = video.attributes.preload === "" ? "no preload attribute" : `preload=${JSON.stringify(safeText(video.attributes.preload))}`;
  const action = video.attributes.autoplay
    ? "autoplay fetches the file on load: lazy-load the video until it is in view"
    : loading.belowFold
      ? 'below the fold: set preload="none"'
      : 'set preload="metadata"';
  return `   loading: ${attr} loads ${kb(loading.perViewBytes)}/view before play: ${action}`;
}

export function videoLines(video: VideoRecord, rank = 1): string[] {
  const lines = [`${rank}. ${safeText(video.id)}  ${JSON.stringify(safeText(videoWhere(video)))}  ${safeText(video.page)}`];
  lines.push(`   bytes: ${kb(video.bytes.perView)}/view (${viewBasisOf(video)}), ${kb(video.bytes.perPlay)}/play`);
  if (video.hidden !== undefined) lines.push(...videoHiddenLines(video.hidden));
  // A video no viewport shows has no claim: no encode, source, width, loading or codec line, only its hidden fix.
  if (video.hidden !== undefined && video.hidden.shownIn.length === 0) {
    lines.push(`   not encoded: ${reasonText(NEVER_SHOWN)}`);
    return lines;
  }
  // A file on another site is labelled by its host, not as the site's own. Its encode is the same measurement; the hint is worded for a
  // file this site does not serve itself (svelte-dev 5: a sveltejs.github.io file was called self-hosted).
  const host = hostedOnOf(video);
  if (host !== undefined) lines.push(`   hosted on ${safeText(host)}`);
  const est = video.estimate;
  if (est !== undefined && video.steps !== undefined) {
    const s = video.steps;
    lines.push(`   audio: drop the track (muted video): saves ${kb(s.audio)}/play est.`);
    lines.push(`   resolution: serve ${est.width}px: saves ${kb(s.resolution)}/play est.`);
    lines.push(
      host !== undefined
        ? `   re-encode and re-upload it, or ask the host (${codecName(est.codec)} CRF ${est.quality}): saves ${kb(s.codec)}/play est.`
        : `   re-encode (${codecName(est.codec)} CRF ${est.quality}): saves ${kb(s.codec)}/play est.`,
    );
  }
  if (video.levers.loading !== undefined) lines.push(loadingLineOf(video));
  if (video.levers.codec !== undefined) lines.push("   codec: no AV1 source: serve AV1 first, H.264 fallback");
  if (video.levers.posterMissing === true) lines.push('   poster: none: add poster="<first frame>" (audited as an image)');
  for (const note of video.levers.info) lines.push(`   info: ${safeText(note)}`);
  if (video.widthOptions !== undefined) {
    lines.push(...widthOptionLines(video.widthOptions));
    for (const plan of video.widthOptions) {
      lines.push(`     ${plan.widths.length} width(s): ${plan.widths.map((w) => `${w}px`).join(", ")} → ${bytesAtPlan(video, plan)}`);
    }
  } else if (video.widths !== undefined) {
    lines.push(...targetLines(video, video.widths));
    const cap = videoSourceCapLine(video);
    if (cap !== undefined) lines.push(cap);
  }
  if (est !== undefined) lines.push(`   evidence: ${evidenceOf(est)}`);
  else if (video.notEncoded !== undefined) lines.push(`   not encoded: ${safeText(reasonText(video.notEncoded))}`);
  if (est !== undefined && video.steps !== undefined) {
    const s = videoSavingOf(video);
    lines.push(`   saves ${kb(s.view)}/view est., ${kb(s.play)}/play est. ${SAMPLE_NOTE}`);
  } else if (est !== undefined) {
    lines.push(`   ${SAMPLE_NOTE}`);
  }
  return lines;
}

/** The hints command's Video part: each video's hint, numbered. Empty with no video. */
export function renderVideoHints(videos: VideoRecord[]): string {
  if (videos.length === 0) return "";
  const body = videos.flatMap((video, i) => videoLines(video, i + 1));
  return `${videos.length} video(s) on the page(s):\n${body.join("\n")}\n`;
}

/**
 * The line that says where the sources of a file came from: the dev page it was located on, or, when hinted images still
 * have no file:line, the command that locates them. Undefined when every hint has its source.
 */
export function locateNoteOf(result: PageResult, hints: Hint[], label?: string): string | undefined {
  const l = cleanLocate(result.locate);
  // A page with no flagged image has nothing to locate: no line (the "0 of 0" line used to repeat once per page).
  if (l !== undefined && l.flagged > 0) {
    // Only a flagged image with a resolved project file and line counts: a joined element whose dev build gave no file is not located.
    const resolved = resolvedCountOf(result.images ?? []);
    const where = label === undefined ? "" : ` (${safeText(label)})`;
    return `located at ${safeText(l.viewport)}${where}: ${resolved} of ${l.flagged} flagged image(s) have a file:line (from the dev page, or from a text search of the project: see each hint; the others: see scan --locate-only)`;
  }
  const without = hints.filter((h) => h.file === undefined).length;
  if (without === 0) return undefined;
  const where = label === undefined ? "" : `${safeText(label)}: `;
  return `${where}${without} of ${hints.length} image(s) have no file:line: locate them on the dev server (scan <dev-url> --locate-only --from <this file>)`;
}

/** The site's images.qualities plan as JSON (null when there is none). The savings are per view, in bytes, and approximate. */
function planJson(plan: QualityCapPlan | undefined): object | null {
  if (plan === undefined) return null;
  return {
    values: plan.values,
    maxValues: plan.maxValues,
    images: plan.images,
    approx: true,
    estKeptBytes: Math.round(plan.kept),
    estTotalBytes: Math.round(plan.total),
  };
}

/** The videos of the selected pages, for the hints command (none when a --component filter is given: videos have no sizes). */
function videosOf(results: PageResult[], args: HintsArgs): VideoRecord[] {
  if (args.component !== undefined) return [];
  const page = args.page?.toLowerCase();
  return results.flatMap((r) => r.videos ?? []).filter((v) => page === undefined || v.page.toLowerCase().includes(page));
}

/** The resource findings of the selected pages, one row per finding with its page (the JSON's `resources`). */
function resourceRowsOf(results: PageResult[]): { page: string; kind: string; url: string; bytes: number; savedBytes: number; estimate: boolean; title: string; fix: string[] }[] {
  return results.flatMap((r) => (r.resources ?? []).map((f) => ({ page: r.url, kind: f.kind, url: f.url, bytes: f.bytes, savedBytes: f.savedBytes, estimate: f.estimate, title: f.title, fix: f.fix })));
}

/** The text block of the resource findings, one heading per page that has any (none when no page has any). */
function renderResourceHints(results: PageResult[]): string {
  const pages = results.filter((r) => (r.resources ?? []).length > 0);
  if (pages.length === 0) return "";
  const body = pages.flatMap((r) => [
    `${pathOf(r.url)} (resources)`,
    ...resourceLinesOf(r.resources ?? [], (text) => safeText(text), { srcsetHints: (r.images ?? []).some((i) => i.fix.srcset !== undefined) }),
  ]);
  return `${body.join("\n")}\n`;
}

/** `imgtune hints <scan.json> [<scan.json> ...] ...`: reads the pages' scan files, returns the text or JSON to print. */
export async function hintsCommand(argv: string[], cwd: string): Promise<{ output: string; exitCode: number }> {
  const args = parseHintsArgs(argv);
  const results: PageResult[] = [];
  for (const file of args.files) {
    let result: PageResult;
    try {
      result = JSON.parse(await readFile(resolve(cwd, file), "utf8")) as PageResult;
    } catch (err) {
      throw new Error(`cannot read ${safeText(file)} as a scan file: ${(err as Error).message}`);
    }
    if (!Array.isArray(result.images)) {
      throw new Error(`${safeText(file)} has no image records: scan it with this version of imgtune`);
    }
    // The file's locate block is checked before anything prints it (a block that is not usable is dropped).
    results.push({ ...result, locate: cleanLocate(result.locate) });
  }
  // The site's images.qualities cap: over all the files given, and not when the framework's own --qualities list is given.
  const plan = args.qualities === undefined ? planQualityCap(results, args.maxQualities) : undefined;
  const perPage = results.map((result) => ({ result, hints: hintsOf(result, args.qualities, plan) }));
  const all = perPage.flatMap((p) => p.hints);
  // Several pages: each page's line names the page, so two lines are never the same text.
  const notes = perPage.map((p) => locateNoteOf(p.result, p.hints, results.length > 1 ? pathOf(p.result.url) : undefined)).filter((n): n is string => n !== undefined);
  if (plan !== undefined) notes.push(qualitiesLine(plan));
  // Sizes proposals the scan dropped because their predicted outcome adds bytes (or saves none): not hints, but counted.
  const dropped = results.reduce((sum, r) => sum + (r.images ?? []).filter((i) => i.fix?.noSaving !== undefined).length, 0);
  if (dropped > 0) notes.push(`${dropped} sizes proposal(s) left out: no saving (their predicted outcome adds bytes or changes nothing)`);
  const filtered = selectHints(all, { ...args, limit: Number.MAX_SAFE_INTEGER, offset: 0 });
  const videos = videosOf(results, args);
  const resourceRows = resourceRowsOf(results);
  if (args.top !== undefined) {
    const top = groupHints(filtered).slice(0, args.top);
    if (args.format === "json") {
      return { output: `${JSON.stringify({ top: top.map((g, i) => ({ rank: i + 1, key: g.key, saved: g.saved, images: g.hints.length, pages: g.pages.map((p) => pathOf(p)), file: g.hints[0].file ?? null, line: g.hints[0].line ?? null, component: g.hints[0].component, sizes: combinedSizes(g), srcset: groupSrcsetOf(g) ?? null })), qualities: planJson(plan) }, null, 2)}\n`, exitCode: 0 };
    }
    return { output: `${notes.length > 0 ? `${notes.join("\n")}\n` : ""}${renderTop(top)}${renderVideoHints(videos)}${renderResourceHints(results)}`, exitCode: 0 };
  }
  // JSON is not cut to the text default: it is all of it unless --limit is passed, and `truncated` says whether it is.
  const jsonLimit = args.limitGiven ? args.limit : Number.MAX_SAFE_INTEGER;
  if (!args.flat) {
    // Grouped (the default): --limit and --offset count call sites, so a batch is whole call sites.
    const groups = groupHints(filtered);
    const selectedGroups = groups.slice(args.offset, args.offset + (args.format === "json" ? jsonLimit : args.limit));
    if (args.format === "json") {
      const body = {
        page: results.length === 1 ? results[0].url : undefined,
        pages: results.map((r) => r.url),
        located: results.length === 1 ? results[0].locate ?? null : undefined,
        groups: groups.length,
        images: filtered.length,
        offset: args.offset,
        limit: args.limitGiven ? args.limit : null,
        truncated: args.offset + selectedGroups.length < groups.length,
        qualities: planJson(plan),
        callSites: selectedGroups.map((group) => ({
          key: group.key,
          file: group.hints[0].file,
          line: group.hints[0].line,
          component: group.hints[0].component,
          count: group.hints.length,
          pages: group.pages.map((p) => pathOf(p)),
          saved: group.saved,
          ...(group.hints.some((h) => h.lcp === true) ? { lcp: true } : {}),
          sizes: combinedSizes(group),
          sizesFitted: groupSizesOf(group) ?? null,
          srcset: groupSrcsetOf(group) ?? null,
          callers: callerMapOf(group) ?? null,
          ids: group.hints.map((h) => h.id),
          hints: group.hints,
        })),
        ...(videos.length > 0 ? { videos } : {}),
        ...(resourceRows.length > 0 ? { resources: resourceRows } : {}),
      };
      return { output: `${JSON.stringify(body, null, 2)}\n`, exitCode: 0 };
    }
    const text = `${renderGroups(selectedGroups, groups.length, filtered.length, args.offset, args.page)}${renderVideoHints(videos)}${renderResourceHints(results)}`;
    return { output: notes.length > 0 ? `${notes.join("\n")}\n${text}` : text, exitCode: 0 };
  }
  const selected = selectHints(all, args.format === "json" ? { ...args, limit: jsonLimit } : args);
  if (args.format === "json") {
    const body = {
      page: results.length === 1 ? results[0].url : undefined,
      pages: results.map((r) => r.url),
      located: results.length === 1 ? results[0].locate ?? null : undefined,
      total: filtered.length,
      offset: args.offset,
      limit: args.limitGiven ? args.limit : null,
      truncated: args.offset + selected.length < filtered.length,
      qualities: planJson(plan),
      hints: selected,
      ...(videos.length > 0 ? { videos } : {}),
      ...(resourceRows.length > 0 ? { resources: resourceRows } : {}),
    };
    return { output: `${JSON.stringify(body, null, 2)}\n`, exitCode: 0 };
  }
  const text = `${renderHints(selected, filtered.length, args.offset, args.page)}${renderVideoHints(videos)}${renderResourceHints(results)}`;
  return { output: notes.length > 0 ? `${notes.join("\n")}\n${text}` : text, exitCode: 0 };
}

/** How many hints the PR comment lists. */
export const COMMENT_HINTS = 10;
/** Longest value shown in the comment, before JSON quoting and escaping. */
const COMMENT_FIELD = 80;
/** Longest text one field may take after quoting (a capped value, JSON-quoted, is far shorter). */
const COMMENT_QUOTED_LIMIT = 1000;

/** The hints of a PR comment: the top `limit` across the pages, one line each, and the number of hints in all. */
export function commentHints(results: PageResult[], limit = COMMENT_HINTS, maxQualities?: number): { total: number; lines: string[] } {
  const ok = results.filter((r) => r.status === "ok");
  const plan = planQualityCap(ok, maxQualities);
  const all = ok.flatMap((r) => hintsOf(r, undefined, plan));
  const top = selectHints(all, { limit, offset: 0 });
  return { total: all.length, lines: top.map((hint, i) => `${i + 1}. ${commentLine(hint)}`) };
}

/** The loaded-but-not-shown line of the PR comment: all ok pages together (the same numbers as the text output). */
export function hiddenPagesLine(results: PageResult[]): string | undefined {
  const pages = results.filter((r) => r.status === "ok" && r.hidden !== undefined);
  if (pages.length === 0) return undefined;
  const totals: HiddenPage = { images: 0, bytesPerView: 0, cases: { responsive: 0, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 } };
  for (const page of pages) {
    const hidden = page.hidden as HiddenPage;
    totals.images += hidden.images;
    totals.bytesPerView += hidden.bytesPerView;
    for (const key of Object.keys(totals.cases) as (keyof HiddenPage["cases"])[]) totals.cases[key] += hidden.cases[key];
  }
  return hiddenSummaryLine(totals);
}

/**
 * A page-derived value in the comment: capped at COMMENT_FIELD characters, then JSON-quoted the way the CLI text prints it
 * (so an instruction inside a name stays a quoted string). The block is fenced, and GitHub does not decode entities inside
 * a fence, so there is no entity escaping here. Instead every backtick becomes an apostrophe: no value can close the fence.
 */
function quoted(value: string): string {
  const capped = value.length > COMMENT_FIELD ? `${value.slice(0, COMMENT_FIELD - 3)}...` : value;
  return safeText(JSON.stringify(capped), COMMENT_QUOTED_LIMIT).replace(/`/g, "'");
}

/** One hint as a line of the comment's fenced block. Every page-derived value goes through `quoted`. */
function commentLine(hint: Hint): string {
  const location =
    hint.file !== undefined
      ? `${quoted(`${hint.file}:${hint.line ?? 0}`)}${locationNote(hint)}`
      : quoted(hint.component[0] ?? hint.selector);
  const component = hint.file !== undefined && hint.component[0] !== undefined ? ` (${quoted(hint.component[0])})` : "";
  const sizes =
    hint.vendor !== undefined
      ? `third-party host ${quoted(hint.vendor.host)} serves the variants`
      : hint.srcset !== undefined
      ? `serve variants at ${srcsetWidthLabel(hint.srcset.widths)}`
      : hint.width !== undefined
        ? `width ${hint.width}px`
        : `sizes ${quoted(hint.sizes.current ?? "none")} -> ${quoted(hint.sizes.proposed ?? "-")}`;
  const parts: (string | undefined)[] = [
    hint.lcp === true ? `LCP image (${(hint.lcpViewports ?? []).map((v) => quoted(v)).join(", ")})` : undefined,
    `${savesText(hint)}, +${kb(hint.bytes.addedForSharpness)} sharpness${hint.sharpnessApprox === true ? " est." : ""}`,
    `${location}${component}`,
    hint.alt !== undefined ? `alt ${quoted(hint.alt)}` : undefined,
    `page ${quoted(pathOf(hint.page))}`,
    sizes,
    hint.quality ? `quality ${hint.quality.current}${hint.quality.target !== undefined ? ` -> ${hint.quality.target}` : ""}` : undefined,
    hint.qualityNote !== undefined ? quoted(hint.qualityNote) : undefined,
    hint.sizesAuto !== undefined ? `sizes auto alternative ${quoted(hint.sizesAuto)}` : undefined,
    hint.format && hint.format.best && hint.format.best !== hint.format.current ? `format ${quoted(hint.format.current ?? "?")} -> ${quoted(hint.format.best)}` : undefined,
    `rung ${hint.rung}`,
    `id ${quoted(hint.id)}`,
  ];
  return parts.filter((part): part is string => part !== undefined).join("; ");
}

/** The host and path of a page URL (no query): what a comment shows of a page. */
function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

export { urlParamsOf } from "./candidates.js";

// The per-image fix records of a scan (`images[]`): one entry per distinct image element, merged across viewports, with
// its locator, what it can be tuned by, what it is served, its layout chain, the fix it gets and the evidence for it.
// Built from the instances the page analysis already measured: no measurement happens here.

import { sha1 } from "./atomic.js";
import { ESTIMATE_MIN_SAVING_BYTES } from "./estimate-jobs.js";
import {
  deriveSizesFromLayout,
  sameStructure,
  slotAt,
  type FormulaPoint,
  type LayoutNode,
  type SizesBasis,
  type SizesBranch,
  type SizesResult,
} from "./layout.js";
import { COMPONENT_NAME, loaderName, sanitizeText, urlPattern, type LocatorKind, type LocatorVia, type OwnerSource } from "./locate.js";
import { allSrcsetOf, plainGrowthOf, sizeCheckSrcsetOf, srcsetWidthsOf, undersizedProposal, urlCarriedParts, urlParamsOf, type ProposalPoint } from "./candidates.js";
import { sizesBranchAt, sizesSlotAt } from "./sizes.js";
import { parseSrcset } from "./srcset-parse.js";
import { isFirstParty } from "./third-party.js";
import type { HiddenReason, Instance, ObservedImage, ViewportObservation } from "./remote.js";
import { SCAN_DELTA } from "./remote.js";
import { animatedTarget } from "./media-model.js";
import type { AnimatedFix } from "./video-analysis.js";
import type { VectorFix } from "./vector-art.js";

export type { SizesBasis, SizesBranch };

/** The first path segment of a harness route: a page the agent adds to measure a component in isolation. */
export const HARNESS_SEGMENT = "__imgtune";

/** The evidence rung a scanned page's measurements earn (see DECISIONS: measured-page > measured-harness). */
export type MeasuredRung = "measured-page" | "measured-harness";

/**
 * The rung of a page's measurements: a harness route (`/__imgtune/<component>`) measures the component in isolation, not
 * the page the user sees, so its records are `measured-harness`. Any other scanned URL is `measured-page`.
 */
export function rungOfPage(pageUrl: string, harness = false): MeasuredRung {
  if (harness) return "measured-harness";
  try {
    return new URL(pageUrl).pathname.split("/")[1] === HARNESS_SEGMENT ? "measured-harness" : "measured-page";
  } catch {
    return "measured-page";
  }
}

export interface ImageLocator {
  /** Component names, nearest first (dev builds of React only). */
  component: string[];
  /** Project-relative source file and line of the element (dev builds, through the source map). */
  file?: string;
  /**
   * How the file:line was found: `react-dev` (the React owner's source, or its stack through the source map), or
   * `prod-sourcemap` (a production build: the owner component's definition, through its chunk's source map).
   */
  via?: LocatorVia;
  /** For a text search: the key that found the line, "sizes" for the sizes attribute, "name" for a URL, asset or rendition (see locate-text). */
  textVia?: "sizes" | "name";
  line?: number;
  /**
   * The check of the resolved file:line (see LocatorKind). `image`: the line renders the image, so the source is verified.
   * `owner`: the line is the call site of the component that renders the image; the image is inside that component.
   * `unread` and `unchecked`: the project file was not read (a non-local page, or no project file here).
   */
  kind?: LocatorKind;
  /** True only when the source was read from a local project and its line renders an image (kind `image`). */
  verified?: boolean;
  testid?: string;
  alt?: string;
  selector: string;
  /** The image's class attribute. */
  classes: string;
  /** The loader URL with w, q and the CDN transform taken out. */
  urlPattern?: string;
  /** next-default, a CDN's adapter name, cdn:<host>, plain-img, or unknown. */
  loader: string;
  /**
   * The project owner chain above the element, nearest first (dev builds of React; see OwnerSource). Its first entry is
   * file:line. The caller map (hints.ts) reads the entries above the first.
   */
  ownerChain?: OwnerSource[];
  /**
   * Where to look in the project when no source file resolved (a server component has a name but no file:line): the
   * component, its likely file name, a glob, and the alt and URL pattern. Clues only: nothing is read from the project.
   */
  searchHints?: SearchHints;
}

export interface SearchHints {
  component?: string;
  /** The file the component would be in, as a pattern. */
  fileName?: string;
  /** The glob to search the project with. */
  glob?: string;
  alt?: string;
  urlPattern?: string;
}

/**
 * Names the scanned app gives a component it cannot name. They say nothing about the file, so they are never searched for
 * (the hint says "owner unknown" instead).
 */
export const OWNER_PLACEHOLDERS: ReadonlySet<string> = new Set(["UnknownOwner", "Unknown", "Anonymous"]);

/** The search clues of an element without a resolved source; undefined when there are none. */
export function searchHintsOf(locator: Pick<ImageLocator, "component" | "alt" | "urlPattern">): SearchHints | undefined {
  const hints: SearchHints = {};
  const name = locator.component[0];
  if (name !== undefined && COMPONENT_NAME.test(name) && !OWNER_PLACEHOLDERS.has(name)) {
    hints.component = name;
    hints.fileName = `${name}.(tsx|jsx|ts|js)`;
    hints.glob = `**/${name}.*`;
  }
  if (locator.alt) hints.alt = locator.alt;
  if (locator.urlPattern) hints.urlPattern = locator.urlPattern;
  return Object.keys(hints).length > 0 ? hints : undefined;
}

export interface ImagePerViewport {
  viewport: string;
  /**
   * The element's place in the document among the page's <img> elements, at this viewport. The locate join pairs elements
   * of one URL in this order. Absent in scans from before --locate-only: such a scan cannot be joined.
   */
  domIndex?: number;
  dpr: number;
  renderedCssPx: number;
  /**
   * Device pixels the image is needed at, capped at the known source width (the scan's `needed`): what the estimate and the variants use.
   * Without a known source it is the layout's need.
   */
  neededPx: number;
  /** Device pixels the layout wants at this viewport, whole (the scan's `wanted`). The undersized rule judges the served file against it. */
  wantedPx?: number;
  /**
   * The largest file the page offers is below the display's need (up to the uncapped need, at this viewport's DPR). Not the
   * undersized flag: that is the browser picking a too-small candidate when a larger one exists (val4 react-dev 2).
   */
  belowNeed?: { largestPx: number; wantedPx: number };
  /** Pixel width of the served file, when it was decoded. */
  servedPx?: number;
  servedBytes: number;
  /** The `sizes` value the browser resolved at this viewport, in CSS px (undefined without sizes). */
  sizesResolvedPx?: number;
  /** The media condition of the sizes branch that matched, or "default". */
  sizesMatchedCondition?: string;
  /** Served pixels per device pixel needed. Above 1 the file is larger than the screen can show. */
  overFetchRatio?: number;
  undersized: boolean;
  /** The element's own file was received at this viewport. */
  loaded: boolean;
  /**
   * The element is the page's largest contentful paint at this viewport (read before the scroll; see lcp.ts). Absent in
   * scans from before this field, and at a viewport whose LCP was not read (a resized viewport of --shared-loads).
   */
  lcp?: boolean;
  /** Why the element is not measured here (duplicate of another element, data URI, ...). */
  skipped?: string;
  /** The browser loaded the file but the element is not shown at this viewport (see HiddenReason). */
  hidden?: HiddenReason;
}

export interface ImageFix {
  sizes?: { value: string; basis: SizesBasis; rung: MeasuredRung; branches: SizesBranch[] };
  /** The resize bytes are a local estimate for an unreadable srcset candidate (approx), booked only with the kept sizes change. */
  resizeEst?: true;
  /** Plain images: the device pixel width the file needs at the reference viewport. */
  width?: number;
  /**
   * A plain image with no srcset (see isPlainNoSrcset): the saving is a resize, and the fix is variant files at these widths
   * (device px) with a srcset and a sizes value. `largest` is the largest device px any viewport needs; `sizes` is the
   * measured sizes value, when one passed the check.
   * `source` and `display`: a layout that wants more device px than the file has (see remote.ts baseline) gets the file's width and
   * the wanted width. The variants stop at the file's width, so they do not cover `display`.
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
  quality?: {
    /** The max of the per-image targets of the group, per served format (the group rule). */
    perFormat: Record<string, number>;
    groupRule: "max-of-targets";
    /** The group (a component, or the URL pattern) the maximum comes from, and how many images were scored in it. */
    group: string;
    samples: number;
    current: number;
    qualityAssumed: boolean;
  };
  /**
   * The lossless AVIF target (JPEG/PNG only, format "avif"): the lowest AVIF quality that meets the bar, the max over the group's
   * scored images, with the group and the sample count. It is not a quality of the served format, so it never enters
   * `quality.perFormat` and is not snapped or capped by --qualities.
   */
  avif?: { quality: number; group: string; samples: number };
  format?: string;
  /**
   * An image on another site whose URL has no width parameter (`tunable.width` false, see vendorHostOf): the host serves its
   * variants and format, so no srcset, sizes, width or format line is the repo's to apply. Its saving stays counted in the
   * totals, as it was before (the owner can fix it at the host). `saved` is the same saving, kept here for the host line.
   */
  vendor?: { host: string; saved: number };
  /**
   * Two numbers, never netted: bytes the fix saves per page view, and sharpness bytes it adds on undersized images. The
   * saving is split: `sizes` is the measured saving of the smaller srcset candidate (exact), `resize` the saving of a
   * smaller file at the same format for a plain image with no srcset (est.), and `quality` the estimated quality and
   * format saving on top of it (est.). sizes + resize + quality = saved; resize is absent except for those plain images.
   */
  bytes: {
    saved: number;
    addedForSharpness: number;
    sizes?: number;
    quality?: number;
    resize?: number;
    /** The bytes served per page view of the element's file, before the fix (mean over the viewports that show it). */
    served?: number;
  };
  /**
   * Set when the re-encode gains too little to claim (see keepIfWellCompressed): the file is already well compressed, and its
   * sizes and resize savings stay. The format is the current one; no quality or format change is proposed.
   */
  keep?: "well-compressed";
  /**
   * The measured AVIF ratio of a lossless served file (JPEG/PNG, static GIF): the median of the members' qualityRatio at SCAN_DELTA
   * (remote.ts). 1 minus it is the AVIF gain. Set only when the AVIF advice was scored (see keepIfWellCompressed).
   */
  avifRatio?: number;
  /**
   * Below need with no wider real file: the bytes a larger variant would add per view, as an estimate. Shown in the hint, never counted
   * in addedForSharpness (the fix is a new file the page does not serve).
   */
  belowNeedAdds?: number;
  /** "approx": addedForSharpness is an upscale estimate (no measured file is wider than the one served). Absent when measured. */
  sharpnessApprox?: true;
  /** The URL carries the resize part of the proposal but not the format: the format advice stays (no saving of its own). */
  formatPending?: true;
  /** The source file's width, when it is known (an Astro href's origWidth, or an original file's own width). See Instance.sourcePx. */
  sourcePx?: number;
  /**
   * Set when the proposed sizes was dropped: its predicted outcome adds at least as many bytes as it saves (or saves none), so
   * it is not a saving. `sizes` is then absent (see sizes-outcome.ts).
   */
  noSaving?: string;
  /**
   * A CDN's auto quality (Cloudinary q_auto): `handled` when its est. quality saving is below the share that makes it worth
   * an explicit quality (see CDN_AUTO_QUALITY_SHARE). `saved` is the group's est. quality saving per view, which is left out
   * of `bytes` when handled, and named in the hint otherwise.
   */
  cdnQuality?: { handled: boolean; saved: number };
  /** The format is negotiated by the CDN (f_auto, auto=format) on a jpeg or png: no format saving is counted or proposed. */
  formatHandled?: true;
  /**
   * An animated image (GIF, animated WebP or APNG): its animation, and the encode it is a candidate for (see
   * video-analysis.ts). Absent for a still image. Its bytes stay in the image totals.
   */
  animated?: AnimatedFix;
  /**
   * A still raster that looks like vector art (flat colours): its flatness, and the traced SVG when the vector check ran (see
   * vector-art.ts and vector-phase.ts). Absent for a photo-like image.
   */
  vector?: VectorFix;
}

/**
 * Whether a served format takes the lossless rules (a local resize and the AVIF proposal): a jpeg or png, or a static GIF
 * (a palette file, judged as a PNG). An animated GIF does not: its saving is an encode.
 */
export function losslessServed(format: string | undefined, animated: boolean): boolean {
  return format === "jpeg" || format === "png" || (format === "gif" && !animated);
}

/**
 * The byte fields once the URL carries the resize part: that part is zeroed and nothing else changes. The quality and the sizes parts stay,
 * and so does the sharpness (Fable review 3 on f6c1929).
 */
export function withCarriedResize(bytes: ImageFix["bytes"]): ImageFix["bytes"] {
  const resize = bytes.resize ?? 0;
  if (!(resize > 0)) return bytes;
  const resized = Math.min(resize, bytes.saved);
  return { ...bytes, saved: bytes.saved - resized, resize: resize - resized };
}

/** The fix of a loaded-but-not-shown element, by case (see HiddenFix.action). */
export type HiddenAction = "responsive" | "lazy" | "render-on-demand" | "never-shown-on-load";

/**
 * An element (an image, or a CSS background layer) the browser loaded that is not shown on load at some viewports. Its bytes
 * are reported apart from the savings: the saving of a hidden file is not counted in the page numbers.
 */
export interface HiddenFix {
  /** The reasons the element is hidden, over its hidden viewports, each once. */
  reasons: HiddenReason[];
  /** The element is in a tab panel, a hidden subtree, an aria-hidden one or a closed <details>, at a hidden viewport. */
  inPanel: boolean;
  /** The element is shown by a :hover rule (a hover swap) at a hidden viewport. */
  hover?: true;
  /**
   * Every hidden viewport clips the element with an overflow:hidden box that is not a scroll container (a transform or marquee track,
   * see HiddenEntry.bandHedged): the render-on-demand advice is hedged (lazy is not verified to defer it there).
   */
  bandHedged?: true;
  /**
   * The loaded file is a colour-scheme copy: shown only in the other scheme. "system": the system setting flips the copy, so
   * serving both through <picture media="(prefers-color-scheme: dark)"> loads one; counted in the totals. "class": a class toggles
   * it, informational only (kept in the record, not in the totals).
   */
  themeCopy?: "system" | "class";
  /** The clipping box is a carousel or marquee (by its class names): the advice may name one. */
  carousel?: true;
  /** The clipping box is collapsed (zero height, or a max-height under overflow hidden): hidden until it is opened. */
  collapsed?: true;
  /** The element is shown after an interaction (a tooltip, menu, dialog, popover or a closed-state wrapper a component opens). */
  revealed?: true;
  /** A hidden viewport was not re-read (past REVEAL_CAP), so the reason is the snapshot's and unverified. */
  unstable?: "unknown";
  /** The viewports where it is not shown on load. */
  viewports: string[];
  /** The viewports of the scan: `viewports` of them hide it. */
  of: number;
  /** The width of each viewport the element was seen at, by viewport name (the media condition of a responsive twin uses it). */
  widths: Record<string, number>;
  /** The viewports where it is shown on load (empty when it is never shown on load). */
  shownIn: string[];
  /**
   * The fix, by case: `responsive` (shown on load at some viewports and hidden at others: a responsive twin, serve one file per
   * viewport), `render-on-demand` (a clipped element that loading="lazy" does not defer: inside the vertical band, in an overflow:hidden
   * box that is not a scroll container, or already loading="lazy" and still loaded: render it on demand, never add lazy), `lazy` (a
   * clipped element lazy does defer, below the band or past the horizontal band of a scroll container; a tab copy or a closed details;
   * or a hover swap: loading="lazy", or load on demand), `never-shown-on-load` (no viewport shows it on load: remove it, or load it on
   * demand when the menu, modal or hover opens).
   */
  action: HiddenAction;
  /** The bytes per view the element downloads while it is not shown on load: the hidden viewports' bytes over all the viewports. */
  perViewBytes: number;
  /**
   * The element already has loading="lazy" and still downloads: it is within the browser's lazy-load distance of a hidden
   * viewport. Its fix is to render it on activation, not to add lazy again (see hiddenLines in hints.ts).
   */
  alreadyLazy?: true;
  /**
   * The file is the same file as an earlier record's at every hidden viewport (a repeated slide): its bytes are counted on that record
   * (attributeHiddenBytes), so this element's perViewBytes is 0. The value is the earlier record's id.
   */
  sharedWith?: string;
}

/** One viewport's entry of an element: its bytes and, when it is hidden there, why. */
export interface HiddenEntry {
  viewport: { name: string; width: number };
  bytes: number;
  hidden?: HiddenReason;
  /** A colour-scheme copy: "system" (the system setting shows the other copy) or "class" (a class toggle). See Instance.themeCopy. */
  themeCopy?: "system" | "class";
  inPanel: boolean;
  hover: boolean;
  revealed?: boolean;
  /** The element has loading="lazy" (absent for a background layer). */
  lazy?: boolean;
  /** The reading was not re-read (see HiddenFix.unstable). */
  unstable?: boolean;
  /** Inside the lazy band (both axes) at the snapshot: lazy loads it at once there (see HiddenFix.action "render-on-demand"). */
  inBand?: boolean;
  /** The band was measured against an overflow:hidden box: the deferral is unverified, so the advice is hedged. */
  bandHedged?: boolean;
  carousel?: boolean;
  collapsed?: boolean;
}

/** The hidden fix of an element from its entries (one per viewport it was measured at), or undefined when it is shown on load everywhere. */
export function hiddenFixCore(entries: HiddenEntry[], viewportCount: number): HiddenFix | undefined {
  const hidden = entries.filter((e) => e.hidden !== undefined);
  if (hidden.length === 0) return undefined;
  const reasons = [...new Set(hidden.map((e) => e.hidden).filter((r): r is HiddenReason => r !== undefined))];
  const inPanel = hidden.some((e) => e.inPanel);
  const hover = hidden.some((e) => e.hover);
  const revealed = hidden.some((e) => e.revealed === true);
  const unstable = hidden.some((e) => e.unstable === true);
  const shownIn = entries.filter((e) => e.hidden === undefined).map((e) => e.viewport.name);
  const alreadyLazy = hidden.some((e) => e.lazy === true);
  // A theme copy is a fix of its own only when every hidden viewport carries one; a system copy wins over a class copy.
  const copies = hidden.map((e) => e.themeCopy);
  const themeCopy = copies.every((c) => c !== undefined) ? (copies.includes("system") ? "system" : "class") : undefined;
  const onlyClipped = reasons.every((r) => r === "clipped");
  const lazyGroup = reasons.includes("clipped") || inPanel || hover || revealed;
  // Every hidden viewport clips the element with an overflow:hidden box that is not a scroll container (a transform or marquee track):
  // loading="lazy" does not defer it in practice, so it is rendered on demand (rc8: mantine-docs 1 and 2, primevue 1, vuetify-docs).
  const clipBoxed = hidden.every((e) => e.bandHedged === true);
  // A clipped element inside the vertical lazy band (on both axes, against its scroll container) is loaded by loading="lazy" at once.
  const inLazyBand = hidden.every((e) => e.inBand === true);
  const sideways = onlyClipped && !inPanel && !hover && !revealed;
  // An element already loading="lazy" that still loaded is within the browser's lazy distance: its fix is to render it, not add lazy again.
  const renderOnDemand = lazyGroup && (alreadyLazy || (sideways && (clipBoxed || inLazyBand)));
  // A responsive twin: shown on load somewhere, and hidden by a rule that is not a carousel's clipping.
  // A colour-scheme copy is a twin: the other scheme shows the same picture, so its action is responsive (its advice is themeCopyLines).
  const action: HiddenAction =
    themeCopy !== undefined || (shownIn.length > 0 && !onlyClipped)
      ? "responsive"
      : renderOnDemand
        ? "render-on-demand"
        : lazyGroup
          ? "lazy"
          : "never-shown-on-load";
  const bandHedged = action === "render-on-demand" && sideways && clipBoxed;
  const carousel = hidden.some((e) => e.carousel === true);
  const collapsed = hidden.some((e) => e.collapsed === true);
  // A theme copy is a fix of its own only when every hidden viewport carries one; a system copy wins over a class copy.
  return {
    ...(themeCopy !== undefined ? { themeCopy } : {}),
    reasons,
    ...(bandHedged ? { bandHedged: true as const } : {}),
    ...(carousel ? { carousel: true as const } : {}),
    ...(collapsed ? { collapsed: true as const } : {}),
    inPanel,
    ...(hover ? { hover: true as const } : {}),
    ...(revealed ? { revealed: true as const } : {}),
    ...(unstable ? { unstable: "unknown" as const } : {}),
    viewports: hidden.map((e) => e.viewport.name),
    of: viewportCount,
    widths: Object.fromEntries(entries.map((e) => [e.viewport.name, e.viewport.width])),
    shownIn,
    action,
    ...(alreadyLazy ? { alreadyLazy: true as const } : {}),
    perViewBytes: hidden.reduce((sum, e) => sum + e.bytes, 0) / viewportCount,
  };
}

/** The device px a viewport's instance wants: the uncapped need of a plain file, else its need. */
const wantedOf = (m: Instance): number => m.wanted ?? m.needed;

/** The hidden fix of an image element from its instances (one per viewport). */
export function hiddenFixOf(members: Instance[], viewportCount: number): HiddenFix | undefined {
  return hiddenFixCore(
    members.map((m) => ({
      viewport: { name: m.viewport.name, width: m.viewport.width },
      bytes: m.bytes,
      hidden: m.kind === "hidden" ? m.img.hidden : undefined,
      themeCopy: m.kind === "hidden" ? m.themeCopy : undefined,
      inPanel: m.img.inPanel === true,
      hover: m.img.hover === true,
      revealed: m.img.revealed === true,
      lazy: m.img.lazy === true,
      unstable: m.img.unstable === "unknown",
      inBand: m.img.inBand === true,
      bandHedged: m.img.bandHedged === true,
      carousel: m.img.carousel === true,
      collapsed: m.img.collapsed === true,
    })),
    viewportCount,
  );
}

/**
 * Attributes each loaded-but-not-shown byte to one record. A file is downloaded once per viewport however many elements show it (a carousel's
 * repeated slides), so at each viewport the file's bytes count once, on the first record that hides it there. Each record's
 * hidden.perViewBytes becomes its share (the per-view average over the viewports), a record whose file is counted on an earlier record
 * at every hidden viewport gets 0 and sharedWith, and the page total (hiddenTotalsOf) is the sum of the shares, so the page total and the
 * hints' bytes.notShown add up (mantine-docs-rc5 1).
 */
export function attributeHiddenBytes(records: ImageRecord[], viewportCount: number): void {
  const first = new Map<string, ImageRecord>();
  // A class copy (informational, not in the totals) never owns a shared file: the other records claim their files first (Fable review 7).
  const ordered = [...records].sort((a, b) => Number(a.hidden?.themeCopy === "class") - Number(b.hidden?.themeCopy === "class"));
  for (const r of ordered) {
    if (r.hidden === undefined) continue;
    const src = r.current.src ?? `#${r.id}`;
    let share = 0;
    let sharedWith: string | undefined;
    let claimed = 0;
    for (const p of r.perViewport) {
      if (p.hidden === undefined) continue;
      const key = `${src}\n${p.viewport}`;
      const owner = first.get(key);
      if (owner === undefined) {
        first.set(key, r);
        share += p.servedBytes;
        claimed++;
      } else if (owner !== r) {
        sharedWith ??= owner.id;
      }
    }
    r.hidden.perViewBytes = share / viewportCount;
    if (claimed === 0 && sharedWith !== undefined) r.hidden.sharedWith = sharedWith;
    else delete r.hidden.sharedWith;
  }
}

/**
 * The page's loaded-but-not-shown totals, counted over the records (one record per element or background layer, so the
 * count and the cases are the same unit). Undefined when no record is hidden.
 */
export function hiddenTotalsOf(records: ImageRecord[], viewportCount: number): HiddenPage | undefined {
  // A class copy is informational: kept in its record, left out of the totals (the system-setting fix does not apply to it).
  const hidden = records.flatMap((r) => (r.hidden !== undefined && r.hidden.themeCopy !== "class" ? [r] : []));
  if (hidden.length === 0) return undefined;
  const cases: Record<HiddenAction, number> = { responsive: 0, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 };
  for (const r of hidden) cases[r.hidden!.action]++;
  // The bytes are attributed per viewport (attributeHiddenBytes): each record's share counts its file once, so the sum is the page's.
  return {
    images: hidden.length,
    bytesPerView: hidden.reduce((sum, r) => sum + r.hidden!.perViewBytes, 0),
    cases,
  };
}

/** The loaded-but-not-shown totals of a page: the records that are hidden, their count, bytes per view and cases. */
export interface HiddenPage {
  /** The records (elements and background layers) that are hidden at some viewport. Equals the sum of `cases`. */
  images: number;
  /** Their files' bytes per view, each file counted once (records that share a URL share its bytes; not in the savings). */
  bytesPerView: number;
  cases: Record<HiddenAction, number>;
}

export interface ImageRecord {
  id: string;
  /** A CSS background layer (see backgrounds.ts). Absent for an <img>, srcset or picture element. */
  kind?: "css-background";
  page: string;
  locator: ImageLocator;
  tunable: { width: boolean; quality: boolean; reason?: string };
  current: {
    /** The URL the browser loaded at the reference viewport (recheck compares it to skip unchanged images). */
    src?: string;
    sizes?: string;
    srcsetCandidates: { url: string; width: number }[];
    quality?: number;
    qualityAssumed?: boolean;
    format?: string;
    naturalWidth?: number;
    /** The element's width attribute, when it has one (Astro's densities are relative to it). */
    attrWidth?: number;
  };
  lazy?: boolean;
  /** The element's fetchpriority attribute, lower-cased, when it has one (see loading.ts). */
  fetchpriority?: string;
  /** The file is not named in the page's response HTML: a script inserts it (see loading.ts notInDocument). */
  notInHtml?: true;
  /** The viewports at which the element is the page's largest contentful paint (see lcp.ts). Absent in older scans; [] when none. */
  lcpViewports?: string[];
  /** Set when the browser loaded the element's file but it is not shown at some viewport (see HiddenFix). */
  hidden?: HiddenFix;
  /** Set when the element's source was read from a dev page by `scan --locate-only` (see locate-join.ts). */
  locate?: { viewport: string; by: "alt-order" | "url-unique"; devIndex: number };
  /**
   * The record of a video's poster. Its locator is the video's, not an <img>'s, so it is never joined to an <img> of the dev
   * page (locate-join.ts): the poster's evidence names the video.
   */
  poster?: true;
  perViewport: ImagePerViewport[];
  layoutChain?: {
    viewport: string;
    nodes: LayoutNode[];
    skipped: string[];
    truncated: boolean;
    /** The viewports whose chain has another structure than the reference chain, in full. */
    diffs: { viewport: string; nodes: LayoutNode[] }[];
  };
  fix: ImageFix;
  evidence: { rung: MeasuredRung; notes: string[] };
}

/** A source resolved for one observed element: its file and line, and its component names. */
export interface ResolvedSource {
  file?: string;
  line?: number;
  component: string[];
  via?: LocatorVia;
  /** The check of file:line against the project file (see LocatorKind). */
  check?: LocatorKind;
  /** The project owners above the element, nearest first (dev builds; see OwnerSource). The first is file:line. */
  ownerChain?: OwnerSource[];
}

export interface BuildInput {
  pageUrl: string;
  /** --harness: the page is measured in isolation whatever its URL. */
  harness?: boolean;
  observations: ViewportObservation[];
  instances: Instance[];
  refName: string;
  resolved: Map<ObservedImage, ResolvedSource>;
  currentQuality: (src: string, pageUrl: string) => { quality: number; assumed: boolean };
  /** A page with Next.js detected (see ObservedPage.nextjs): its plain images keep the existing advice. */
  nextjs?: boolean;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The key that finds an element across runs: its source file, else its components, else its test id, else its DOM path.
 * The line is not part of it: an edit above an element moves its line, and an id that moved with it would read as gone
 * on recheck. The ordinal among the elements of one file, in document order, tells them apart.
 */
function baseKey(img: ObservedImage, source: ResolvedSource | undefined): string {
  if (source?.file) return source.file;
  if (source && source.component.length > 0) return `component:${source.component.join(">")}`;
  if (img.locator?.testid) return `testid:${img.locator.testid}`;
  return `css:${img.locator?.selector ?? "img"}`;
}

/** The loader, the URL pattern, and the tunable flags of one element, from its reference instance. */
function locatorOf(member: Instance, pageUrl: string, source: ResolvedSource | undefined): ImageLocator {
  const img = member.img;
  const src = img.currentSrc || parseSrcset(img.srcset, pageUrl)[0]?.url || "";
  const locator: ImageLocator = {
    component: source?.component ?? [],
    selector: sanitizeText(img.locator?.selector ?? "img", 300),
    classes: sanitizeText(img.classes, 120),
    loader: src ? loaderName(src, pageUrl) : "unknown",
  };
  if (source?.file !== undefined) {
    locator.file = source.file;
    locator.line = source.line;
    if (source.via !== undefined) locator.via = source.via;
    locator.kind = source.check ?? "unchecked";
    locator.verified = locator.kind === "image";
    if (source.ownerChain?.length) locator.ownerChain = source.ownerChain;
  }
  if (img.locator?.testid !== undefined) locator.testid = sanitizeText(img.locator.testid, 120);
  if (img.locator?.alt !== undefined) locator.alt = sanitizeText(img.locator.alt, 120);
  if (src) locator.urlPattern = sanitizeText(urlPattern(src, pageUrl) ?? "", 300);
  if (source?.file === undefined) {
    const searchHints = searchHintsOf(locator);
    if (searchHints !== undefined) locator.searchHints = searchHints;
  }
  return locator;
}

/** What the element can be tuned by. A loader that ignores w (or q) is not tunable there: the fix is in the loader. */
function tunableOf(member: Instance, pageUrl: string, loader: string): { width: boolean; quality: boolean; reason?: string } {
  if (loader === "plain-img") return { width: true, quality: true };
  // A lazy image that was not fetched on this load has no served file to tune: it is recorded as lazy and not fetched, not as
  // untunable (val4 astro-docs 2).
  if (member.url === "" && member.img.lazy === true) return { width: true, quality: true, reason: "lazy: not fetched on this page load" };
  const img = member.img;
  const candidates = parseSrcset(img.srcset, pageUrl);
  const distinct = new Set(candidates.map((c) => c.url)).size;
  const url = img.currentSrc;
  const width = candidates.length > 0 ? distinct > 1 : /[?&](w|width)=/.test(url);
  const quality = member.qualityParam === "yes" && (member.loader !== "generic" || /[?&](q|quality)=/.test(url));
  if (width && quality) return { width, quality };
  return { width, quality, reason: "fix in the loader" };
}

/** The sizes value of one element, per media branch, from its measured points and their layout chains. */
/** The measured viewports of a group as the proposal check reads them. */
function measuredPoints(members: Instance[]): ProposalPoint[] {
  // The check covers the img's own srcset and the plain (non-art-directed) sources: sizeCheckSrcsetOf.
  return members
    .filter((m) => m.renderedWidth >= 1 && m.kind !== "hidden")
    .map((m) => ({ viewport: m.viewport.name, viewportWidth: m.viewport.width, dpr: m.viewport.dpr, renderedWidth: m.renderedWidth, srcset: sizeCheckSrcsetOf(m.img) }));
}

function sizesOf(measured: { viewportWidth: number; renderedWidth: number; chain?: LayoutNode[] }[]): SizesResult | undefined {
  const points: FormulaPoint[] = measured.map((m) => ({
    viewportWidth: m.viewportWidth,
    renderedWidth: m.renderedWidth,
    slot: m.chain ? slotAt(m.chain, m.viewportWidth) : undefined,
  }));
  return deriveSizesFromLayout(points);
}

/** Whether two sizes values are the same attribute text, ignoring the spaces (a missing value is never the same). */
export function sameSizes(current: string | undefined, proposed: string | undefined): boolean {
  if (current === undefined || proposed === undefined) return false;
  const norm = (text: string): string => text.replace(/\s+/g, "").toLowerCase();
  return norm(current) === norm(proposed);
}

/** An image record that has something to fix: bytes saved, or a sizes value that differs from the current one. */
export function hasFix(record: ImageRecord): boolean {
  // A vendor image has a fix (the host's), though no saving of ours.
  // A largest file below the need is a fix of its own: the hint names the larger variant (belowNeed, val4 review 8).
  return (
    record.fix.vendor !== undefined ||
    record.fix.bytes.saved > 0 ||
    record.fix.formatPending === true ||
    (record.fix.sizes !== undefined && record.fix.sizes.value !== record.current.sizes) ||
    record.perViewport.some((p) => p.belowNeed !== undefined)
  );
}

/**
 * The host of an image on another site whose URL names no width (`tunable.width` false, see tunableOf), or undefined. The
 * repo cannot make its variants: the fix is the host's. A same-site host (a first-party CDN the repo can configure) and a
 * known adapter with its own width parameters are left alone.
 */
export function vendorHostOf(member: Instance, pageUrl: string, loader: string): string | undefined {
  // Only a host no adapter knows (cdn:<host>, generic, unknown): a named adapter (cloudinary, next-default, ...) resizes by its own URL rule.
  const unknownHost = loader === "generic" || loader === "unknown" || loader.startsWith("cdn:");
  if (!unknownHost || tunableOf(member, pageUrl, loader).width) return undefined;
  const url = member.img.currentSrc;
  if (!url || url.startsWith("data:") || isFirstParty(pageUrl, url)) return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/**
 * A plain image with no srcset at all, from a same-origin file or a CDN host no adapter knows: its saving is a resize, and
 * its fix is variant files with a srcset (see srcsetWidthsOf). A known loader (next/image, a named CDN adapter) keeps its own
 * advice, and so does a page with Next.js detected.
 */
export function isPlainNoSrcset(kind: string | undefined, srcset: string, loader: string, framework: boolean): boolean {
  if (kind !== "plain" || framework || srcset.trim() !== "") return false;
  // "generic" is the adapter name of an origin no adapter matched (Instance.loader); the locator names it plain-img or cdn:<host>.
  return loader === "plain-img" || loader === "unknown" || loader === "generic" || loader.startsWith("cdn:");
}

/** Builds the image records of one page from its analysed instances. */
/**
 * Whether a media condition holds at a viewport width. Only the width conditions are read (a condition with none, such as `all`,
 * `screen` or `(min-width: 0px)`, holds at every width), the same reading as loading.ts mediaMatchesWidth.
 */
function mediaHoldsAt(media: string, width: number): boolean {
  for (const match of media.toLowerCase().matchAll(/\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/g)) {
    const limit = Number(match[2]);
    if (match[1] === "min" && width < limit) return false;
    if (match[1] === "max" && width > limit) return false;
  }
  return true;
}

/**
 * Whether a measured viewport's served file is in the scope of the record's proposal. The proposal changes the img's own file and
 * the sources without a media condition. A picture whose sources are art-directed (a media condition that does not hold at every
 * scanned viewport) shows another picture at the viewports that a media source serves, so those viewports are out of scope. When the
 * media sources together cover every scanned viewport (`all`, `screen`, `(min-width: 0)`, or a set that splits the widths), no
 * viewport is art direction. A file that is no media source's is the img's own src, so it is in scope (val4 review 4).
 */
export function inProposalScope(m: Pick<Instance, "img" | "url">, pageUrl: string, widths?: number[]): boolean {
  const sources = m.img.sources ?? [];
  const media = sources.filter((s) => (s.media ?? "").trim() !== "");
  if (media.length === 0 || m.url === "") return true;
  const covered = widths !== undefined && widths.every((w) => media.some((s) => mediaHoldsAt(s.media ?? "", w)));
  if (covered) return true;
  const plainUrls = new Set(
    [m.img.srcset, ...sources.filter((s) => (s.media ?? "").trim() === "").map((s) => s.srcset)].flatMap((t) => parseSrcset(t, pageUrl).map((c) => c.url)),
  );
  const mediaUrls = new Set(media.flatMap((s) => parseSrcset(s.srcset, pageUrl).map((c) => c.url)));
  return plainUrls.has(m.url) || !mediaUrls.has(m.url);
}

export function buildImageRecords(input: BuildInput): ImageRecord[] {
  const { pageUrl, observations, instances, refName, resolved } = input;
  const viewportCount = observations.length;
  const widths = observations.map((o) => o.viewport.width);
  const rung = rungOfPage(pageUrl, input.harness);

  // One key per element and viewport: the source key plus the ordinal among elements sharing it, in document order.
  const keyOf = new Map<Instance, string>();
  for (const obs of observations) {
    const ordinals = new Map<string, number>();
    for (const inst of instances) {
      if (inst.viewport.name !== obs.viewport.name) continue;
      const base = baseKey(inst.img, resolved.get(inst.img));
      const n = ordinals.get(base) ?? 0;
      ordinals.set(base, n + 1);
      keyOf.set(inst, `${base}#${n}`);
    }
  }
  const byKey = new Map<string, Instance[]>();
  for (const inst of instances) {
    const key = keyOf.get(inst);
    if (key === undefined) continue;
    const list = byKey.get(key);
    if (list) list.push(inst);
    else byKey.set(key, [inst]);
  }

  const records: ImageRecord[] = [];
  // Quality targets per element (per served format, the max over its viewports), kept for the group rule.
  const targets = new Map<ImageRecord, Map<string, number>>();
  // The AVIF target of a lossless record (JPEG/PNG), the max over its viewports (see fix.avif).
  const avifTargets = new Map<ImageRecord, number>();
  for (const [key, members] of byKey) {
    // The record's reference copy is a measured one (not a skipped duplicate, a hidden copy or a copy with no file), so its width,
    // format and kind are the file's (val4 review 1): the reference viewport first, then any measured copy.
    const isMeasured = (m: Instance): boolean => m.kind !== "skipped" && m.kind !== "hidden";
    const member = members.find((m) => m.viewport.name === refName && isMeasured(m)) ?? members.find(isMeasured) ?? members.find((m) => m.viewport.name === refName) ?? members[0];
    const source = resolved.get(member.img);
    const locator = locatorOf(member, pageUrl, source);
    const src = member.img.currentSrc || parseSrcset(member.img.srcset, pageUrl)[0]?.url || "";
    const current = src ? input.currentQuality(src, pageUrl) : undefined;
    const candidates = parseSrcset(member.img.srcset, pageUrl);

    const perViewport: ImagePerViewport[] = [];
    for (const obs of observations) {
      const inst = members.find((m) => m.viewport.name === obs.viewport.name);
      if (!inst) continue;
      const vw = obs.viewport.width;
      const sizes = inst.img.sizes;
      const branch = sizes ? sizesBranchAt(sizes, vw) : undefined;
      const sizesPx = sizes ? sizesSlotAt(sizes, vw) : undefined;
      const entry: ImagePerViewport = {
        viewport: obs.viewport.name,
        domIndex: inst.element,
        dpr: obs.viewport.dpr,
        renderedCssPx: round1(inst.renderedWidth),
        neededPx: inst.needed,
        servedBytes: inst.bytes,
        undersized: inst.undersized === true,
        loaded: inst.url !== "" && obs.responses.get(inst.url)?.buffer !== undefined,
        lcp: obs.lcp?.kind === "image" && obs.lcp.index === inst.element,
      };
      if (inst.kind === "hidden" && inst.img.hidden !== undefined) entry.hidden = inst.img.hidden;
      if (inst.pixelWidth > 0) entry.servedPx = inst.pixelWidth;
      if (inst.wanted !== undefined) entry.wantedPx = inst.wanted;
      if (inst.belowNeed !== undefined) entry.belowNeed = { ...inst.belowNeed };
      const wanted = inst.wanted ?? inst.needed;
      if (inst.pixelWidth > 0 && wanted > 0) entry.overFetchRatio = round2(inst.pixelWidth / wanted);
      if (sizesPx !== undefined) entry.sizesResolvedPx = round1(sizesPx);
      if (branch) entry.sizesMatchedCondition = branch.condition;
      if (inst.skipped !== undefined) entry.skipped = inst.skipped;
      perViewport.push(entry);
    }

    const refLayout = member.img.layout;
    let layoutChain: ImageRecord["layoutChain"];
    if (refLayout) {
      const diffs = members
        .filter((m) => m !== member && m.img.layout && !sameStructure(refLayout.nodes, m.img.layout.nodes))
        .map((m) => ({ viewport: m.viewport.name, nodes: (m.img.layout as NonNullable<ObservedImage["layout"]>).nodes }));
      layoutChain = {
        viewport: member.viewport.name,
        nodes: refLayout.nodes,
        skipped: refLayout.skipped,
        truncated: refLayout.truncated,
        diffs,
      };
    }

    const measured = members
      .filter((m) => m.renderedWidth >= 1 && m.kind !== "hidden")
      .map((m) => ({
        viewportWidth: m.viewport.width,
        renderedWidth: m.renderedWidth,
        chain: m.img.layout?.nodes,
      }));
    const sizes = sizesOf(measured);
    const notes: string[] = [];

    // Art direction (svelte-dev 4): the proposal changes the img and the sources without a media condition, so only the viewports
    // served from those count toward the saving and the sharpness. A viewport served from a `<source media>` file is another picture.
    const scoped = members.filter((m) => inProposalScope(m, pageUrl, widths));
    const saved = scoped.reduce((sum, m) => sum + m.exact + m.est, 0) / viewportCount;
    const savedSizes = scoped.reduce((sum, m) => sum + m.exact, 0) / viewportCount;
    // The proposal is checked at every measured viewport. One undersized there is not a saving: no sizes value, and its
    // bytes are left out (the quality part stays).
    const left = sizes === undefined ? undefined : undersizedProposal(sizes.value, measuredPoints(members), (srcset) => parseSrcset(srcset, pageUrl));
    // A proposal the page already has is applied: its saving is realised in the served bytes, so it is not a pending saving either.
    const keepSizes = sizes !== undefined && left === undefined && !sameSizes(member.img.sizes, sizes.value);
    // A resize estimate (an unreadable srcset candidate) is booked only with the sizes change it stands for: with no kept sizes change the
    // agent has nothing to apply, so it is no saving (Fable review 4).
    const resizeEstAll = scoped.reduce((sum, m) => sum + (m.resizeEst === true ? m.est : 0), 0) / viewportCount;
    const savedEff = keepSizes ? saved : saved - savedSizes - resizeEstAll;
    const savedSizesEff = keepSizes ? savedSizes : 0;
    // A plain image with no srcset: the sizes attribute does nothing without one, so no sizes proposal; its saving is the
    // resize (est.), not a re-encode.
    // The gate reads every measured viewport: the reference viewport can be a skipped copy of the same element (an SVG icon under
    // 16 px there). An SVG is a vector file, so its bytes are never a resize into variant files.
    const plainNoSrcset =
      isPlainNoSrcset(members.some((m) => m.kind === "plain") ? "plain" : member.kind, member.img.srcset, locator.loader, input.nextjs === true) &&
      member.format !== "svg" &&
      // A <picture> whose sources carry candidates is not a no-srcset image: the advice would say "no srcset" of a picture that has one.
      !members.some((m) => allSrcsetOf(m.img).trim() !== "");
    const served = member.format;
    const animatedMember = members.find((m) => m.animated !== undefined);
    const lossless = losslessServed(served, animatedMember !== undefined);
    // A plain image with no right candidate has only a same-format resize estimate: its saving is booked as a resize (below), and the
    // AVIF proposal for a lossless file stays the advice it always was. The saving is never booked as the format change (val3 bugs 6b, 7).
    // Over every copy, not the reference one alone: a plain copy and no copy with a right candidate means the saving is a resize.
    const resizeOnly = members.some((m) => m.kind === "plain") && !members.some((m) => m.right !== undefined);
    const best = lossless ? (saved > 0 ? "avif" : served) : served;

    // A hidden fix first: an element never shown on load gets no animated encode either (its bytes are not a saving).
    const hiddenFix = hiddenFixOf(members, viewportCount);
    // The sharpness bytes: a plain image's growth is the proposed variant the browser picks at each viewport (the same widths the
    // srcset line prints), not the variant of its own need; a srcset image's growth is measured or estimated per viewport (remote.ts).
    // The plain members' growth is written back here, so the per-image rows of the report carry the same bytes as the record (they sum
    // to the viewport's figure). A plain image's growth is always an upscale estimate; a srcset image's is measured unless marked approx.
    // A below-need estimate is counted when the hint proposes a concrete larger file: the source is larger than the file served, or the
    // source is unknown and the URL takes a width on request. A source that is the limit (no larger file exists) is hint-only (bakerydemo).
    const resizableUrl = urlParamsOf(locator.loader, member.img.currentSrc) !== undefined;
    for (const m of members) {
      const adds = m.belowNeedAdds ?? 0;
      if (adds <= 0 || m.growth > 0) continue;
      const countable = m.sourcePx !== undefined ? m.sourcePx > m.pixelWidth : resizableUrl;
      if (countable) {
        m.growth = adds;
        m.growthApprox = true;
        m.belowNeedAdds = undefined;
      }
    }
    if (plainNoSrcset) {
      const variantWidths = srcsetWidthsOf(members.map((m) => m.needed), member.sourcePx);
      for (const m of members) {
        if (m.kind !== "plain") continue;
        m.growth = plainGrowthOf(m.bytes, m.pixelWidth, wantedOf(m), variantWidths, m.sourcePx);
        m.growthApprox = true;
      }
    }
    const addedForSharpness = scoped.reduce((sum, m) => sum + m.growth, 0) / viewportCount;
    const sharpnessApprox = scoped.some((m) => m.growth > 0 && m.growthApprox === true);
    // A below-need image with no wider real file: the larger variant's bytes, an estimate for the hint only (never summed into the growth).
    const belowNeedAdds = scoped.reduce((sum, m) => sum + (m.belowNeedAdds ?? 0), 0) / viewportCount;
    // The resize estimate of an unreadable srcset candidate (remote.ts resizeEst) is a resize, not a quality claim: it is split out so the
    // quality withdrawal below never zeroes it.
    const resizeSplit = keepSizes ? Math.min(resizeEstAll, Math.max(0, savedEff - savedSizesEff)) : 0;
    if (resizeSplit > 0) notes.push("srcset candidate not readable: its saving is a local resize estimate to the candidate's width (approx.), booked as resize");
    const fix: ImageFix = {
      bytes: plainNoSrcset || resizeOnly
        ? { saved: savedEff, addedForSharpness, sizes: 0, resize: savedEff, quality: 0 }
        : resizeSplit > 0
          ? { saved: savedEff, addedForSharpness, sizes: savedSizesEff, quality: savedEff - savedSizesEff - resizeSplit, resize: resizeSplit }
          : { saved: savedEff, addedForSharpness, sizes: savedSizesEff, quality: savedEff - savedSizesEff },
    };
    // A URL that already carries part of the proposal is applied for that part only (radix-website-rc8 1, Fable review 3): the resize
    // part is zeroed when its w is the largest need. The quality and the other viewports' savings stay; the format part has no bytes of its own
    // here (a lossless file's format is the advice, never a saving), so a format not yet applied keeps its advice (formatPending).
    const proposedWidth = members.length > 0 ? Math.max(...members.map((m) => Math.max(0, wantedOf(m)))) : undefined;
    const carried = urlCarriedParts(member.img.currentSrc, locator.loader, proposedWidth, best);
    if (carried.resize && fix.bytes.resize !== undefined && fix.bytes.resize > 0) {
      // A mobile viewport that needs well under the URL's w is over-fetched: a single width cannot fix it, a srcset would, and it is not counted.
      const overFetch = members.some((m) => proposedWidth !== undefined && wantedOf(m) > 0 && wantedOf(m) * 2 <= proposedWidth);
      // An image that already has a srcset is not told it needs one, and its estimate is not zeroed on that account (Fable review 10a).
      const hasSrcset = resizeSplit > 0 || allSrcsetOf(member.img).trim() !== "";
      if (!(overFetch && hasSrcset)) fix.bytes = withCarriedResize(fix.bytes);
      if (overFetch && !hasSrcset) notes.push("the URL's w is the largest need: smaller files for the smaller viewports need a srcset, and are not counted");
      if (!carried.format && lossless && best !== served) fix.formatPending = true;
    }
    // The served bytes per view of the scoped copies: the base of the keep-as-is gate (keepIfWellCompressed).
    fix.bytes.served = scoped.reduce((sum, m) => sum + m.bytes, 0) / viewportCount;
    if (sharpnessApprox && addedForSharpness > 0) fix.sharpnessApprox = true;
    if (resizeSplit > 0) fix.resizeEst = true;
    if (belowNeedAdds > 0) fix.belowNeedAdds = Math.round(belowNeedAdds);
    // The source's width, when it is known, on every record: a below-need hint says the source is the limit from it, with or without a srcset (astrowind-rc5 4).
    if (member.sourcePx !== undefined) fix.sourcePx = member.sourcePx;
    if (member.cdnQuality !== undefined) fix.cdnQuality = { ...member.cdnQuality };
    if (member.formatAuto === true && lossless) fix.formatHandled = true;
    // The AVIF ratio measured on the lossless members (remote.ts estimateQualities): the keep-as-is gate reads it, not the quality target.
    // Only a member whose ratio came from the AVIF branch counts (avifTarget set): a JPEG served as WebP re-encodes to WebP/JPEG, not AVIF.
    const avifRatios = members.flatMap((m) =>
      lossless && m.qualityInfo?.avifTarget !== undefined && m.qualityRatio?.[SCAN_DELTA] !== undefined ? [m.qualityRatio[SCAN_DELTA]] : [],
    );
    if (avifRatios.length > 0) {
      const sorted = [...avifRatios].sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      fix.avifRatio = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    if (animatedMember?.animated !== undefined && hiddenFix?.shownIn.length !== 0) {
      fix.animated = {
        info: animatedMember.animated,
        context: "img",
        target: animatedTarget("img", undefined),
        perViewBytes: members.reduce((sum, m) => sum + m.bytes, 0) / viewportCount,
      };
    }
    if (sizes && left !== undefined) {
      fix.noSaving = `sizes proposal left out: ${left}`;
      notes.push(`sizes proposal left out: ${left}`);
    }
    // The srcset advice follows the saving that remains after the carried parts are zeroed (Fable review 3).
    if (plainNoSrcset && fix.bytes.saved > 0) {
      // The source width caps the variants when it is known; without it nothing is capped (the variants are the needs).
      const sourceWidth = member.sourcePx;
      const served = member.pixelWidth > 0 ? member.pixelWidth : undefined;
      const needs = members.map((m) => m.needed);
      const widths = srcsetWidthsOf(needs, sourceWidth);
      if (widths.length > 0) {
        // The widest layout need, whole: the hint says when the file cannot cover it (see srcsetLineOf).
        const top = members.reduce((a, b) => (wantedOf(b) > wantedOf(a) ? b : a));
        fix.srcset = {
          widths,
          largest: Math.max(...needs),
          ...(sourceWidth !== undefined ? { source: sourceWidth } : {}),
          ...(served !== undefined ? { served } : {}),
          display: wantedOf(top),
          displayDpr: top.viewport.dpr,
          ...(keepSizes && sizes !== undefined ? { sizes: sizes.value } : {}),
        };
        notes.push(`srcset: no srcset today; variants at ${widths.join("w, ")}w (the saving is a resize)`);
      }
    } else if (keepSizes && allSrcsetOf(member.img).trim() !== "" && !sameSizes(member.img.sizes, sizes?.value)) {
      // A sizes proposal needs a srcset to act on: without one the browser ignores sizes, so the proposal is never offered (a
      // no-srcset image gets the variant advice above, or nothing). A proposal the page already has is applied, not a change: no
      // sizes line, and no "X -> X" in the after scan (astrowind-rc5 2, bakerydemo-rc5 5, astro-bloomfolio-rc5 3).
      fix.sizes = { value: sizes.value, basis: sizes.basis, rung, branches: sizes.branches };
      const sized = sizes.branches.map((b) => b.basis);
      const formulas = sized.filter((b) => b === "layout-formula").length;
      notes.push(
        `sizes: ${sizes.basis} (${formulas} of ${sized.length} media branch(es) from the layout formula, checked at ${measured.length} of ${viewportCount} viewports)`,
      );
    }
    const flatMember = members.find((m) => m.flatness?.flat === true);
    // Never on a hidden element: the vector check and the hidden fix do not stack on one record.
    if (flatMember?.flatness !== undefined && hiddenFix === undefined) fix.vector = { flatness: { ...flatMember.flatness } };
    if (member.kind === "plain") fix.width = member.needed;
    if (best !== undefined) fix.format = best;

    const record: ImageRecord = {
      id: sha1(`${pageUrl}\n${key}`).slice(0, 12),
      page: pageUrl,
      ...(member.img.posterOf !== undefined ? { poster: true as const } : {}),
      locator,
      tunable: tunableOf(member, pageUrl, locator.loader),
      current: {
        src: member.img.currentSrc || undefined,
        sizes: member.img.sizes,
        srcsetCandidates: candidates.map((c) => ({ url: c.url, width: c.width })),
        quality: current?.quality,
        qualityAssumed: current?.assumed,
        format: served,
        naturalWidth: member.pixelWidth > 0 ? member.pixelWidth : undefined,
        ...(member.img.attrWidth !== undefined ? { attrWidth: member.img.attrWidth } : {}),
      },
      lazy: member.img.lazy,
      ...(member.img.fetchpriority !== undefined ? { fetchpriority: member.img.fetchpriority } : {}),
      ...(member.img.notInHtml === true ? { notInHtml: true as const } : {}),
      lcpViewports: perViewport.filter((p) => p.lcp).map((p) => p.viewport),
      perViewport,
      layoutChain,
      fix,
      evidence: { rung, notes },
    };
    if (rung === "measured-harness") {
      notes.unshift(`measured in isolation: harness ${sanitizeText(new URL(pageUrl).pathname, 120)} (not the page a visitor sees)`);
    }
    if (source?.file) {
      const how = source.check === "owner" ? "owner call site, the image is inside its component" : source.check === "image" ? "verified: the line renders an image" : "not checked";
      const origin = source.via === "prod-sourcemap" ? "component definition, production source map" : "React owner, dev build";
      notes.push(`source: ${source.file}:${source.line ?? 0} (${origin}; ${how})`);
    }
    else if (locator.component.length > 0) notes.push(`component: ${locator.component.join(" > ")} (no project file resolved)`);
    else notes.push("source: not resolved (production build, or no React owner)");
    if (fix.cdnQuality?.handled === true) notes.push(`quality handled by ${locator.loader} (q_auto): its est. quality saving is not counted`);
    if (fix.formatHandled === true) notes.push(`format handled by ${locator.loader} (f_auto): no format change proposed`);
    if (member.img.posterOf !== undefined) notes.push(`poster of video ${sanitizeText(member.img.posterOf, 120)} (sized to its box)`);
    if (fix.animated !== undefined) {
      const { frames, durationMs, loop } = fix.animated.info;
      notes.push(`animated ${fix.animated.info.format}: ${frames} frame(s), ${Math.round(durationMs / 100) / 10} s per loop, loops ${loop === 0 ? "forever" : loop}`);
    }
    if (layoutChain?.truncated) notes.push("layout chain cut at the depth cap");
    if (layoutChain && layoutChain.skipped.length > 0) notes.push(`skipped ancestors: ${layoutChain.skipped.length}`);

    const own = new Map<string, number>();
    for (const m of members) {
      if (m.qualityInfo?.target === undefined || m.format === undefined) continue;
      own.set(m.format, Math.max(own.get(m.format) ?? -Infinity, m.qualityInfo.target));
    }
    // A loaded-but-not-shown element has no vector claim (the vector check and the hidden fix never stack), and a copy that
    // is never shown on load has no sizes claim either: its bytes are the hidden fix's. A responsive twin keeps the sizes of
    // the viewports that show it (see the hidden-images tests).
    if (hiddenFix !== undefined) {
      record.hidden = hiddenFix;
      delete record.fix.vector;
      if (hiddenFix.shownIn.length === 0) delete record.fix.sizes;
    }
    const vendorHost = hiddenFix === undefined ? vendorHostOf(member, pageUrl, locator.loader) : undefined;
    if (vendorHost !== undefined) {
      // Only the advice the repo cannot apply is dropped. The saving stays counted (the bytes are real; the owner can fix them at the
      // host). An image with no saving at all (a badge, a pixel, a correctly sized avatar) has no fix to name, so it gets no hint.
      const saved = record.fix.bytes.saved;
      if (saved > 0) record.fix.vendor = { host: vendorHost, saved };
      delete record.fix.srcset;
      delete record.fix.sizes;
      delete record.fix.width;
      delete record.fix.format;
      own.clear();
      if (saved > 0) record.evidence.notes.push(`third-party image on ${vendorHost} with no width parameter: the host serves the variants (saving counted, fix at the host)`);
    }
    targets.set(record, own);
    if (lossless) {
      const ownAvif = members.flatMap((m) => (m.qualityInfo?.avifTarget !== undefined ? [m.qualityInfo.avifTarget] : []));
      if (ownAvif.length > 0) avifTargets.set(record, Math.max(...ownAvif));
    }
    records.push(record);
  }

  // The quality group rule: the max of the members' targets per served format, over a component, else a URL pattern.
  const groups = new Map<string, { records: ImageRecord[]; max: Map<string, number>; samples: number }>();
  for (const record of records) {
    const group = record.locator.component[0] ?? record.locator.urlPattern ?? record.locator.selector;
    const entry = groups.get(group) ?? { records: [], max: new Map<string, number>(), samples: 0 };
    entry.records.push(record);
    for (const [format, target] of targets.get(record) ?? []) {
      entry.max.set(format, Math.max(entry.max.get(format) ?? -Infinity, target));
    }
    if ((targets.get(record)?.size ?? 0) > 0) entry.samples++;
    groups.set(group, entry);
  }
  for (const [group, entry] of groups) {
    if (entry.max.size === 0) continue;
    const perFormat: Record<string, number> = {};
    for (const [format, target] of entry.max) perFormat[format] = target;
    for (const record of entry.records) {
      // An image never shown has no quality claim: its file is not on screen at any viewport.
      if (record.current.quality === undefined || record.hidden?.shownIn.length === 0 || record.fix.vendor !== undefined) continue;
      record.fix.quality = {
        perFormat,
        groupRule: "max-of-targets",
        group,
        samples: entry.samples,
        current: record.current.quality,
        qualityAssumed: record.current.qualityAssumed === true,
      };
      record.evidence.notes.push(`quality: max of ${entry.samples} scored image(s) in ${group}`);
    }
  }
  // The lossless AVIF target: the max over the group's scored JPEG/PNG images, given to the lossless records of the group whose
  // format advice is AVIF. It is a separate field, so the quality group rule above never sees it.
  for (const [group, entry] of groups) {
    const scored = entry.records.filter((r) => avifTargets.has(r));
    if (scored.length === 0) continue;
    const quality = Math.max(...scored.map((r) => avifTargets.get(r) ?? -Infinity));
    for (const record of entry.records) {
      if (record.fix.format !== "avif" || !losslessServed(record.current.format, false)) continue;
      if (record.hidden?.shownIn.length === 0 || record.fix.vendor !== undefined) continue;
      record.fix.avif = { quality, group, samples: scored.length };
      record.evidence.notes.push(`quality: AVIF at quality ${quality}: max of ${scored.length} scored image(s) in ${group}`);
    }
  }
  // A quality saving needs a quality target: an image whose group has none keeps only its sizes saving (val4 react-dev 4). Its
  // other bytes are not claimed as a re-encode the hint does not name. An AVIF target (fix.avif) is a target too.
  for (const record of records) {
    const quality = record.fix.bytes.quality ?? 0;
    const avifTarget = record.fix.avif !== undefined && record.fix.format === "avif";
    if (quality <= 0 || record.fix.quality !== undefined || avifTarget || record.kind === "css-background") continue;
    record.fix.bytes.saved = Math.max(0, record.fix.bytes.saved - quality);
    record.fix.bytes.quality = 0;
    // The fields that name the saving follow it: the vendor line's saved bytes, and an AVIF format that was chosen for the saving.
    if (record.fix.vendor !== undefined) record.fix.vendor.saved = record.fix.bytes.saved;
    if (record.fix.bytes.saved <= 0 && record.fix.format !== undefined && record.current.format !== undefined && record.fix.formatPending !== true) record.fix.format = record.current.format;
    record.evidence.notes.push("quality: no scored target for this image's group, so its quality saving is not claimed");
  }
  // The keep-as-is gate runs after the withdrawal above: what it leaves is a quality part that has a target and gains enough.
  for (const record of records) keepIfWellCompressed(record);
  return records;
}

/** The re-encode gains below this share of the served bytes (per view) are not claimed (see keepIfWellCompressed). */
export const KEEP_MIN_QUALITY_SHARE = 0.05;

/**
 * The keep-as-is gate, for images and CSS backgrounds. Two cases, both leave the file as it is:
 * (1) A re-encode whose quality gain is under 5% of the served bytes per view, or under ESTIMATE_MIN_SAVING_BYTES (2 KB) per view,
 *     is not a saving. Its quality part is withdrawn, and a format change chosen for it goes back to the current format.
 * (2) A lossless served image (JPEG/PNG) whose measured AVIF gain (1 - fix.avifRatio) is under 5%: its AVIF format advice is withdrawn
 *     and the file is kept. Without a measured ratio the AVIF advice stays (it was never scored).
 * The sizes and resize savings are not touched, so `saved` stays as it is. A format still pending in the URL (formatPending) keeps its
 * format. Returns whether the record was kept.
 */
export function keepIfWellCompressed(record: ImageRecord): boolean {
  const quality = record.fix.bytes.quality ?? 0;
  const served = record.fix.bytes.served ?? 0;
  const formatChanged = record.fix.format !== undefined && record.current.format !== undefined && record.fix.format !== record.current.format;
  if (quality > 0) {
    if (quality >= Math.max(ESTIMATE_MIN_SAVING_BYTES, KEEP_MIN_QUALITY_SHARE * served)) return false;
    record.fix.bytes.saved = Math.max(0, record.fix.bytes.saved - quality);
    record.fix.bytes.quality = 0;
    // No quality target is left for any consumer to print or count (hints.ts, qualities-cap.ts, check-report.ts).
    delete record.fix.quality;
    delete record.fix.avif;
    // The fields that name the saving follow it: the vendor line's saved bytes, and a format that was chosen for the re-encode.
    if (record.fix.vendor !== undefined) record.fix.vendor.saved = record.fix.bytes.saved;
    if (record.fix.formatPending !== true && formatChanged) record.fix.format = record.current.format;
    record.fix.keep = "well-compressed";
    record.evidence.notes.push("quality: re-encode gains under 5% / 2 KB per view, kept as is");
    return true;
  }
  const avifRatio = record.fix.avifRatio;
  const avifNoGain =
    losslessServed(record.current.format, false) && avifRatio !== undefined && avifRatio > 1 - KEEP_MIN_QUALITY_SHARE && formatChanged &&
    record.kind !== "css-background" && !((record.fix.bytes.resize ?? 0) > 0) && record.fix.formatPending !== true;
  if (!avifNoGain) return false;
  record.fix.format = record.current.format;
  record.fix.keep = "well-compressed";
  record.evidence.notes.push("format: AVIF re-encode gains nothing at the scored quality, kept as is");
  return true;
}

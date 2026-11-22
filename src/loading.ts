// The loading findings of a page (kind loading): the LCP image's laziness and priority, the video preloads, the unused
// preloads and the embed scripts with no embed on the page. Pure: it reads the scan's records and per-viewport observations.
// Each finding names the viewports where it holds (details.viewports); one that concerns the LCP is details.lcpPath.

import { sha1 } from "./atomic.js";
import type { PageContextData } from "./resources/capture.js";
import type { ImageRecord } from "./images.js";
import { lcpNameOf, whereOfLocator } from "./lcp.js";
import type { LcpObservation, ObservedImage, ViewportObservation } from "./remote.js";
import type { ObservedBackground } from "./backgrounds.js";
import type { ResourceFinding, ResourceRecord } from "./resources/types.js";
import { preloadKindOf, type VideoRecord } from "./video-analysis.js";
import { EMBED_VENDORS, embedVendorOf, hostOfVendor, type EmbedVendor } from "./embeds.js";
import { labelFinding } from "./resources/phase.js";

/** One viewport of the page as the loading checks read it: its LCP, its observed elements and its page context. */
export interface LoadingView {
  viewport: string;
  width: number;
  /** The LCP read before the scroll (fresh loads only). */
  lcp?: LcpObservation;
  images: ObservedImage[];
  backgrounds: ObservedBackground[];
  /** The page's image responses by URL: the bytes the browser fetched for each. */
  responses?: Map<string, { bytes: number }>;
  resources?: ResourceRecord[];
  pageContext?: PageContextData;
}

export interface LoadingInput {
  /** A replay (IMGTUNE_REPLAY_HAR): a range read there returns the recorded whole body, so no preload byte is claimed (see videoFindings). */
  replay?: boolean;
  pageUrl: string;
  /** The page's image records: the <img> elements and the CSS background layers. */
  images: ImageRecord[];
  videos: VideoRecord[];
  views: LoadingView[];
}

/** The viewports of a list of view names, joined for a title. */
const names = (viewports: string[]): string => viewports.join(", ");

/**
 * Whether an image's file is not named in the page's response HTML, so a script inserts it. The file counts as named when its
 * path, the decoded path or its file name (a relative `src="hero.png"` on a deeper page) is in the HTML: a false "inserted" is
 * the costly error, so each form is tried before it is called. A data: or blob: URL, or the root path, is never a case.
 */
export function notInDocument(src: string, html: string): boolean {
  let path: string;
  try {
    const url = new URL(src);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    path = url.pathname;
  } catch {
    return false;
  }
  if (path.length <= 1) return false;
  const decode = (text: string): string => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const fileName = path.split("/").pop() ?? "";
  const forms = [path, decode(path), fileName, decode(fileName)].filter((form) => form !== "" && form !== "/");
  return !forms.some((form) => html.includes(form));
}

/**
 * The key a preload URL is compared by: resolved against the page, the path decoded, the fragment dropped (a file in another
 * percent-encoding, or with a #fragment, is the same file). Undefined when it does not parse.
 */
export function normalizedUrlKey(href: string, base: string): string | undefined {
  try {
    const url = new URL(href, base);
    url.hash = "";
    let path = url.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // A path that is not valid percent-encoding is kept as it is.
    }
    return `${url.origin}${path}${url.search}`;
  } catch {
    return undefined;
  }
}

/**
 * The preloads a served page declares: the href of each <link rel=preload> or <link rel=modulepreload> element of the served
 * HTML, and each preload entry of its Link header, as normalizedUrlKey keys. A file the HTML names only in another attribute
 * (an image srcset, a script's text) is not a declared preload, so it is not in the set.
 */
export function servedPreloadsOf(html: string, linkHeader: string, base: string, headerBase = base): Set<string> {
  const out = new Set<string>();
  const add = (href: string, at: string): void => {
    const key = normalizedUrlKey(href, at);
    if (key !== undefined) out.add(key);
  };
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? "";
    if (!/\b(?:module)?preload\b/i.test(rel)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (href !== undefined) add(href, base);
  }
  for (const entry of linkHeader.matchAll(/<([^>]+)>\s*((?:;[^,<]*)?)/g)) {
    if (/\brel\s*=\s*"?(?:module)?preload"?/i.test(entry[2] ?? "")) add(entry[1], headerBase);
  }
  return out;
}

/** The absolute URL of a link or a srcset candidate, or undefined when it does not resolve. */
function absoluteOf(href: string, base: string): string | undefined {
  try {
    return new URL(href, base).href;
  } catch {
    return undefined;
  }
}

/** The image candidate URLs of an imagesrcset value, resolved against the page. */
function candidatesOf(imagesrcset: string, base: string): string[] {
  return imagesrcset
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((url) => url !== "")
    .map((url) => absoluteOf(url, base))
    .filter((url): url is string => url !== undefined);
}

/** The image URLs the page preloads at any view (href and imagesrcset candidates), absolute. */
function preloadedImagesOf(input: LoadingInput): Set<string> {
  const out = new Set<string>();
  for (const view of input.views) {
    for (const link of view.pageContext?.preloads ?? []) {
      if (link.as !== "image") continue;
      const href = absoluteOf(link.href, input.pageUrl);
      if (href !== undefined) out.add(href);
      for (const candidate of candidatesOf(link.imagesrcset ?? "", input.pageUrl)) out.add(candidate);
    }
    // The served page's own image preloads (see servedImagePreloadsOf): the live DOM read may not hold them.
    for (const url of view.pageContext?.servedImages ?? []) out.add(url);
  }
  return out;
}

/**
 * The base URL a served document resolves its relative URLs against: the href of its first <base href> (comments skipped, &amp;
 * decoded), resolved against the response URL. The response URL itself when there is no such element or it does not parse.
 * Never throws.
 */
export function documentBaseOf(html: string, responseUrl: string): string {
  try {
    const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
    for (const tag of withoutComments.match(/<base\b[^>]*>/gi) ?? []) {
      const match = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
      if (match === null) continue;
      const value = (match[1] ?? match[2] ?? match[3] ?? "").replace(/&amp;/g, "&").trim();
      return new URL(value, responseUrl).href;
    }
  } catch {
    // A base that does not resolve is ignored: the response URL stands.
  }
  return responseUrl;
}

/**
 * The image URLs the served HTML declares as preloads: the href and each imagesrcset candidate of a <link rel=preload as=image>
 * element, absolute. The browser gets them with the page, so an LCP image among them is preloaded, whether or not the DOM read
 * after the scroll still holds the link. Attribute entities (&amp;) are decoded.
 */
export function servedImagePreloadsOf(html: string, base: string): string[] {
  const out: string[] = [];
  const attr = (tag: string, name: string): string | undefined => {
    const value = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
    return value?.replace(/&amp;/g, "&");
  };
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/^preload$/i.test(attr(tag, "rel") ?? "")) continue;
    if ((attr(tag, "as") ?? "").toLowerCase() !== "image") continue;
    const href = attr(tag, "href");
    if (href !== undefined && href !== "") {
      const url = absoluteOf(href, base);
      if (url !== undefined) out.push(url);
    }
    out.push(...candidatesOf(attr(tag, "imagesrcset") ?? "", base));
  }
  return out;
}

/** The most script URLs one served page is read for (servedScriptsOf). */
const SERVED_SCRIPTS_CAP = 2000;

/**
 * The script URLs the served HTML names, absolute: each <script src>, and each <link rel=preload as=script> or <link rel=modulepreload>.
 * A script the framework's loader inserts after the page runs is not in the HTML, so it is not here. HTML comments are skipped; attribute
 * order, quoting and case do not matter. Undefined when the page names more than SERVED_SCRIPTS_CAP scripts: a cut list would make the
 * rest look unnamed, so the page gets no markup judgement (no prefetch label). Never throws.
 *
 * `linkHeader` is the response's Link header: its modulepreload entries, and its preload entries with as=script, are added too,
 * resolved against `headerBase` (the response URL, which a <base> does not change).
 */
export function servedScriptsOf(html: string, base: string, linkHeader = "", headerBase = base): string[] | undefined {
  const out: string[] = [];
  let overflow = false;
  try {
    const attr = (tag: string, name: string): string | undefined => {
      const value = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
      return value === null ? undefined : (value[1] ?? value[2] ?? value[3] ?? "").replace(/&amp;/g, "&");
    };
    const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
    const add = (href: string | undefined, at: string): void => {
      if (href === undefined || href.trim() === "" || overflow) return;
      const url = absoluteOf(href.trim(), at);
      if (url === undefined) return;
      if (out.length >= SERVED_SCRIPTS_CAP) overflow = true;
      else out.push(url);
    };
    for (const tag of withoutComments.match(/<script\b[^>]*>/gi) ?? []) add(attr(tag, "src"), base);
    for (const tag of withoutComments.match(/<link\b[^>]*>/gi) ?? []) {
      const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("modulepreload") || (rel.includes("preload") && (attr(tag, "as") ?? "").toLowerCase() === "script")) add(attr(tag, "href"), base);
    }
    for (const entry of linkHeader.matchAll(/<([^>]+)>([^,<]*)/g)) {
      const params = entry[2] ?? "";
      const rel = (/;\s*rel\s*=\s*"?([^";,]*)/i.exec(params)?.[1] ?? "").toLowerCase().split(/\s+/);
      const as = (/;\s*as\s*=\s*"?([^";,]*)/i.exec(params)?.[1] ?? "").trim().toLowerCase();
      if (rel.includes("modulepreload") || (rel.includes("preload") && as === "script")) add(entry[1], headerBase);
    }
  } catch {
    // A page that cannot be scanned names no scripts: the caller then has no served list for it.
  }
  return overflow ? undefined : out;
}

/**
 * Whether a request starts after the first two stylesheets and scripts of the page have finished (their response end, the
 * second earliest). The timing is the page's own resource timing at one view; a URL it does not show is not late.
 */
export function startsLate(pageContext: PageContextData | undefined, url: string): boolean {
  const timing = pageContext?.timing;
  if (timing === undefined || url === "") return false;
  const mine = timing.find((t) => t.url === url);
  if (mine === undefined) return false;
  const sheets = new Set(pageContext?.requested?.stylesheets ?? []);
  const scripts = new Set(pageContext?.requested?.scripts ?? []);
  // Matched by URL alone: a preloaded sheet or script's entry is initiated by its link, not by the sheet or script.
  const gates = timing
    .filter((t) => sheets.has(t.url) || scripts.has(t.url))
    .map((t) => t.end)
    .sort((a, b) => a - b);
  if (gates.length < 2) return false;
  return mine.start > gates[1];
}

/** The LCP image's record at a view: the image record whose LCP viewports name it (see ImageRecord.lcpViewports). */
function lcpRecordAt(images: ImageRecord[], viewport: string): ImageRecord | undefined {
  return images.find((r) => r.kind !== "css-background" && r.lcpViewports?.includes(viewport) === true);
}

/**
 * The number of a repeated list's items that are in the first viewport. The element's DOM group (its siblings with the same
 * parent, tag and class list, see ObservedImage.listGroup) when the page has one; else the records that share the element's
 * component (or its file and line), counted where one of their rows is an element in the first viewport at this view.
 * Undefined when the list is a single element or the scan does not say where the items are (no domIndex on the rows).
 */
function firstViewportItemsOf(record: ImageRecord, img: ObservedImage, images: ImageRecord[], views: LoadingView[], viewport: string): number | undefined {
  if (img.listGroup !== undefined && img.listGroup.items >= 2) return img.listGroup.inFirstViewport;
  const key = listKeyOf(record);
  if (key === undefined) return undefined;
  const members = images.filter((r) => r.kind !== "css-background" && listKeyOf(r) === key);
  if (members.length < 2) return undefined;
  const view = views.find((v) => v.viewport === viewport);
  if (view === undefined) return undefined;
  let known = false;
  let inFirst = 0;
  for (const member of members) {
    const row = member.perViewport.find((p) => p.viewport === viewport);
    if (row?.domIndex === undefined) continue;
    known = true;
    if (view.images.some((img) => img.index === row.domIndex && img.inFirstViewport)) inFirst++;
  }
  return known ? inFirst : undefined;
}

/** What makes two image records one list: the same component (nearest first), else the same file and line. */
function listKeyOf(record: ImageRecord): string | undefined {
  const component = record.locator.component[0];
  if (component !== undefined) return `component:${component}`;
  if (record.locator.file !== undefined) return `file:${record.locator.file}:${record.locator.line ?? 0}`;
  return undefined;
}

/** The LCP checks: an LCP image that is lazy, and an LCP image (or background) with no priority that is found late. */
export function lcpFindings(input: LoadingInput): ResourceFinding[] {
  const preloaded = preloadedImagesOf(input);
  const out: ResourceFinding[] = [];
  // Each LCP image record, with the views it is the LCP at and the URL it has there.
  const imageLcp = new Map<ImageRecord, { viewports: string[]; view: LoadingView; img: ObservedImage }>();
  // Each LCP that is not an <img> (a CSS background) by its URL.
  const backgroundLcp = new Map<string, { viewports: string[]; view: LoadingView }>();
  for (const view of input.views) {
    const lcp = view.lcp;
    if (lcp === undefined) continue;
    if (lcp.kind === "image") {
      const record = lcpRecordAt(input.images, view.viewport);
      const img = view.images.find((i) => i.index === lcp.index);
      if (record === undefined || img === undefined) continue;
      const entry = imageLcp.get(record) ?? { viewports: [], view, img };
      entry.viewports.push(view.viewport);
      imageLcp.set(record, entry);
    } else if (lcp.kind === "other" && lcp.url !== undefined && lcp.inHtml !== true) {
      const entry = backgroundLcp.get(lcp.url) ?? { viewports: [], view };
      entry.viewports.push(view.viewport);
      backgroundLcp.set(lcp.url, entry);
    }
  }

  for (const [record, { viewports, view, img }] of imageLcp) {
    const where = lcpNameOf(record.locator, img.currentSrc);
    const bytes = Math.max(0, ...record.perViewport.filter((p) => viewports.includes(p.viewport)).map((p) => p.servedBytes));
    const locator = { selector: record.locator.selector, ...(record.locator.file !== undefined ? { file: record.locator.file, line: record.locator.line } : {}) };
    if (record.lazy === true) {
      const items = firstViewportItemsOf(record, img, input.images, input.views, viewports[0]);
      const list = items === undefined ? "" : items === 1 ? " (for the first item of the list)" : ` (for the first ${items} items of the list)`;
      out.push({
        id: `loading:lcp-lazy:${record.id}`,
        kind: "loading",
        url: img.currentSrc,
        bytes,
        savedBytes: 0,
        estimate: false,
        title: `LCP image ${where} is loaded lazy (${names(viewports)})`,
        fix: [`remove loading="lazy" and add fetchpriority="high" on the LCP image ${where}${list}`],
        details: { check: "lcp-lazy", viewports, lcpPath: true },
        locator,
      });
      continue;
    }
    // Check 2: no priority, not preloaded, and found late (or inserted by script).
    const urls = [img.currentSrc, ...record.current.srcsetCandidates.map((c) => c.url)];
    if (record.fetchpriority === "high" || urls.some((u) => preloaded.has(u))) continue;
    const late = startsLate(view.pageContext, img.currentSrc);
    if (!late && record.notInHtml !== true) continue;
    const insertedByScript = record.notInHtml === true;
    const fix = insertedByScript
      ? `preload it: <link rel=preload as=image href=${img.currentSrc} fetchpriority=high> (the LCP image ${where} is inserted by script)`
      : `add fetchpriority="high" to the LCP image ${where}`;
    out.push({
      id: `loading:lcp-priority:${record.id}`,
      kind: "loading",
      url: img.currentSrc,
      bytes,
      savedBytes: 0,
      estimate: false,
      title: `LCP image ${where} has no priority (${names(viewports)}): ${insertedByScript ? "inserted by script" : "requested late"}`,
      fix: [fix],
      details: { check: "lcp-priority", viewports, lcpPath: true, reason: insertedByScript ? "js-inserted" : "late" },
      locator,
    });
  }

  for (const [url, { viewports }] of backgroundLcp) {
    const background = input.images.find((r) => r.kind === "css-background" && (r.current.src === url || r.current.srcsetCandidates.some((c) => c.url === url)));
    // Only a URL some CSS background names is a background LCP: any other URL-bearing entry (a <video poster>) is not.
    if (background === undefined || preloaded.has(url)) continue;
    const where = lcpNameOf(background.locator, url);
    const bytes = Math.max(0, ...input.views.filter((v) => viewports.includes(v.viewport)).map((v) => v.responses?.get(url)?.bytes ?? 0));
    out.push({
      id: `loading:lcp-priority:${sha1(url).slice(0, 12)}`,
      kind: "loading",
      url,
      bytes,
      savedBytes: 0,
      estimate: false,
      title: `LCP background image ${where} has no priority (${names(viewports)}): a CSS background is found late`,
      fix: [`preload it: <link rel=preload as=image href=${url} fetchpriority=high>`],
      details: { check: "lcp-priority", viewports, lcpPath: true, reason: "css-background" },
      locator: { selector: background.locator.selector, ...(background.locator.file !== undefined ? { file: background.locator.file, line: background.locator.line } : {}) },
    });
  }
  return out;
}

/** The loading view of one viewport observation (the scan's view of the page at that viewport). */
export function loadingViewOf(obs: ViewportObservation): LoadingView {
  return {
    viewport: obs.viewport.name,
    width: obs.viewport.width,
    ...(obs.lcp !== undefined ? { lcp: obs.lcp } : {}),
    images: obs.images,
    backgrounds: obs.backgrounds ?? [],
    responses: obs.responses,
    ...(obs.resources !== undefined ? { resources: obs.resources } : {}),
    ...(obs.pageContext !== undefined ? { pageContext: obs.pageContext } : {}),
  };
}

/** Every loading finding of a page: the checks in order (LCP, video, preloads, embeds). `vendors`: the embed loaders (see embeds.ts). */
export function loadingFindingsOf(input: LoadingInput, vendors?: readonly EmbedVendor[]): ResourceFinding[] {
  return [...lcpFindings(input), ...videoFindings(input), ...preloadFindings(input), ...embedFindings(input, vendors)];
}

/** A video that loads at least this many bytes before play is a large preload (the scan's bytes, see VideoRecord.perViewport). */
export const LARGE_PRELOAD_BYTES = 500 * 1024;

const kbOf = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

/**
 * The video preload check: a `<video>` whose preload fetches on load (auto, metadata or the default), where the scan saw at
 * least LARGE_PRELOAD_BYTES fetched at a viewport, or that has no poster (or an empty one). Autoplay is not a case: its
 * bytes are the video's own claim already. The bytes are the ones the browser fetched on load (loadBytes), not the claim:
 * a metadata preload claims 0 per view. Its saving is those bytes, at the viewports where it holds.
 *
 * One finding per file: two elements that play the same file, or a desktop and mobile copy of it, are one claim, so the
 * file's bytes count once (the browser fetches a file once per viewport).
 */
export function videoFindings(input: LoadingInput): ResourceFinding[] {
  const files = new Map<string, { first: VideoRecord; kind: string; noPoster: boolean; loaded: Map<string, number>; unmeasured: Set<string>; elements: number; seen: Set<string> }>();
  for (const video of input.videos) {
    const kind = preloadKindOf(video.attributes);
    if (kind === "autoplay" || kind === "none") continue;
    const entry = files.get(video.src) ?? { first: video, kind, noPoster: false, loaded: new Map<string, number>(), unmeasured: new Set<string>(), elements: 0, seen: new Set<string>() };
    entry.elements += 1;
    entry.noPoster = entry.noPoster || !video.attributes.poster;
    // A metadata or default preload reads a header range. A read that spans the whole file is an open-ended range the browser
    // may have cut short: the bytes it took are not known, so they are not claimed (auto is browser-dependent and labelled so).
    const whole = kind !== "auto" && video.bytes.perPlay > 0 ? video.bytes.perPlay * 0.9 : Number.POSITIVE_INFINITY;
    for (const row of video.perViewport) {
      entry.seen.add(row.viewport);
      const bytes = row.loadBytes ?? row.bytes;
      if (bytes >= whole) entry.unmeasured.add(row.viewport);
      else if (bytes > 0) entry.loaded.set(row.viewport, Math.max(entry.loaded.get(row.viewport) ?? 0, bytes));
    }
    files.set(video.src, entry);
  }
  const out: ResourceFinding[] = [];
  for (const [src, { first, kind, noPoster, loaded, unmeasured, elements, seen }] of files) {
    if (input.replay === true) {
      // A replay records no live bytes for a preload: the finding stands on the markup (no poster) or on a recorded body that is large.
      if (!noPoster && ![...loaded.values()].some((bytes) => bytes >= LARGE_PRELOAD_BYTES)) continue;
      const viewports = [...seen];
      const where = whereOfLocator(first.locator);
      out.push({
        id: `loading:video-preload:${first.id}`,
        kind: "loading",
        url: src,
        bytes: 0,
        savedBytes: 0,
        estimate: true,
        title: `video ${where}: preload=${kind}, bytes on load not measured on replay (${names(viewports)})`,
        fix: [`set preload="none" and give the <video> a poster image (a still frame at its rendered width) ${where}`],
        details: { check: "video-preload", viewports, preload: kind, poster: !noPoster, elements, measured: false, replay: true },
        locator: { selector: first.locator.selector, ...(first.locator.file !== undefined ? { file: first.locator.file, line: first.locator.line } : {}) },
      });
      continue;
    }
    if (loaded.size === 0 && noPoster && unmeasured.size > 0) {
      // No poster and a read that spans the file: the video is a preload to fix, but its bytes are not measured.
      const viewports = [...unmeasured];
      const where = whereOfLocator(first.locator);
      out.push({
        id: `loading:video-preload:${first.id}`,
        kind: "loading",
        url: src,
        bytes: 0,
        savedBytes: 0,
        estimate: true,
        title: `video ${where}: preload=${kind} with no poster; bytes on load not measured (the read spans the whole file) (${names(viewports)})`,
        fix: [`set preload="none" and give the <video> a poster image (a still frame at its rendered width) ${where}`],
        details: { check: "video-preload", viewports, preload: kind, poster: false, elements, measured: false },
        locator: { selector: first.locator.selector, ...(first.locator.file !== undefined ? { file: first.locator.file, line: first.locator.line } : {}) },
      });
      continue;
    }
    const rows = [...loaded.entries()].filter(([, bytes]) => bytes >= LARGE_PRELOAD_BYTES || noPoster);
    if (rows.length === 0) continue;
    const viewports = rows.map(([viewport]) => viewport);
    // The saving is the bytes on load averaged over the viewports measured, the basis of the video's own claim (media-model.ts):
    // not the largest viewport's bytes, which overstated it (svelte-dev's preload of 4568 KB/view was booked as 3452 KB).
    const measured = [...seen].filter((viewport) => !unmeasured.has(viewport));
    const bytes = measured.length > 0 ? measured.reduce((sum, viewport) => sum + (loaded.get(viewport) ?? 0), 0) / measured.length : 0;
    const where = whereOfLocator(first.locator);
    const more = elements > 1 ? ` (and ${elements - 1} more ${elements === 2 ? "element" : "elements"} of this file)` : "";
    out.push({
      id: `loading:video-preload:${first.id}`,
      kind: "loading",
      url: src,
      bytes,
      savedBytes: bytes,
      estimate: first.bytes.browserDependent,
      title: `video ${where}: preload=${kind} loads ${kbOf(bytes)}/view before play${noPoster ? ", no poster" : ""} (${names(viewports)})${more}`,
      fix: [`set preload="none" and give the <video> a poster image (a still frame at its rendered width) ${where}`],
      details: { check: "video-preload", viewports, preload: kind, poster: !noPoster, elements, measured: true },
      locator: { selector: first.locator.selector, ...(first.locator.file !== undefined ? { file: first.locator.file, line: first.locator.line } : {}) },
    });
  }
  return out;
}

/**
 * Whether a link's media condition holds at a viewport width. Only the width conditions are read ((min-width: Npx) and
 * (max-width: Npx), joined by and); a link with no width condition, or one this does not read, is taken to match.
 */
export function mediaMatchesWidth(media: string | undefined, width: number): boolean {
  if (media === undefined || media.trim() === "") return true;
  for (const match of media.toLowerCase().matchAll(/\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/g)) {
    const limit = Number(match[2]);
    if (match[1] === "min" && width < limit) return false;
    if (match[1] === "max" && width > limit) return false;
  }
  return true;
}

/** The weight of a face (a number, a range "100 900", "normal" or "bold") holds a used weight. */
function weightHolds(face: string, used: number): boolean {
  const words = face.trim().toLowerCase().split(/\s+/);
  if (words.length === 2 && words.every((w) => /^\d+$/.test(w))) return used >= Number(words[0]) && used <= Number(words[1]);
  if (words[0] === "normal") return used === 400;
  if (words[0] === "bold") return used === 700;
  return Number(words[0]) === used;
}

/** The file name of a URL, for the lines that name a preload. */
function fileOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? url) || url;
  } catch {
    return url;
  }
}

/** The media condition that names the views a preload is used at, from their widths; the viewport names when no width splits them. */
function mediaFor(used: LoadingView[], unused: LoadingView[]): string {
  const usedMax = Math.max(...used.map((v) => v.width));
  const usedMin = Math.min(...used.map((v) => v.width));
  const unusedMax = Math.max(...unused.map((v) => v.width));
  const unusedMin = Math.min(...unused.map((v) => v.width));
  if (usedMax < unusedMin) return `(max-width: ${usedMax}px)`;
  if (usedMin > unusedMax) return `(min-width: ${usedMin}px)`;
  return `the viewports ${names(used.map((v) => v.viewport))}`;
}

/**
 * Whether a preload is used at a view: a font whose face rendered text uses, an image painted at the view (or a background
 * that paints it), a script the markup or the page requests, a stylesheet the markup links. Undefined when the view cannot
 * say (no page context for the kind, or no face declares the URL).
 */
function usedAt(as: string, href: string, view: LoadingView, pageUrl: string): boolean | undefined {
  const ctx = view.pageContext;
  if (as === "font") {
    // Every face mapped to the file: a face the browser loaded at this view uses the file there, whatever the rendered text
    // shows (val5 excalidraw 1: the @font-face fetches the file at phone widths too). A used weight of any face counts.
    const faces = ctx?.fontFaces.filter((f) => f.url === href) ?? [];
    if (ctx === undefined || faces.length === 0) return undefined;
    if (faces.some((face) => face.status === "loaded")) return true;
    return faces.some((face) => {
      const family = face.family.replace(/["']/g, "").trim().toLowerCase();
      return ctx.usedFonts.some((u) => u.family === family && weightHolds(face.weight, u.weight) && u.style.split(" ")[0] === face.style.split(" ")[0]);
    });
  }
  if (as === "image") {
    const painted = view.images.some(
      (img) => img.hidden === undefined && (img.currentSrc === href || candidatesOf(img.srcset, pageUrl).includes(href)),
    );
    return painted || view.backgrounds.some((bg) => !bg.hidden && bg.backgroundImage.includes(href));
  }
  if (as === "script") {
    if (ctx?.requested === undefined) return undefined;
    return ctx.requested.scripts.includes(href) || (ctx.timing ?? []).some((t) => t.url === href && t.initiator === "script");
  }
  if (as === "style") {
    if (ctx?.requested === undefined) return undefined;
    return ctx.requested.stylesheets.includes(href);
  }
  return undefined;
}

/** The bytes a view fetched for a URL: its image response, or its resource record. Zero when it did not fetch it. */
function fetchedBytesOf(view: LoadingView, href: string): number | undefined {
  const image = view.responses?.get(href);
  if (image !== undefined) return image.bytes;
  const resource = view.resources?.find((r) => r.url === href);
  return resource?.bytes;
}

/**
 * The unused preload check. A link preload of a font, image, script or style that nothing uses, at a view
 * where the browser fetched it: an unused preload at every view it is fetched at is a removal (or a move into the views that
 * use it); one used at other views only is a media condition on the link. Bytes are the preloaded bytes at the views it
 * is unused at. A view that does not fetch it (its media does not match) is not judged.
 */
export function preloadFindings(input: LoadingInput): ResourceFinding[] {
  const groups = new Map<string, { as: string; href: string; views: { view: LoadingView; media: string | undefined }[] }>();
  // A preload whose response is 4xx or 5xx is a dead link to remove: its own finding, never an unused preload with a saving.
  const preloadHrefs = new Set<string>();
  for (const view of input.views) {
    for (const link of view.pageContext?.preloads ?? []) {
      const href = absoluteOf(link.href, input.pageUrl);
      if (href !== undefined) preloadHrefs.add(href);
    }
  }
  const failed = new Map<string, { status: number; bytes: number }>();
  for (const view of input.views) {
    for (const r of view.resources ?? []) {
      if (r.status < 400 || !preloadHrefs.has(r.url)) continue;
      const bytes = r.transferBytes ?? r.bytes;
      const prev = failed.get(r.url);
      failed.set(r.url, { status: r.status, bytes: Math.max(prev?.bytes ?? 0, bytes) });
    }
  }
  // A preload the served HTML and its Link header do not name was inserted at runtime (see readView): not judged, and counted.
  const runtime = new Set<string>();
  for (const view of input.views) {
    // A modulepreload (its `as` is empty) is not judged: the browser does not say which module graph ran.
    for (const link of view.pageContext?.preloads ?? []) {
      const href = absoluteOf(link.href, input.pageUrl);
      if (href === undefined || !["font", "image", "script", "style"].includes(link.as)) continue;
      if (failed.has(href)) continue;
      if (link.runtime === true) {
        runtime.add(href);
        continue;
      }
      const key = `${link.as}|${href}`;
      const group = groups.get(key) ?? { as: link.as, href, views: [] };
      group.views.push({ view, media: link.media });
      groups.set(key, group);
    }
  }
  const out: ResourceFinding[] = [];
  for (const [href, { status, bytes }] of failed) {
    out.push({
      id: `loading:preload-failed:${sha1(href).slice(0, 12)}`,
      kind: "loading",
      url: href,
      bytes,
      savedBytes: 0,
      estimate: false,
      title: `preload of ${fileOf(href)} fails (${status}): remove it`,
      fix: [`remove the preload of ${fileOf(href)}: its response is ${status}`],
      details: { check: "preload-failed", status },
    });
  }
  if (runtime.size > 0) {
    out.push({
      id: "loading:runtime-preloads",
      kind: "loading",
      url: input.pageUrl,
      bytes: 0,
      savedBytes: 0,
      estimate: false,
      title: `${runtime.size} runtime preload${runtime.size === 1 ? "" : "s"} not judged`,
      fix: [],
      details: { check: "runtime-preloads", count: runtime.size },
    });
  }
  for (const { as, href, views } of groups.values()) {
    const used: LoadingView[] = [];
    const unused: LoadingView[] = [];
    for (const { view, media } of views) {
      if (!mediaMatchesWidth(media, view.width)) continue;
      if (fetchedBytesOf(view, href) === undefined) continue;
      const judged = usedAt(as, href, view, input.pageUrl);
      if (judged === undefined) continue;
      (judged ? used : unused).push(view);
    }
    if (unused.length === 0) continue;
    const bytes = Math.max(...unused.map((v) => fetchedBytesOf(v, href) ?? 0));
    const file = fileOf(href);
    const viewports = unused.map((v) => v.viewport);
    // The preload costs its bytes at every view and the fix saves them only at the unused views: the saving is the average per view
    // (a font used at 2 of 6 views saves 4/6 of its bytes per view, not all of them).
    const viewCount = Math.max(input.views.length, used.length + unused.length, 1);
    const savedPerView = (bytes * unused.length) / viewCount;
    // The title states the averaged figure when the preload is used at some views (the saving), and the full size it costs when loaded.
    const detail = used.length === 0 ? `${as}, ${kbOf(bytes)}/view` : `${as}, ${kbOf(savedPerView)}/view saved on average over ${viewCount} views (${kbOf(bytes)} loaded)`;
    const base = { id: `loading:preload:${as}:${sha1(href).slice(0, 12)}`, kind: "loading" as const, url: href, bytes, savedBytes: savedPerView, estimate: false };
    if (used.length === 0) {
      out.push({
        ...base,
        title: `unused preload ${file} (${detail}, ${names(viewports)})`,
        fix: [`move the preload of ${file} into the views that use it, or remove it`],
        details: { check: "unused-preload", viewports, as },
      });
    } else {
      const media = mediaFor(used, unused);
      out.push({
        ...base,
        title: `preload ${file} is used only at other viewports (${detail}, ${names(viewports)})`,
        fix: [media.startsWith("(") ? `preload only at ${media}: add media="${media}" to the link` : `preload only at the viewports that use it (${media.replace("the viewports ", "")}): add a media condition to the link`],
        details: { check: "media-preload", viewports, as, usedAt: used.map((v) => v.viewport) },
      });
    }
  }
  return out;
}

/**
 * The embed check. A known embed loader (embeds.ts) that a view loads, on a view with none of its embed markup and no visible
 * iframe from its hosts: the loader's bytes and the bytes of its iframes are the page's cost for nothing. Labelled
 * third-party (the vendor or the page owner fixes it, see labelFinding). `vendors`: the loaders to look for (a test injects one).
 */
export function embedFindings(input: LoadingInput, vendors: readonly EmbedVendor[] = EMBED_VENDORS): ResourceFinding[] {
  const out: ResourceFinding[] = [];
  for (const vendor of vendors) {
    // Each loader URL the page loads, with the views it is loaded at without an embed, and its bytes there.
    const loaders = new Map<string, { viewports: string[]; bytes: number }>();
    for (const view of input.views) {
      const resources = view.resources ?? [];
      const embed = view.pageContext?.embeds?.find((e) => e.vendor === vendor.vendor);
      if (embed === undefined || embed.markup > 0 || embed.iframes > 0) continue;
      const frames = resources.filter((r) => r.resourceType === "document" && hostOfVendor(r.url, vendor));
      // The bytes on the wire (transferBytes), as the vendor lines count them; a record without them uses its body length.
      const wireOf = (r: { bytes: number; transferBytes?: number }): number => r.transferBytes ?? r.bytes;
      const frameBytes = frames.reduce((sum, r) => sum + wireOf(r), 0);
      for (const loader of resources.filter((r) => r.resourceType === "script" && embedVendorOf(r.url, [vendor]) !== undefined)) {
        const entry = loaders.get(loader.url) ?? { viewports: [], bytes: 0 };
        entry.viewports.push(view.viewport);
        entry.bytes = Math.max(entry.bytes, wireOf(loader) + frameBytes);
        loaders.set(loader.url, entry);
      }
    }
    for (const [url, { viewports, bytes }] of loaders) {
      const finding: ResourceFinding = {
        id: `loading:embed:${vendor.vendor}:${sha1(url).slice(0, 12)}`,
        kind: "loading",
        url,
        bytes,
        savedBytes: bytes,
        estimate: false,
        title: `${vendor.label} loader ${url} on a page with no ${vendor.label} embed (${kbOf(bytes)}, ${names(viewports)})`,
        fix: [`load the embed script only on pages that contain an embed: remove ${url} from this page (no ${vendor.label} embed is on it)`],
        details: { check: "embed-no-embed", viewports, vendor: vendor.vendor },
      };
      out.push(labelFinding(finding, input.pageUrl));
    }
  }
  return out;
}

/**
 * The loading findings with no bytes of their own where another finding already claims the same file: an unused preload of
 * a font whose face is a font finding, or of an image the page loads but never shows (the hidden check claims it). The finding
 * stays, with savedBytes 0 and details.claimedBy naming the other finding, so the totals count the bytes once.
 */
export function withoutDoubleClaims(loading: ResourceFinding[], others: ResourceFinding[], hiddenUrls: ReadonlySet<string>): ResourceFinding[] {
  const fontUrls = new Set(others.filter((f) => f.kind === "font" && f.savedBytes > 0).map((f) => f.url));
  return loading.map((f) => {
    if (f.details?.check !== "unused-preload" || f.savedBytes === 0) return f;
    if (f.details.as === "font" && fontUrls.has(f.url)) return { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "font" } };
    if (hiddenUrls.has(f.url)) return { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "hidden" } };
    return f;
  });
}

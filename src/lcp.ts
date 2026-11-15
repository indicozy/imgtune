// The LCP line of a scanned page: which image the largest contentful paint is at each viewport, what it serves, and what a
// fix saves on it. The LCP is read before the page is scrolled (remote.ts), so lazy images that load on scroll cannot take
// it. Pure: it reads the scan's records and per-viewport figures.

import type { ImageLocator, ImageRecord } from "./images.js";
import { safeText } from "./text.js";
import type { PageResult } from "./remote.js";

/** An image that is the LCP at one or more viewports, with its served and fixable bytes per view. */
export interface LcpImage {
  id: string;
  viewports: string[];
  /** Where the image is: file:line when located, else its component, else its DOM path. Page text: printed through safeText. */
  where: string;
  servedBytes: number;
  savedBytes: number;
  exactBytes: number;
  estBytes: number;
  /** Why the element is not measured at its viewports (a vector, a data URI, ...): its bytes are not counted. */
  skipped?: string;
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

/** Where a record's element is, as a short name. */
export function whereOf(record: ImageRecord): string {
  return whereOfLocator(record.locator);
}

/** Where an element is, as a short name: its file:line when located, else its component, else its DOM path. */
export function whereOfLocator(locator: Pick<ImageLocator, "file" | "line" | "component" | "selector">): string {
  const { file, line, component, selector } = locator;
  if (file !== undefined) return `${file}:${line ?? 0}`;
  return component[0] ?? selector;
}

/**
 * A short CSS selector for an element: its tag with its id, else its first class, else its parent segment and tag (`li > img`).
 * The selector is the scan's cssPath (see remote.ts), so its last segment is the element itself.
 */
export function shortSelectorOf(selector: string, classes: string): string {
  const segments = selector.split(" > ");
  const last = segments[segments.length - 1] ?? selector;
  const tag = /^[A-Za-z][\w-]*/.exec(last)?.[0] ?? "element";
  const id = /#([A-Za-z][\w-]*)/.exec(last)?.[1];
  if (id !== undefined) return `${tag}#${id}`;
  const cls = classes.split(/\s+/).find((c) => /^[A-Za-z_][\w-]*$/.test(c));
  if (cls !== undefined) return `${tag}.${cls}`;
  const parent = segments.length > 1 ? segments[segments.length - 2] : undefined;
  return parent !== undefined && parent !== "" ? `${parent} > ${tag}` : tag;
}

/** The file name of an image URL, for a name: the last path segment, decoded; a data URI is named as one. Empty when unknown. */
function fileNameOf(url: string | undefined): string {
  if (url === undefined || url === "") return "";
  if (url.startsWith("data:")) return "data URI";
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split("/").pop() ?? "") || u.host;
  } catch {
    return url.slice(0, 60);
  }
}

/**
 * The name of an LCP element, so a finding can point at it: a short selector, the alt text (page text, cut and stripped of
 * quotes), the image's file name, and file:line when it is located. Example: `img.photo (alt "Store front", hero-3f9a.jpg) at
 * components/Hero.tsx:42`. Only the LCP findings use it (whereOf keeps the component or file line for the other findings).
 */
export function lcpNameOf(locator: Pick<ImageLocator, "selector" | "classes" | "alt" | "file" | "line">, url: string | undefined): string {
  const alt = (locator.alt ?? "").replace(/[\u0000-\u001f\u007f"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const parts = [alt !== "" ? `alt "${alt}"` : "", fileNameOf(url)].filter((part) => part !== "");
  const short = shortSelectorOf(locator.selector, locator.classes);
  const at = locator.file !== undefined ? ` at ${locator.file}:${locator.line ?? 0}` : "";
  return `${short}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}${at}`;
}

/** The viewports at which a record is the LCP, in the scan's viewport order. */
export function lcpViewportsOf(record: ImageRecord): string[] {
  return record.perViewport.filter((p) => p.lcp === true).map((p) => p.viewport);
}

/** The LCP images of a page: one entry per record that is the LCP at some viewport. */
export function lcpImagesOf(result: PageResult): LcpImage[] {
  const out: LcpImage[] = [];
  for (const record of result.images ?? []) {
    if (record.kind === "css-background") continue;
    const viewports = lcpViewportsOf(record);
    if (viewports.length === 0) continue;
    const served = record.perViewport.filter((p) => p.lcp === true);
    const skipped = served.find((p) => p.skipped !== undefined)?.skipped;
    out.push({
      id: record.id,
      viewports,
      where: lcpNameOf(record.locator, record.current.src),
      servedBytes: served.reduce((sum, p) => sum + p.servedBytes, 0) / served.length,
      savedBytes: record.fix.bytes.saved,
      exactBytes: record.fix.bytes.sizes ?? 0,
      // The resize of a plain image with no srcset is an estimate too (see ImageFix.bytes).
      estBytes: (record.fix.bytes.quality ?? 0) + (record.fix.bytes.resize ?? 0),
      ...(skipped !== undefined ? { skipped } : {}),
    });
  }
  return out;
}

/** The viewports at which the LCP element of the page is not an image (a text block, a background, an SVG). */
export function lcpNotImageViewports(result: PageResult): string[] {
  return Object.entries(result.perViewport)
    .filter(([, report]) => report.lcp === "other")
    .map(([viewport]) => viewport);
}

/**
 * The LCP lines of a page: one per image that is the LCP (the viewports it is at, where it is, what it serves and what a fix
 * saves), then `LCP is not an image` for the viewports where it is not. The page's own names go through `quote` (safeText
 * for the terminal, mdCode for Markdown). Empty when the LCP was not read (an old scan, or a shared load's resized viewports).
 */
export function lcpLinesOf(result: PageResult, quote: (text: string) => string = safeText): string[] {
  const lines: string[] = [];
  for (const image of lcpImagesOf(result)) {
    const viewports = image.viewports.map((v) => quote(v)).join(", ");
    if (image.skipped !== undefined) {
      lines.push(`LCP image (${viewports}): ${quote(image.where)}, not measured (${quote(image.skipped)})`);
      continue;
    }
    lines.push(
      `LCP image (${viewports}): ${quote(image.where)}, ${kb(image.servedBytes)} served, ${kb(image.savedBytes)} fixable (exact ${kb(image.exactBytes)}, est. ${kb(image.estBytes)})`,
    );
  }
  const notImage = lcpNotImageViewports(result);
  if (notImage.length > 0) lines.push(`LCP is not an image (${notImage.map((v) => quote(v)).join(", ")})`);
  return lines;
}

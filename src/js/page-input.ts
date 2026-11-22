// The per-page part of the JS and CSS weight check: a page's coverage (merged over its viewports), each file's transfer
// bytes, its module attribution through the source map, and its minify verdict. It runs in the page's resource job, inside
// the --resource-time budget, and keeps no file text. The run-level part (run-level.ts) compares pages.

import { gzipSync } from "node:zlib";
import type { SourceMapData } from "../locate.js";
import { digestOf } from "../resources/cache.js";
import type { ResourceRecord } from "../resources/types.js";
import { attributeUnused, type ModuleUnused } from "./attribute.js";
import type { CoverageRead } from "./capture.js";
import { coverageByFile } from "./coverage.js";
import { DEV_SERVER_URL, inlineStyleKey, type ChunkInput, type PageJsCss } from "./findings.js";
import { moduleIdsOf } from "./chunk-modules.js";
import { minifyCacheKey, minifyVerdict } from "./minify.js";
import { normalizedUrlKey } from "../loading.js";
import type { PageContextData } from "../resources/capture.js";
import { vendorOf } from "./vendors.js";

/** One viewport's evidence: its coverage (js/capture.ts), its resource records (for the transfer bytes) and the markup names. */
export interface ViewEvidence {
  coverage?: CoverageRead;
  resources?: ResourceRecord[];
  /** The script URLs the served HTML names on this view (see markupOf); undefined without the served document's scripts. */
  markup?: string[];
  /** The script requests of this view (url and request start, ms; see loadTimingOf); undefined without the page's resource timing. */
  timing?: { url: string; start: number }[];
  /** The navigation's load event time on this view, ms (see loadTimingOf); undefined when the browser gives none. */
  loadEventMs?: number;
}

/**
 * The script URLs the served HTML names (script[src], and the preload and modulepreload links that load scripts; see servedScriptsOf).
 * A file in this list is loaded up front by the page, never prefetched. It is read from the served document, not the live DOM: a
 * framework's loader inserts its chunks as script elements, and those would look named. Undefined when the view has no served
 * scripts (an old scan, a light read, a document not captured).
 */
export function markupOf(context: PageContextData | undefined): string[] | undefined {
  return context?.servedScripts;
}

/**
 * The script requests of a view and its load event time, for the prefetch split (isPrefetch, isLazyUnrun): a script requested before
 * the load event was loaded up front by the page. Empty when the page context has no timing or no load time.
 */
export function loadTimingOf(context: PageContextData | undefined): Pick<ViewEvidence, "timing" | "loadEventMs"> {
  const timing = context?.timing?.filter((t) => t.initiator === "script").map((t) => ({ url: t.url, start: t.start }));
  return {
    ...(timing !== undefined ? { timing } : {}),
    ...(context?.loadEventMs !== undefined ? { loadEventMs: context.loadEventMs } : {}),
  };
}

/** The keys (normalizedUrlKey) of the scripts requested before the load event on at least one view. */
export function requestedEarlyOf(views: ViewEvidence[], pageUrl: string): Set<string> {
  const out = new Set<string>();
  for (const v of views) {
    if (v.timing === undefined || v.loadEventMs === undefined) continue;
    for (const t of v.timing) {
      const key = normalizedUrlKey(t.url, pageUrl);
      if (key !== undefined && t.start < v.loadEventMs) out.add(key);
    }
  }
  return out;
}

/** Runs `compute` inside the run's budget (heavyValue in resources/cache.ts): undefined when the budget is spent. */
export type Budgeted = <T>(key: string, compute: () => Promise<T>) => Promise<T | undefined>;

/** A page's input to the run-level pass: everything but its route type, which the run supplies. */
export type PageJsCssInput = Omit<PageJsCss, "routeType">;

/**
 * The page's JS and CSS input, or undefined when no viewport has coverage. A file's transfer bytes are the largest of its
 * records over the viewports (the encoded size when encoded). Without a record the decoded text length stands in. A first-party
 * script with a source map gets its unused bytes attributed to modules; a third-party script gets none, and no source map is fetched for it.
 */
export async function pageJsCssInput(
  pageUrl: string,
  views: ViewEvidence[],
  sourceMapOf: (chunk: string) => Promise<SourceMapData | undefined>,
  budgeted: Budgeted,
): Promise<PageJsCssInput | undefined> {
  if (!views.some((v) => v.coverage !== undefined)) return undefined;
  const js = coverageByFile(views.map((v) => v.coverage?.js ?? []));
  const css = coverageByFile(views.map((v) => v.coverage?.css ?? []));
  // Whether the markup names a file on any view; a page with no served scripts on any view has no answer (undefined).
  // Both sides are compared by normalizedUrlKey: absolute, path decoded, fragment dropped, query kept (a `?dpl=` build id is part of the file's URL).
  const markupKnown = views.some((v) => v.markup !== undefined);
  const named = new Set(views.flatMap((v) => (v.markup ?? []).map((url) => normalizedUrlKey(url, pageUrl)).filter((k): k is string => k !== undefined)));
  // A file a view requested before its load event was loaded up front by the page (not prefetched; see isLazyUnrun).
  const early = requestedEarlyOf(views, pageUrl);
  // The largest share of a file's bytes that ran on one view. A file absent from a view ran nothing there.
  const viewShare = new Map<string, number>();
  for (const v of views) {
    for (const file of coverageByFile([v.coverage?.js ?? []])) {
      if (file.totalBytes > 0) viewShare.set(file.url, Math.max(viewShare.get(file.url) ?? 0, file.usedBytes / file.totalBytes));
    }
  }
  // The text of each file, by URL and length (the key coverageByFile groups by).
  const texts = new Map<string, string>();
  for (const v of views) {
    for (const entry of [...(v.coverage?.js ?? []), ...(v.coverage?.css ?? [])]) {
      if (entry.text !== undefined) texts.set(`${entry.url}\n${entry.text.length}`, entry.text);
    }
  }
  // The largest transfer size seen for each URL over the viewports.
  const transfer = new Map<string, number>();
  for (const v of views) {
    for (const r of v.resources ?? []) {
      const bytes = r.transferBytes ?? r.bytes;
      transfer.set(r.url, Math.max(transfer.get(r.url) ?? 0, bytes));
    }
  }
  // Every script response of the page, once per URL, with its wire bytes (the vendor lines sum them).
  const scripts = [...transfer.entries()].flatMap(([url]) => {
    const isScript = views.some((v) => (v.resources ?? []).some((r) => r.url === url && r.resourceType === "script"));
    return isScript ? [{ url, transferBytes: transfer.get(url) ?? 0 }] : [];
  });
  // The page's own URL is the document: its inline blocks (scripts and styles with no src) are parts of it, so each takes
  // its share of the document's transfer bytes (the compression ratio of the document times its size), not the whole.
  let documentRatio = 1;
  for (const v of views) {
    for (const r of v.resources ?? []) {
      if (r.url === pageUrl && r.bytes > 0 && r.transferBytes !== undefined) documentRatio = r.transferBytes / r.bytes;
    }
  }
  // The decoded size of each URL (the largest over the viewports): a file served at its decoded size is uncompressed.
  const decoded = new Map<string, number>();
  for (const v of views) {
    for (const r of v.resources ?? []) decoded.set(r.url, Math.max(decoded.get(r.url) ?? 0, r.bytes));
  }
  const chunks: ChunkInput[] = [];
  // Inline <style> blocks share the page's URL in coverage. Each gets its ordinal key here, in the merged coverage order (after the
  // per-viewport merge, so one block is one key on every viewport).
  let inlineStyles = 0;
  for (const [kind, files] of [["js", js], ["css", css]] as const) {
    for (const file of files) {
      const text = texts.get(`${file.url}\n${file.totalBytes}`);
      if (text === undefined) continue;
      // A file served uncompressed is sized at its gzip size: the compression line claims the difference, and the unused share
      // applies to what the file costs compressed, so the two lines add up to at most the bytes served. A compressed file keeps
      // its served size.
      const served = file.url === pageUrl ? Math.round(file.totalBytes * documentRatio) : (transfer.get(file.url) ?? Buffer.byteLength(text, "utf8"));
      const decodedSize = file.url === pageUrl ? undefined : decoded.get(file.url);
      const uncompressed = decodedSize === undefined || served >= decodedSize * 0.95;
      const transferBytes = uncompressed ? Math.min(served, gzipSync(text).length) : served;
      let modules: ModuleUnused[] = [];
      let hasMap = false;
      // The ids a chunk without a source map defines (its modules are named from a build's manifest, see next-modules.ts).
      let moduleIds: string[] = [];
      if (kind === "js" && vendorOf(file.url, pageUrl) === undefined) {
        const map = await sourceMapOf(file.url);
        if (map !== undefined) {
          hasMap = true;
          const attributed = await budgeted(`js:attr:${file.url}:${digestOf(text)}`, async () => attributeUnused(file, text, map));
          modules = attributed ?? [];
        } else {
          moduleIds = moduleIdsOf(text);
        }
      }
      const minify = await budgeted(minifyCacheKey(kind, digestOf(text)), () => minifyVerdict(text, kind));
      const inlineStyle = kind === "css" && file.url === pageUrl;
      chunks.push({
        url: inlineStyle ? inlineStyleKey(pageUrl, inlineStyles++) : file.url,
        kind,
        totalBytes: file.totalBytes,
        usedBytes: file.usedBytes,
        transferBytes,
        ...(minify !== undefined && minify !== null ? { minify } : {}),
        modules,
        hasMap,
        ...(kind === "js" && markupKnown ? { markupNamed: named.has(normalizedUrlKey(file.url, pageUrl) ?? file.url) } : {}),
        ...(kind === "js" && markupKnown && !named.has(normalizedUrlKey(file.url, pageUrl) ?? file.url) && early.has(normalizedUrlKey(file.url, pageUrl) ?? file.url) ? { requestedEarly: true } : {}),
        ...(kind === "js" && viewShare.has(file.url) ? { maxViewUsedShare: viewShare.get(file.url) } : {}),
        ...(moduleIds.length > 0 ? { moduleIds } : {}),
      });
    }
  }
  // A file served in more than one variant (its text differs by the user agent) is one file: one chunk, the largest variant.
  const largest = new Map<string, ChunkInput>();
  for (const chunk of chunks) {
    if (chunk.url === pageUrl) continue;
    const key = `${chunk.kind}\n${chunk.url}`;
    const known = largest.get(key);
    if (known === undefined || chunk.totalBytes > known.totalBytes) largest.set(key, chunk);
  }
  const kept = chunks.filter((chunk) => chunk.url === pageUrl || largest.get(`${chunk.kind}\n${chunk.url}`) === chunk);
  // A dev server serves its own client scripts: the page is judged as one (see DEV_SERVER_URL in findings.ts).
  const devServer = views.some((v) => (v.resources ?? []).some((r) => DEV_SERVER_URL.test(r.url)));
  return { pageUrl, afterScroll: true, chunks: kept, scripts, devServer };
}

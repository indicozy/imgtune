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
import { minifyCacheKey, minifyVerdict } from "./minify.js";
import { vendorOf } from "./vendors.js";

/** One viewport's evidence: its coverage (js/capture.ts) and its resource records (for the transfer bytes). */
export interface ViewEvidence {
  coverage?: CoverageRead;
  resources?: ResourceRecord[];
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
      if (kind === "js" && vendorOf(file.url, pageUrl) === undefined) {
        const map = await sourceMapOf(file.url);
        if (map !== undefined) {
          hasMap = true;
          const attributed = await budgeted(`js:attr:${file.url}:${digestOf(text)}`, async () => attributeUnused(file, text, map));
          modules = attributed ?? [];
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

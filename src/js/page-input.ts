// The per-page part of the JS and CSS weight check: a page's coverage (merged over its viewports), each file's transfer
// bytes, its module attribution through the source map, and its minify verdict. It runs in the page's resource job, inside
// the --resource-time budget, and keeps no file text. The run-level part (run-level.ts) compares pages.

import type { SourceMapData } from "../locate.js";
import { digestOf } from "../resources/cache.js";
import type { ResourceRecord } from "../resources/types.js";
import { attributeUnused, type ModuleUnused } from "./attribute.js";
import type { CoverageRead } from "./capture.js";
import { coverageByFile } from "./coverage.js";
import type { ChunkInput, PageJsCss } from "./findings.js";
import { minifyVerdict } from "./minify.js";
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
  const chunks: ChunkInput[] = [];
  for (const [kind, files] of [["js", js], ["css", css]] as const) {
    for (const file of files) {
      const text = texts.get(`${file.url}\n${file.totalBytes}`);
      if (text === undefined) continue;
      const transferBytes = transfer.get(file.url) ?? Buffer.byteLength(text, "utf8");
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
      const minify = await budgeted(`js:minify:${kind}:${digestOf(text)}`, () => minifyVerdict(text, kind));
      chunks.push({
        url: file.url,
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
  return { pageUrl, afterScroll: true, chunks };
}

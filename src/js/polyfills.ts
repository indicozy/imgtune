// Legacy polyfills and transforms that a modern browser loads for nothing: known polyfill modules in a chunk's source map,
// and whole polyfill files (Next's polyfills chunk, polyfill.io, cdnjs polyfill). The scan's browser runs every feature
// these fill, so any of them is bytes the page could drop by raising the browserslist target. Pure.

import type { ModuleUnused } from "./attribute.js";

/** One polyfill: its name (as the hint says it), and the module name or the file URL that identifies it. */
export interface PolyfillPattern {
  name: string;
  /** Matches a ModuleUnused.module, such as "pkg:core-js". */
  module?: RegExp;
  /** Matches a chunk URL. */
  url?: RegExp;
}

export const POLYFILL_PATTERNS: readonly PolyfillPattern[] = [
  { name: "core-js", module: /^pkg:core-js(?:-pure)?$/ },
  { name: "regenerator-runtime", module: /^pkg:regenerator-runtime$/ },
  { name: "@babel/polyfill", module: /^pkg:@babel\/polyfill$/ },
  { name: "whatwg-fetch", module: /^pkg:whatwg-fetch$/ },
  { name: "promise-polyfill", module: /^pkg:promise-polyfill$/ },
  { name: "Next polyfills chunk", url: /\/_next\/static\/chunks\/polyfills-[\w-]+\.js(?:[?#]|$)/ },
  { name: "polyfill.io", url: /^https?:\/\/(?:[\w-]+\.)*polyfill\.io\// },
  { name: "cdnjs polyfill", url: /^https?:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/[^/]*polyfill[^/]*\//i },
];

/** One polyfill on a page: the chunk it is in, the module (absent for a whole file), and the bytes the page loads for it. */
export interface PolyfillHit {
  name: string;
  chunkUrl: string;
  module?: string;
  bytes: number;
  hint: string;
}

/** The fixed hint for a polyfill. The name is the polyfill's own, so the text reads the same for every one. */
export function hintFor(name: string): string {
  return `raise the browserslist target or drop ${name}; modern browsers do not need it`;
}

/**
 * The polyfills of one page. A polyfill file (matched by URL) is one hit with the file's bytes, and the modules inside that
 * file are not counted again. Modules are matched by name in every other chunk. The hits are sorted by bytes.
 */
export function polyfillFindings(
  modulesPerChunk: { chunkUrl: string; modules: ModuleUnused[] }[],
  chunks: { url: string; totalBytes: number }[],
): PolyfillHit[] {
  const hits: PolyfillHit[] = [];
  const fileChunks = new Set<string>();
  for (const chunk of chunks) {
    const pattern = POLYFILL_PATTERNS.find((p) => p.url?.test(chunk.url) === true);
    if (pattern === undefined) continue;
    fileChunks.add(chunk.url);
    hits.push({ name: pattern.name, chunkUrl: chunk.url, bytes: chunk.totalBytes, hint: hintFor(pattern.name) });
  }
  for (const { chunkUrl, modules } of modulesPerChunk) {
    if (fileChunks.has(chunkUrl)) continue;
    for (const entry of modules) {
      const pattern = POLYFILL_PATTERNS.find((p) => p.module?.test(entry.module) === true);
      if (pattern !== undefined) {
        hits.push({ name: pattern.name, chunkUrl, module: entry.module, bytes: entry.totalBytes, hint: hintFor(pattern.name) });
      }
    }
  }
  return hits.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
}

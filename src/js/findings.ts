// JS and CSS weight findings (spec §7): turns each page's coverage, module attribution, duplicates, polyfills, minify verdicts
// and vendor table into ResourceFinding objects. Takes the results of the other modules in this folder plus each file's
// compressed size and the page's route type; it reads no file and no browser. Pure apart from the async minify check.
//
// Not here yet (left to the wiring task): the render-blocking CSS check (unused CSS at first paint), and the file:line of an
// import for a never-runs module (see the TODO in neverRunFindings). Those need the capture and the import graph.

import { createHash } from "node:crypto";
import { labelFinding } from "../resources/phase.js";
import type { ResourceFinding } from "../resources/types.js";
import { safeText } from "../text.js";
import type { ModuleUnused } from "./attribute.js";
import { duplicatePackages } from "./duplicates.js";
import type { MinifyVerdict } from "./minify.js";
import { polyfillFindings } from "./polyfills.js";
import { unusedEverywhere, vendorName, vendorOf, vendorTable } from "./vendors.js";

/** A file is reported when at least this share of its bytes is unused on the page (inclusive). */
export const FILE_UNUSED_MIN = 0.3;
/**
 * The share of a module's bytes that may run and still count as never running: a boundary byte of a neighbouring line (a newline
 * or a semicolon the coverage attributes to the module) is not code the module runs.
 */
export const NEVER_RUNS_MAX_USED = 0.01;
/** Rows of the text output per page, heaviest first. The JSON keeps every finding (see jsCssTextRows). */
export const JS_TEXT_ROWS = 10;

/** One script or stylesheet of a page, with its coverage, the modules attributed to it and its compressed size. */
export interface ChunkInput {
  url: string;
  kind: "js" | "css";
  /** The file's size in coverage units (code units of its text). Only the share of it that is unused is used. */
  totalBytes: number;
  usedBytes: number;
  /** Compressed bytes the page downloaded for the file. The unused share is applied to this (spec: transfer bytes). */
  transferBytes: number;
  /** The minify verdict of the file (minifyVerdict), when it was checked: the page job computes it, so the text is not kept. */
  minify?: MinifyVerdict;
  /** Modules from attributeUnused. Empty without a source map. */
  modules: ModuleUnused[];
  hasMap: boolean;
  /** JS only: whether the markup names the file (script[src] or a preload) on any view. Undefined without the page's requested data. */
  markupNamed?: boolean;
  /** JS only, with markupNamed false: a view requested the file before the page's load event (the page's own scripts loaded it during
   * load). Undefined when no view has the timing and the load time, so the file is judged as prefetched (see isPrefetch). */
  requestedEarly?: boolean;
  /** JS only: the largest share of the file's bytes that ran on one view. Undefined when it was not measured. */
  maxViewUsedShare?: number;
  /** JS with no source map: the module ids the chunk defines (chunk-modules.ts). The run turns them into names (see names). */
  moduleIds?: string[];
  /** JS with no source map and a build's manifest: the modules the chunk holds, project files first (next-modules.ts). */
  names?: ModuleName[];
}

/** A module a chunk holds, named from a build's manifest: a project file (its path) or a package (its name). */
export interface ModuleName {
  name: string;
  project: boolean;
  /** Next.js builds only: how many of the build's route manifests list the module, of how many (next-modules.ts). */
  routes?: { listed: number; of: number };
}

/** A chunk that bundles shared code with route-specific code (see mixedChunks). */
export interface MixedChunk {
  /** A module most routes use (listed by at least MIXED_SHARED_SHARE of them). */
  shared: string;
  /** A project module few routes use, and at least one does. */
  specific: string;
  listed: number;
  of: number;
}

/** A JS file the page's markup does not name, that ran at most this share on every view, is prefetched route code (isPrefetch). */
export const PREFETCH_MAX_USED = 0.02;
/** A chunk loaded on this many scanned pages (at least 3, and 80% of them) counts as loaded on the run's pages (see mixedChunks). */
const MIXED_MIN_PAGES = 3;
const MIXED_MIN_SHARE = 0.8;
/** A module listed by at least this share of the build's routes is shared; by at most MIXED_SPECIFIC_SHARE, route-specific. */
export const MIXED_SHARED_SHARE = 0.8;
export const MIXED_SPECIFIC_SHARE = 0.2;
/** Rows of the prefetch group in the text output. */
export const PREFETCH_TEXT_ROWS = 5;

/** The fewest scanned pages that judge "did not run during load" (per route type) and "loaded on all N pages" (per run). */
export const MIN_JUDGED_PAGES = 2;

/** One scanned page: its route type (pages of one type are compared for "never runs"), its chunks, and whether its coverage
 * includes the scroll pass (a module is called "never runs" only when it does). */
export interface PageJsCss {
  pageUrl: string;
  routeType: string;
  afterScroll: boolean;
  chunks: ChunkInput[];
  /** Every script response of the page: its URL and its wire bytes (the largest over the viewports). The vendor lines sum these. */
  scripts?: { url: string; transferBytes: number }[];
  /** The page was served by a dev server (its scripts include a dev-only client, see DEV_SERVER_URL). Build code is not judged there. */
  devServer?: boolean;
}

/**
 * A URL only a dev server serves: the Vite client, Vite's module ids (/@id/), file system (/@fs/) and dependency cache, React
 * Refresh, the Next dev HMR and overlay. A content-hash query (?v=) is NOT here: production CDNs (Shopify) use it too.
 */
export const DEV_SERVER_URL = /\/@vite\/client|\/@id\/|\/@fs\/|\/node_modules\/\.vite\/|\/@react-refresh|\/_next\/webpack-hmr|__nextjs_original-stack-frame|\/_next\/static\/development\//;
/**
 * The findings of a page served by a dev server, with the build-only savings dropped: its minify and compression lines (a dev
 * server serves unminified, uncompressed modules, so they are not production savings), and a module the dev server names twice
 * (a Vite ?v=<hash> query) keeps one line, keyed by the URL without that query. Applied to the resource findings and to the JS lines.
 */
export function devServerFindings(findings: ResourceFinding[]): ResourceFinding[] {
  const live = findings.filter((f) => f.kind !== "compression" && !f.id.includes(":minify:"));
  const keyOf = (f: ResourceFinding): string | undefined => (f.kind === "js" && f.url !== "" ? `${f.kind}:${withoutViQuery(f.url)}` : undefined);
  const best = new Map<string, ResourceFinding>();
  for (const f of live) {
    const key = keyOf(f);
    if (key === undefined) continue;
    const prev = best.get(key);
    if (prev === undefined || f.savedBytes > prev.savedBytes) best.set(key, f);
  }
  return live.filter((f) => {
    const key = keyOf(f);
    return key === undefined || best.get(key) === f;
  });
}

/** A URL without its content-hash `v` query (Vite's ?v=<hex>). */
export function withoutViQuery(url: string): string {
  return url.replace(/([?&])v=[0-9a-f]{6,}(&|$)/, (_m, sep: string, end: string) => (end === "&" ? sep : "")).replace(/\?$/, "");
}

/** A module path that is build or tooling code (the dev runtimes, HMR clients, the bundler runtimes): not shipped for the user. */
export const BUILD_CODE_MODULE = /react-refresh|webpack-hmr|@vite\/client|webpack\/runtime|__webpack_require__|turbopack|__nextjs|next\/dist\/client\/dev|dev-overlay|react-dev-overlay/i;
export const DEV_BUILD_NOTE = "dev-server build code not judged; scan a production build";

export interface PageJsCssFindings {
  pageUrl: string;
  findings: ResourceFinding[];
  /**
   * The page's notes that are not findings: a route type too small to judge, and the dev-server build note. They are not
   * resources, hints or totals; the text output and the page's JSON (jsNotes) carry them.
   */
  notes: string[];
}

const hash = (text: string): string => createHash("sha1").update(text).digest("hex").slice(0, 12);
const kib = (bytes: number): string => (bytes < 10 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${Math.round(bytes / 1024)} KB`);
const pct = (share: number): string => `${Math.round(share * 100)}%`;
const shown = (text: string, limit = 120): string => safeText(text, limit);

/** The last path segment of a file URL, for the text (the URL itself stays in the JSON). */
function fileOf(url: string): string {
  const inline = url.indexOf(INLINE_STYLE_MARK);
  if (inline >= 0) return `inline <style> ${Number(url.slice(inline + INLINE_STYLE_MARK.length)) + 1}`;
  try {
    const last = new URL(url).pathname.split("/").filter((s) => s !== "").pop();
    return shown(last ?? url, 80);
  } catch {
    return shown(url, 80);
  }
}

/**
 * Whether a JS file is prefetched route code: the markup does not name it (so the framework's loader fetched it), no view requested it
 * before the page's load event (requestedEarly), and it ran at most PREFETCH_MAX_USED on every view. With no requested data on the page
 * (markupNamed undefined), nothing is prefetched.
 */
export function isPrefetch(c: ChunkInput, pageUrl: string): boolean {
  if (c.kind !== "js" || c.markupNamed !== false || c.requestedEarly === true || isInlineChunk(c.url, pageUrl) || c.totalBytes <= 0) return false;
  return (c.maxViewUsedShare ?? c.usedBytes / c.totalBytes) <= PREFETCH_MAX_USED;
}

/**
 * Whether a JS file is loaded during page load but never run (lazyUnrun): the markup does not name it, a view requested it before the
 * load event, and it ran at most PREFETCH_MAX_USED on every view. A waste finding, with its saving.
 */
export function isLazyUnrun(c: ChunkInput, pageUrl: string): boolean {
  if (c.kind !== "js" || c.markupNamed !== false || c.requestedEarly !== true || isInlineChunk(c.url, pageUrl) || c.totalBytes <= 0) return false;
  return (c.maxViewUsedShare ?? c.usedBytes / c.totalBytes) <= PREFETCH_MAX_USED;
}

/** A finding that is prefetched route code (its own group in the text output, no saving). */
export const isPrefetchFinding = (f: ResourceFinding): boolean => f.details?.prefetch === true;

/**
 * The chunks that mix shared code with route-specific code: a file loaded up front (the markup names it, or lazyUnrun), loaded on every
 * scanned page of the run (or on at least 80% of them, at least 3 pages), at most PREFETCH_MAX_USED used on average, that holds a
 * module most routes list (at least MIXED_SHARED_SHARE, e.g. a footer) and a project module few routes list (at most
 * MIXED_SPECIFIC_SHARE, and at least one, e.g. a product page). The route counts come from the build's manifests (ModuleName.routes).
 * Without route data nothing is flagged, and shared code alone is not mixed.
 */
export function mixedChunks(pages: PageJsCss[]): Map<string, MixedChunk> {
  const out = new Map<string, MixedChunk>();
  if (pages.length < MIN_JUDGED_PAGES) return out;
  const pagesOf = new Map<string, number>();
  const copies = new Map<string, ChunkInput[]>();
  for (const page of pages) {
    const here = new Set<string>();
    for (const c of page.chunks) {
      if (c.kind !== "js" || isInlineChunk(c.url, page.pageUrl)) continue;
      if (!here.has(c.url)) pagesOf.set(c.url, (pagesOf.get(c.url) ?? 0) + 1);
      here.add(c.url);
      copies.set(c.url, [...(copies.get(c.url) ?? []), c]);
    }
  }
  for (const [url, list] of copies) {
    const n = pagesOf.get(url) ?? 0;
    const onEnough = n === pages.length || (n >= MIXED_MIN_PAGES && n / pages.length >= MIXED_MIN_SHARE);
    if (!onEnough || !list.every((c) => c.markupNamed === true || c.requestedEarly === true)) continue;
    const used = list.reduce((sum, c) => sum + (c.totalBytes > 0 ? c.usedBytes / c.totalBytes : 1), 0) / list.length;
    if (used > PREFETCH_MAX_USED) continue;
    const routed = list.flatMap((c) => (c.names ?? []).flatMap((m) => (m.project && m.routes !== undefined && m.routes.of > 0 ? [{ name: m.name, listed: m.routes.listed, of: m.routes.of }] : [])));
    const shared = routed.find((m) => m.listed >= MIXED_SHARED_SHARE * m.of);
    const specific = routed.find((m) => m !== shared && m.listed >= 1 && m.listed <= MIXED_SPECIFIC_SHARE * m.of);
    if (shared !== undefined && specific !== undefined) out.set(url, { shared: shared.name, specific: specific.name, listed: specific.listed, of: specific.of });
  }
  return out;
}

/** The module names of a chunk for a label: the first two, and how many more ("a, b +3"). Undefined without names. */
export function namesLabel(c: ChunkInput): string | undefined {
  const names = c.names ?? [];
  if (names.length === 0) return undefined;
  const more = names.length > 2 ? ` +${names.length - 2}` : "";
  return `${names.slice(0, 2).map((m) => shown(m.name, 80)).join(", ")}${more}`;
}

/** The fix line of a mixed chunk (see mixedChunks). */
export function mixedFixOf(mixed: MixedChunk): string {
  return `this chunk bundles ${mixed.shared} (used on every page) with ${mixed.specific} (used on ${mixed.listed} of ${mixed.of} routes); every page downloads both. Import ${mixed.specific} only where it is used (or with next/dynamic) so the bundler can split it.`;
}

/** Transfer bytes per source byte of a file: the compressed size spread over its size. */
const ratioOf = (c: ChunkInput): number => (c.totalBytes > 0 ? c.transferBytes / c.totalBytes : 0);

/**
 * The packages of a framework's runtime (react, react-dom, react-router, scheduler, next, astro, svelte, vue, nuxt). Their code is
 * what the framework ships to every page: the site owner cannot split or lazy-load it, so it is not a saving (see isFrameworkRuntime).
 */
export const FRAMEWORK_PACKAGES = ["react", "react-dom", "react-router", "scheduler", "next", "astro", "svelte", "vue", "nuxt"];
/**
 * The file-name rules of a framework's runtime, for a page with no source map: the bundler's name, and where the file must be (its
 * path, when the name alone is too common). Only a same-origin, non-inline .js file is judged this way (see noMapRuntimeOf).
 * Kept short on purpose: a file that matches no rule is app code.
 */
export const FRAMEWORK_FILES: { name: RegExp; path?: RegExp }[] = [
  { name: /^entry\.client/i },
  { name: /^jsx-runtime/i },
  { name: /^framework-/i, path: /\/_next\/static\/chunks\// },
  { name: /^main-app/i, path: /\/_next\/static\/chunks\// },
];

const isFrameworkPackage = (name: string): boolean => FRAMEWORK_PACKAGES.some((p) => name === p || name.startsWith(`${p}/`));

/**
 * The key of the n-th inline <style> block of a page (0-based, in coverage order). A stylesheet with no URL is reported under the page's
 * URL, so every inline block would share one URL and one title (primevue-rc8 2): the key gives each its own, stable across a fix to the
 * page's other CSS. The key is not a fetchable URL: it names the page and the block.
 */
export const INLINE_STYLE_MARK = "#inline-style-";
export function inlineStyleKey(pageUrl: string, n: number): string {
  return `${pageUrl}${INLINE_STYLE_MARK}${n}`;
}

/** Whether a chunk is an inline block of its page: the page's own URL (an inline script), or an inline style's key. */
export function isInlineChunk(url: string, pageUrl: string): boolean {
  return url === pageUrl || url.startsWith(`${pageUrl}${INLINE_STYLE_MARK}`);
}

/**
 * A same-origin, non-inline .js file whose name and path match a framework rule (FRAMEWORK_FILES). An inline block, a file on another
 * origin (a vendor's widget, even one named like a runtime) and a file of another kind are never judged this way.
 */
function noMapRuntimeOf(c: ChunkInput, pageUrl: string): boolean {
  if (isInlineChunk(c.url, pageUrl)) return false;
  let file: URL;
  let page: URL;
  try {
    file = new URL(c.url);
    page = new URL(pageUrl);
  } catch {
    return false;
  }
  if (file.origin !== page.origin || !file.pathname.toLowerCase().endsWith(".js")) return false;
  const name = basenameOf(c.url);
  return FRAMEWORK_FILES.some((rule) => rule.name.test(name) && (rule.path === undefined || rule.path.test(file.pathname)));
}

/**
 * Why a chunk's unused bytes are framework runtime, or undefined when they are not. "map": with a source map, the unused bytes of
 * each module decide: at least one framework module is unused, and the unused bytes of every other module (and of the bytes no module
 * claims) are boundary noise (NEVER_RUNS_MAX_USED of the file). "name": with no map, a same-origin file matching FRAMEWORK_FILES
 * (the caller prints it as likely, since the modules are not known). A chunk with any app code unused is not framework runtime.
 */
export function frameworkBasisOf(c: ChunkInput, pageUrl: string): "map" | "name" | undefined {
  if (c.kind !== "js" || c.totalBytes - c.usedBytes <= 0) return undefined;
  const attributed = c.modules.filter((m) => m.unusedBytes > 0);
  if (c.hasMap && attributed.length > 0) {
    const framework = attributed.filter((m) => m.package !== undefined && isFrameworkPackage(m.package));
    const other = attributed.filter((m) => !(m.package !== undefined && isFrameworkPackage(m.package)));
    const frameworkUnused = framework.reduce((sum, m) => sum + m.unusedBytes, 0);
    const otherUnused = other.reduce((sum, m) => sum + m.unusedBytes, 0);
    return frameworkUnused > 0 && otherUnused <= NEVER_RUNS_MAX_USED * c.totalBytes ? "map" : undefined;
  }
  return noMapRuntimeOf(c, pageUrl) ? "name" : undefined;
}

/** Whether a chunk's unused bytes are framework runtime (see frameworkBasisOf). */
export function isFrameworkRuntime(c: ChunkInput, pageUrl: string): boolean {
  return frameworkBasisOf(c, pageUrl) !== undefined;
}

/** The last path segment of a URL, undecoded (empty for a URL with none). */
function basenameOf(url: string): string {
  try {
    return new URL(url).pathname.split("/").filter((s) => s !== "").pop() ?? "";
  } catch {
    return url;
  }
}

/**
 * The file-level finding: the share of the file unused on the page, applied to its transfer bytes. `inline`: the file is one of the
 * page's inline blocks (its URL is the page's), so its saving is a share of the document's transfer bytes (see page-input.ts).
 * A framework runtime file (isFrameworkRuntime) is informational: no saving, the unused bytes are named in the details.
 */
function fileFinding(c: ChunkInput, unusedShare: number, key: string, inline: boolean, pageUrl: string, base: number, mixed?: MixedChunk): ResourceFinding {
  const plain = fileOf(c.url);
  const names = namesLabel(c);
  const file = names === undefined ? plain : `${plain} (${names})`;
  // The unused share applies to what the minify line leaves (base): the two lines add up to at most the file's transfer.
  const saved = unusedShare * base;
  const basis = frameworkBasisOf(c, pageUrl);
  if (basis !== undefined) {
    // With a map the modules say it is the framework; with no map the file name only suggests it, so the title says "likely".
    const label = basis === "map" ? "framework runtime: not counted" : "likely framework runtime (no source map)";
    return {
      id: `${c.kind}:${hash(key)}`,
      kind: c.kind,
      url: c.url,
      bytes: c.transferBytes,
      savedBytes: 0,
      estimate: true,
      title: `${label}: ${file}: ${pct(unusedShare)} unused on this page (${kib(saved)} of transfer)`,
      fix: [`framework runtime: the framework ships this code to every page; no project change is named (not a saving)`],
      details: { unusedShare, decodedBytes: c.totalBytes, usedBytes: c.usedBytes, frameworkRuntime: true, frameworkBasis: basis, unusedTransfer: saved, ...(inline ? { inline: true } : {}) },
    };
  }
  const splitLine = `split or lazy-load: ${file} uses ${pct(1 - unusedShare)} on this page`;
  // Loaded during page load but never run (isLazyUnrun): the page's own scripts fetch it, so the fix names what imports it.
  const lazy = isLazyUnrun(c, pageUrl);
  const lazyLine = "the page's own scripts fetch this file during load (a lazy component or dynamic import) and do not run it; find what imports it and load it only when it is shown";
  return {
    id: `${c.kind}:${hash(key)}`,
    kind: c.kind,
    url: c.url,
    bytes: c.transferBytes,
    savedBytes: saved,
    estimate: true,
    title: lazy ? `${file} is loaded while the page loads but never runs here: ${kib(saved)}` : `${file}: ${pct(unusedShare)} unused on this page (${kib(saved)} of transfer)`,
    fix: lazy ? [lazyLine, ...(mixed === undefined ? [] : [mixedFixOf(mixed)])] : mixed === undefined ? [splitLine] : [mixedFixOf(mixed), splitLine],
    // The sizes are of the captured text (decoded); the saving is the unused share of the transfer bytes.
    details: {
      unusedShare,
      decodedBytes: c.totalBytes,
      usedBytes: c.usedBytes,
      ...(inline ? { inline: true } : {}),
      ...(names !== undefined ? { modules: (c.names ?? []).map((m) => shown(m.name, 200)) } : {}),
      ...(mixed !== undefined ? { mixed: true } : {}),
      ...(lazy ? { lazyUnrun: true } : {}),
    },
  };
}

/**
 * The finding of a prefetched route file (isPrefetch): no saving, since the page does not run it and the framework fetches it for the
 * links. Its unused bytes are claimed here (unusedTransfer), so the vendor line does not count them again.
 */
function prefetchFinding(c: ChunkInput, key: string): ResourceFinding {
  const share = c.totalBytes > 0 ? (c.totalBytes - c.usedBytes) / c.totalBytes : 1;
  const names = namesLabel(c);
  return {
    id: `js:prefetch:${hash(key)}`,
    kind: "js",
    url: c.url,
    bytes: c.transferBytes,
    savedBytes: 0,
    estimate: true,
    title: `${fileOf(c.url)}${names !== undefined ? ` (${names})` : ""} is prefetched route code (loaded by the page's scripts, never run here): ${kib(c.transferBytes)}`,
    fix: ["prefetching code for linked pages is normal; turn it off only for links people rarely click (Next.js: <Link prefetch={false}>)"],
    details: {
      prefetch: true,
      unusedShare: share,
      decodedBytes: c.totalBytes,
      usedBytes: c.usedBytes,
      unusedTransfer: share * c.transferBytes,
      ...(names !== undefined ? { modules: (c.names ?? []).map((m) => shown(m.name, 200)) } : {}),
    },
  };
}

/** The bytes a finding claims of a file, for the vendor line: a framework runtime line claims its unused bytes, though it saves none. */
function claimedBytesOf(f: ResourceFinding): number {
  return (f.details?.frameworkRuntime === true || f.details?.prefetch === true) && typeof f.details.unusedTransfer === "number" ? f.details.unusedTransfer : f.savedBytes;
}

/** A CSS or minify saving too small to act on: under 1 KB, or under 5% of the file's transfer bytes. Not reported. */
const TINY_SAVING_BYTES = 1024;
const TINY_SAVING_SHARE = 0.05;
const tinySaving = (saved: number, c: ChunkInput): boolean => saved < TINY_SAVING_BYTES || saved < TINY_SAVING_SHARE * c.transferBytes;

/** The minify finding of one file: the calibrated saved share of its whole transfer (the unused line takes its share of the rest). */
function minifyFinding(c: ChunkInput, verdict: MinifyVerdict, key: string): ResourceFinding {
  const file = fileOf(c.url);
  const saved = verdict.savedShare * c.transferBytes;
  return {
    id: `${c.kind}:minify:${hash(key)}`,
    kind: c.kind,
    url: c.url,
    bytes: c.transferBytes,
    savedBytes: saved,
    estimate: true,
    // A JavaScript share is calibrated against measured minifier output (minify.ts: MINIFY_SAVED_MULTIPLIER). A CSS share is the strip
    // share, since CSS is not calibrated (val6 review 8). The title's share is of the whole file.
    title:
      c.kind === "js"
        ? `${file} is not minified: ${kib(verdict.bytes)} source, a minifier would make it about ${pct(verdict.savedShare)} smaller (estimate, calibrated on measured minifier output)`
        : `${file} is not minified: ${kib(verdict.bytes)} source, comments and whitespace are ${pct(verdict.savedShare)} of it (estimate: the strip share, CSS is not calibrated)`,
    fix: [
      `enable minification for ${file}`,
      `expected: about ${kib(saved)} less transfer (estimate: the calibrated share of the whole transfer; the unused line takes its share of the rest)`,
    ],
    // minify: true lets labelFinding word the action for a third-party file (the vendor's build, val5 react-dev 8).
    details: { sourceBytes: verdict.bytes, minifiedBytes: verdict.minifiedBytes, minify: true },
  };
}

/** One module of a page, with its bytes summed over the chunks it is in. */
interface ModuleEntry {
  label: string;
  module: string;
  package?: string;
  version?: string;
  url: string;
  total: number;
  unused: number;
  transfer: number;
}

/** The page's modules keyed by name and version. The file's own bucket (its URL) is not a module. */
function modulesOf(page: PageJsCss): Map<string, ModuleEntry> {
  const found = new Map<string, ModuleEntry>();
  for (const c of page.chunks) {
    // A prefetched file is route code the page did not run (its own finding): it is not a module that never runs.
    if (isPrefetch(c, page.pageUrl)) continue;
    for (const m of c.modules) {
      if (m.module === c.url) continue;
      const key = `${m.module}@${m.version ?? ""}`;
      const entry = found.get(key) ?? {
        label: m.package !== undefined ? `${m.package}${m.version !== undefined ? `@${m.version}` : ""}` : m.module,
        module: m.module,
        ...(m.package !== undefined ? { package: m.package } : {}),
        ...(m.version !== undefined ? { version: m.version } : {}),
        url: c.url,
        total: 0,
        unused: 0,
        transfer: 0,
      };
      entry.total += m.totalBytes;
      entry.unused += m.unusedBytes;
      entry.transfer += m.totalBytes * ratioOf(c);
      found.set(key, entry);
    }
  }
  return found;
}

/**
 * "Never runs": a module that every page of its route type loads and that no page of that route runs (every byte unused), with
 * the coverage after the scroll pass. Pages whose coverage lacks the scroll pass make the route ineligible. A module on only
 * some pages of its route is not reported, since it is not loaded on the rest.
 */
function neverRunFindings(pages: PageJsCss[], perPage: ResourceFinding[][], notes: string[][]): void {
  const routes = new Map<string, number[]>();
  pages.forEach((page, i) => routes.set(page.routeType, [...(routes.get(page.routeType) ?? []), i]));
  // A module that any page ran is not "did not run": its code is in use somewhere on the site, whatever its route type.
  const ranSomewhere = new Set<string>();
  for (const page of pages) {
    for (const [key, entry] of modulesOf(page)) if (entry.total > 0 && entry.unused < entry.total * (1 - NEVER_RUNS_MAX_USED)) ranSomewhere.add(key);
  }
  let devNoted = false;
  for (const [routeType, indexes] of routes) {
    if (indexes.length < MIN_JUDGED_PAGES) {
      // One page is no basis for "never runs": one informational line for the route type, when it has JS to judge.
      const first = indexes[0];
      if (pages[first].chunks.length > 0) notes[first].push(notJudgedNote(routeType, indexes.length));
      continue;
    }
    if (indexes.some((i) => !pages[i].afterScroll)) continue;
    const maps = indexes.map((i) => modulesOf(pages[i]));
    for (const key of maps[0].keys()) {
      const entries = maps.map((map) => map.get(key));
      if (ranSomewhere.has(key)) continue;
      if (!entries.every((e) => e !== undefined && e.total > 0 && e.unused >= e.total * (1 - NEVER_RUNS_MAX_USED))) continue;
      // Build or tooling code on a dev server is not what the user ships: no finding, and one note for the run.
      if (indexes.every((i) => pages[i].devServer === true) && BUILD_CODE_MODULE.test(entries[0]!.module)) {
        if (!devNoted) {
          devNoted = true;
          notes[indexes[0]].push(DEV_BUILD_NOTE);
        }
        continue;
      }
      indexes.forEach((pageIndex, j) => {
        const e = entries[j]!;
        // TODO(wiring): the file:line of the import comes from importersOf (src/diff/imports.ts) once the scan has the import
        // graph; until then the finding has no locator and the fix names no line.
        perPage[pageIndex].push({
          id: `js:never:${hash(key)}`,
          kind: "js",
          url: e.url,
          bytes: e.transfer,
          savedBytes: e.transfer,
          estimate: true,
          // Load-time coverage cannot see code that runs on an interaction, so this is a lead (not a headline saving), and it
          // names what the load did not run, not that the code is dead.
          title: `${shown(e.label)} is loaded on ${shown(routeType, 60)} and did not run during load`,
          fix: [
            "import it with dynamic()/import() where it is used",
            "loaded on page load and not run during the scan; check whether it is needed before interaction",
          ],
          details: { module: e.module, package: e.package, version: e.version, routeType, routePages: indexes.length, lead: true },
        });
      });
    }
  }
}

/** The note for a route type that has too few scanned pages to judge "never runs" or "loaded on all N pages" (not a finding). */
function notJudgedNote(routeType: string, pagesScanned: number): string {
  return `not judged: ${shown(routeType, 60)} has ${pagesScanned} scanned page${pagesScanned === 1 ? "" : "s"} (needs ${MIN_JUDGED_PAGES})`;
}

/** The duplicate finding for a page: the saving is the transfer bytes of every copy but the largest. */
function duplicateFinding(d: ReturnType<typeof duplicatePackages>[number], ratios: Map<string, number>): ResourceFinding {
  const transfer = d.copies.map((copy) => copy.totalBytes * (ratios.get(copy.chunkUrl) ?? 0));
  const saved = transfer.reduce((sum, bytes) => sum + bytes, 0) - Math.max(...transfer);
  const name = shown(d.package ?? d.module);
  const versions = (d.versions ?? []).map((v) => shown(v, 64)).join(", ");
  const versionsDup = d.kind === "versions";
  return {
    id: `js:dup:${hash(d.module)}`,
    kind: "js",
    url: d.copies[0].chunkUrl,
    bytes: transfer.reduce((sum, bytes) => sum + bytes, 0),
    savedBytes: saved,
    estimate: true,
    title: versionsDup
      ? `${name} is bundled at ${versions} on this page`
      : `${shown(d.module)} is in ${d.chunks.length} chunks on this page`,
    fix: versionsDup
      ? [`dedupe ${name} (versions ${versions})`, "align the version ranges so one copy is installed"]
      : [`dedupe ${shown(d.module)} (in ${d.chunks.length} chunks)`, "load it from one shared chunk"],
    details: { kind: d.kind, module: d.module, chunks: d.chunks.length, copies: d.copies.length },
  };
}

/**
 * The findings of a set of pages. Each page gets its findings sorted by the bytes they save. The minify check runs once per
 * distinct file is measured once (the page job memoises it). Vendor rows are per page; the "on N of M pages" count is site-wide.
 */
export async function jsCssFindings(input: PageJsCss[]): Promise<PageJsCssFindings[]> {
  // One byte base per script (val3 excalidraw 1): a chunk's transfer bytes are its script response's wire bytes, the same figure the
  // vendor table reads. Two bases for one file (a coverage body and a response) made two lines of one file disagree.
  const pages = input.map((page) => {
    const wire = new Map((page.scripts ?? []).map((sc) => [sc.url, sc.transferBytes]));
    if (wire.size === 0) return page;
    return { ...page, chunks: page.chunks.map((c) => (wire.has(c.url) ? { ...c, transferBytes: wire.get(c.url) as number } : c)) };
  });
  const perPage: ResourceFinding[][] = pages.map(() => []);
  const notes: string[][] = pages.map(() => []);
  // Site-wide: the items of every page, and the ones flagged unused on every page. A flagged item claims all of its bytes
  // once (the everywhere line below), so its per-file line and its minify line claim nothing more.
  const itemsPerPage = pages.map((page) => itemsOf(page));
  // "Loaded on all N pages" (first-party files and vendors) is judged across the run: it needs MIN_JUDGED_PAGES scanned pages in
  // all, whatever their route types. (The per-route rule is for "did not run during load", see neverRunFindings.)
  const runJudged = pages.length >= MIN_JUDGED_PAGES;
  const judged = pages.map(() => runJudged);
  // A file prefetched on any page is not "loaded on all N pages and unused": its prefetch line is its finding (see prefetchFinding).
  // Only a file prefetched on every page it appears on is dropped: where it is markup-named or lazyUnrun on another page, it still counts.
  const appearing = new Map<string, number>();
  const prefetching = new Map<string, number>();
  pages.forEach((page, i) =>
    itemsPerPage[i].forEach((item) => {
      appearing.set(item.key, (appearing.get(item.key) ?? 0) + 1);
      if (page.chunks.some((c) => c.url === item.url && isPrefetch(c, page.pageUrl))) prefetching.set(item.key, (prefetching.get(item.key) ?? 0) + 1);
    }),
  );
  const prefetchKeys = new Set([...appearing].filter(([key, n]) => prefetching.get(key) === n).map(([key]) => key));
  const everywhere = unusedEverywhere(
    pages.flatMap((page, i) => (judged[i] ? [{ pageUrl: page.pageUrl, items: itemsPerPage[i].map(({ key, bytes, usedBytes }) => ({ key, bytes, usedBytes })) }] : [])),
  ).filter((f) => !prefetchKeys.has(f.key));
  const flaggedKeys = new Set(everywhere.map((f) => f.key));
  const mixed = mixedChunks(pages);
  for (let i = 0; i < pages.length; i++) {
    const keyOf = new Map(itemsPerPage[i].map((item) => [item.url, item.key]));
    // The id key of each chunk: its URL, and for an inline block (several blocks share the page's URL) the block's index.
    const seen = new Map<string, number>();
    const idKeyOf = new Map<ChunkInput, string>();
    for (const c of pages[i].chunks) {
      const n = seen.get(c.url) ?? 0;
      seen.set(c.url, n + 1);
      idKeyOf.set(c, n === 0 ? c.url : `${c.url}#${n}`);
    }
    for (const c of pages[i].chunks) {
      const key = idKeyOf.get(c) ?? c.url;
      // A prefetched file is not unused-everywhere, not a file line and not minified: its prefetch line is the only one (no saving).
      if (isPrefetch(c, pages[i].pageUrl)) {
        perPage[i].push(prefetchFinding(c, key));
        continue;
      }
      const flagged = judged[i] && flaggedKeys.has(keyOf.get(c.url) ?? c.url);
      // The minify line is decided first, because the unused line is sized from what minifying leaves (val5 tldraw 1). No minify
      // line means no minify claim: a dev-server page (its modules are not minified, so no build saving; val6 review 1), a file all
      // unused (claimedShare 1), a flagged file, or a saving too small to report.
      const unusedShare = c.totalBytes > 0 && !flagged ? (c.totalBytes - c.usedBytes) / c.totalBytes : 0;
      const fileLine = c.totalBytes > 0 && !flagged && unusedShare >= FILE_UNUSED_MIN;
      const claimedShare = flagged ? 1 : fileLine ? unusedShare : 0;
      const minifyCandidate = !flagged && pages[i].devServer !== true && c.minify !== undefined && claimedShare < 1 ? minifyFinding(c, c.minify, key) : undefined;
      const minifyLine = minifyCandidate !== undefined && !tinySaving(minifyCandidate.savedBytes, c) ? minifyCandidate : undefined;
      const minifySaved = minifyLine?.savedBytes ?? 0;
      const base = c.transferBytes - minifySaved;
      if (fileLine) {
        const inline = isInlineChunk(c.url, pages[i].pageUrl);
        const file = fileFinding(c, unusedShare, key, inline, pages[i].pageUrl, base, inline ? undefined : mixed.get(c.url));
        // A CSS file's or an inline block's tiny saving is not a finding (see tinySaving); a first-party JS file's line stands as before.
        if (!((c.kind === "css" || inline) && tinySaving(file.savedBytes, c))) perPage[i].push(file);
      }
      if (minifyLine !== undefined) perPage[i].push(minifyLine);
    }
  }

  neverRunFindings(pages, perPage, notes);

  // Site-wide: the vendor table over every page, for the pages count of each vendor.
  // A vendor's bytes are the wire bytes of its script responses, once per URL (see vendorTable). A response with no captured
  // coverage counts as used, so it adds no unused claim.
  const scripts = pages.flatMap((page) => {
    const covered = new Map(page.chunks.filter((c) => c.kind === "js").map((c) => [c.url, c]));
    const responses = page.scripts ?? [...covered.values()].map((c) => ({ url: c.url, transferBytes: c.transferBytes }));
    // Once per URL: a script loaded twice on the page is one response's bytes.
    const once = [...new Map(responses.map((s) => [s.url, s])).values()];
    return once.map((s) => {
      const chunk = covered.get(s.url);
      return { url: s.url, bytes: s.transferBytes, usedBytes: chunk !== undefined ? Math.min(usedOf(chunk), s.transferBytes) : s.transferBytes, pageUrl: page.pageUrl };
    });
  });
  const sitePages = new Set(pages.map((p) => p.pageUrl)).size;
  const vendorPages = new Map(vendorTable(scripts).map((row) => [row.vendor, row.pages]));

  pages.forEach((page, i) => {
    const out = perPage[i];
    const modulesPerChunk = page.chunks.map((c) => ({ chunkUrl: c.url, modules: c.modules.filter((m) => m.module !== c.url) }));
    const ratios = new Map(page.chunks.map((c) => [c.url, ratioOf(c)]));
    for (const d of duplicatePackages(modulesPerChunk)) out.push(duplicateFinding(d, ratios));

    for (const hit of polyfillFindings(modulesPerChunk, page.chunks.map((c) => ({ url: c.url, totalBytes: c.transferBytes })))) {
      const isModule = hit.module !== undefined;
      const bytes = isModule ? hit.bytes * (ratios.get(hit.chunkUrl) ?? 0) : hit.bytes;
      out.push({
        id: `js:polyfill:${hash(`${hit.chunkUrl}|${hit.module ?? ""}|${hit.name}`)}`,
        kind: "js",
        url: hit.chunkUrl,
        bytes,
        savedBytes: bytes,
        estimate: isModule,
        title: `${shown(hit.name, 60)} is loaded on this page`,
        fix: [hit.hint],
        details: { polyfill: hit.name, ...(isModule ? { module: hit.module } : {}) },
      });
    }

    for (const flagged of judged[i] ? everywhere : []) {
      const item = itemsPerPage[i].find((x) => x.key === flagged.key);
      if (item === undefined) continue;
      const chunk = pages[i].chunks.find((c) => c.url === item.url);
      const names = chunk !== undefined ? namesLabel(chunk) : undefined;
      const pair = mixed.get(item.url);
      out.push({
        id: `js:unused:${hash(flagged.key)}`,
        kind: "js",
        url: item.url,
        bytes: item.bytes,
        savedBytes: item.bytes,
        estimate: false,
        title: `${shown(flagged.key, 80)}${names === undefined ? "" : ` (${names})`} is loaded on all ${flagged.pages} pages and ${pct(flagged.usedShare)} used`,
        fix: pair === undefined ? ["remove it, or load it only where it is used"] : [mixedFixOf(pair), "remove it, or load it only where it is used"],
        details: {
          pages: flagged.pages,
          usedShare: flagged.usedShare,
          ...(chunk?.names !== undefined ? { modules: chunk.names.map((m) => shown(m.name, 200)) } : {}),
          ...(pair !== undefined ? { mixed: true } : {}),
        },
      });
    }

    // The vendor line claims the unused bytes of its files that no other line claims (the file, minify, duplicate, polyfill
    // and everywhere lines above), so a vendor's bytes are counted once.
    const urlOf = new Map<string, string>();
    for (const item of itemsPerPage[i]) urlOf.set(item.key, item.url);
    for (const row of vendorTable(scripts.filter((s) => s.pageUrl === page.pageUrl))) {
      const url = urlOf.get(row.vendor);
      if (url === undefined) continue;
      const vendorUrls = new Set(itemsPerPage[i].filter((item) => item.key === row.vendor).map((item) => item.url));
      const claimed = out.reduce((total, f) => (vendorUrls.has(f.url) ? total + claimedBytesOf(f) : total), 0);
      const bytes = row.bytesPerView;
      out.push({
        id: `js:vendor:${hash(row.vendor)}`,
        kind: "js",
        url,
        bytes,
        savedBytes: Math.max(0, bytes * (1 - row.usedShare) - claimed),
        estimate: true,
        title: `${shown(row.vendor, 60)}: ${kib(bytes)} per view of scripts, ${pct(row.usedShare)} used on this page (on ${vendorPages.get(row.vendor) ?? 1} of ${sitePages} pages)`,
        fix: ["load on interaction or only on pages that use it"],
        details: { vendor: row.vendor, domain: row.domain, pages: vendorPages.get(row.vendor) ?? 1, usedShare: row.usedShare },
      });
    }
  });

  // A file line already counts the bytes of its modules: a module's never-runs line claims nothing more.
  return pages.map((page, i) => {
    // A file line (its unused share, or the whole file when unused everywhere) claims the file's bytes, and a module's bytes lie in it.
    const wholeFiles = new Set(perPage[i].filter((f) => f.id.includes(":unused:") || /^(js|css):[^:]+$/.test(f.id)).map((f) => f.url));
    const findings = perPage[i].map((f) =>
      f.id.includes(":never:") && wholeFiles.has(f.url) ? { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "file" } } : f,
    );
    return {
      pageUrl: page.pageUrl,
      findings: findings.map((f) => labelFinding(f, page.pageUrl)).sort((a, b) => b.savedBytes - a.savedBytes || a.id.localeCompare(b.id)),
      notes: notes[i],
    };
  });
}

/** The used share of a file's transfer bytes: its used code units over its size (1 for an empty file). */
function usedOf(c: ChunkInput): number {
  const share = c.totalBytes > 0 ? c.usedBytes / c.totalBytes : 1;
  return c.transferBytes * share;
}

/** The items of a page for the unused-everywhere check: a vendor by its name, a first-party file by its URL. */
function itemsOf(page: PageJsCss): { key: string; url: string; bytes: number; usedBytes: number }[] {
  return page.chunks
    .filter((c) => c.kind === "js")
    .map((c) => {
      const domain = vendorOf(c.url, page.pageUrl);
      const key = domain === undefined ? c.url : (vendorName(c.url) ?? domain);
      return { key, url: c.url, bytes: c.transferBytes, usedBytes: usedOf(c) };
    });
}

/** The findings for the text output: the heaviest JS_TEXT_ROWS of a page. The JSON keeps every finding. */
export function jsCssTextRows(findings: ResourceFinding[]): ResourceFinding[] {
  return findings
    .filter((f) => f.kind === "js" || f.kind === "css")
    .sort((a, b) => b.savedBytes - a.savedBytes)
    .slice(0, JS_TEXT_ROWS);
}

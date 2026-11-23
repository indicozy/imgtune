// The page picker of the diff check: which pages can a change affect, and why. Each changed file is either ignored, site-wide
// (the whole site is sampled instead), mapped to routes, or walked up the import graph to the route files and indexed files
// that reach it. A route file maps to its own URLs; a layout covers every route below its folder; a public/ asset maps through
// the base scan, or else through the route sources that name it. A dynamic route takes its URLs from the URL list, or from its
// seeds. Each changed file that maps to nothing is listed with a reason, so nothing passes silently. The chosen pages are capped
// at maxPages: one per route type first, then the heaviest by the base scan. Pure apart from the optional file reader.
import { posix } from "node:path";
import { matchRoute, learnedValues, seedUrlsOf, type AppRoute } from "../app-routes.js";
import type { ChangedFile } from "./git-diff.js";
import { importersOf, type ReverseGraph } from "./imports.js";
import { appPathOf } from "./paths.js";
import { isIgnored, siteWideReason } from "./site-wide.js";

/** The reason a changed file reached no page. */
export type UnmappedWhy = "no page" | "not a page file" | "dynamic route, no known URL" | "unresolved import" | "outside the app folder";

export interface PickInput {
  /** The changed files, repo-relative (the --diff-ignore globs are matched against this path too). */
  changed: ChangedFile[];
  /**
   * The app folder, repo-relative ("" when the app is the repository). The app's own rules (route files, layouts, public/, the
   * site-wide names) are matched on the path relative to it; every path the pick keeps is repo-relative.
   */
  appDir?: string;
  /** Extra ignore globs (--diff-ignore); the default list always applies. */
  ignore: string[];
  graph: ReverseGraph;
  /** The page routes of the app (routesFromFiles). */
  routes: AppRoute[];
  /** The URL list of the site: the sitemap or the base list. Its first URL gives the origin. */
  urls: string[];
  /** Asset URL path (for example "/hero.jpg") to the page URLs that loaded it, from a base scan. */
  baseAssets?: Map<string, Set<string>>;
  /** Project file to the page URLs that load it, from the dev-server index (6.3). */
  index?: Map<string, Set<string>>;
  /** Reads a repo file. Without it, server-only files are recognised by name only. */
  readFile?: (path: string) => Promise<string>;
  /** The page cap. Default 30. */
  maxPages?: number;
  /** At most this many URLs per dynamic route. */
  samplePerPattern: number;
  /** Page URL to bytes per view in the base scan, for the cap order. */
  baseBytes?: Map<string, number>;
  /** The sample the sampled check scans (per route type). Its pages are diffed when a change is site-wide; absent: no sample. */
  siteSample?: string[];
}

export interface PickResult {
  pages: { url: string; reasons: string[] }[];
  siteWide: { file: string; reason: string }[];
  unmapped: { file: string; why: UnmappedWhy }[];
  capped: { url: string; reasons: string[] }[];
}

const DEFAULT_MAX_PAGES = 30;
/** A file in at least this share of the indexed pages (9 of 10) is site-wide, when the index has at least SITE_WIDE_MIN_PAGES. */
const SITE_WIDE_SHARE_NUMERATOR = 9;
const SITE_WIDE_SHARE_DENOMINATOR = 10;
const SITE_WIDE_MIN_PAGES = 10;
/** Dynamic-route seed values to learn from the URL list. */
const SEED_VALUES = 5;

/** A file that is a segment of the app router (its folder and the routes below it are covered). */
const SEGMENT_FILE = /^(?:src\/)?app\/(?:.*\/)?(?:layout|template|loading|error|not-found)\.(?:[cm]?[jt]sx?|mdx)$/;
/** Files of the front end, by extension: components, styles, images, fonts and media. */
const FRONT_END_FILE = /\.(?:tsx|jsx|vue|svelte|astro|mdx|css|scss|sass|less|avif|bmp|gif|ico|jpe?g|png|svg|webp|mp4|webm|mov|mp3|wav|ogg|woff2?|ttf|otf|eot)$/i;
const STYLE_FILE = /\.(?:css|scss|sass|less)$/i;
const ROUTE_HANDLER = /(?:^|\/)route\.[cm]?[jt]sx?$/;
const API_FILE = /^(?:src\/)?(?:app\/api|pages\/api)\//;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/i;
/** The text files a public/ asset can be referenced from. Binary files (images, fonts, media) are never read for a reference. */
const TEXT_FILE = /\.(?:js|jsx|ts|tsx|mjs|cjs|mdx|md|astro|vue|svelte|css|scss|html|json|yml|yaml)$/i;
const USE_SERVER = /^\s*(['"])use server\1/m;
const JSX_TAG = /<[A-Za-z][\w.:-]*[\s/>]/;

/** A file that is a layout of its folder: a segment file, or a root layout (App Router or Pages Router). */
function isLayoutLike(path: string, appDir: string): boolean {
  const local = appPathOf(path, appDir);
  return local !== undefined && (SEGMENT_FILE.test(local) || siteWideReason(local) === "root layout");
}

/** A route's pattern has a parameter segment (`*`, `**`, `**?`). */
function isDynamic(route: AppRoute): boolean {
  return route.segments.some((s) => s.startsWith("*"));
}

/** The origin of the URL list (its first URL), or undefined when there is none. */
function originOf(urls: string[]): string | undefined {
  if (urls.length === 0) return undefined;
  try {
    return new URL(urls[0]).origin;
  } catch {
    return undefined;
  }
}

/** A file's text, or undefined when it cannot be read (for example a deleted file). */
async function readOrUndefined(readFile: ((path: string) => Promise<string>) | undefined, path: string): Promise<string | undefined> {
  if (!readFile) return undefined;
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}

/** The hits of one changed file: the page URLs it reaches, each with its reason. */
interface Mapped {
  hits: { url: string; reason: string }[];
  /** A dynamic route it reaches has no known URL. */
  dynamic: boolean;
  /** The file is site-wide for this reason (a global stylesheet of a root layout). */
  siteWide?: string;
}

/** The URL-list state the route mapping needs. */
interface Context {
  origin: string | undefined;
  routes: AppRoute[];
  urls: string[];
  /** The URLs of the list that each route file is the best match for. */
  urlsByFile: Map<string, string[]>;
  samplePerPattern: number;
  /** The app folder (repo-relative); the app's own path rules see the path relative to it. */
  appDir: string;
}

/** The URLs of a route: the static URL, or the sampled URLs of a dynamic pattern, else its seeds. */
function urlsOfRoute(route: AppRoute, ctx: Context): { urls: string[]; dynamicNoUrl: boolean } {
  if (ctx.origin === undefined) return { urls: [], dynamicNoUrl: isDynamic(route) };
  if (!isDynamic(route)) return { urls: seedUrlsOf(ctx.origin, [route], []), dynamicNoUrl: false };
  const own = (ctx.urlsByFile.get(route.file) ?? []).slice(0, ctx.samplePerPattern);
  if (own.length > 0) return { urls: own, dynamicNoUrl: false };
  const seeds = seedUrlsOf(ctx.origin, [route], learnedValues(ctx.urls, ctx.routes, SEED_VALUES)).slice(0, ctx.samplePerPattern);
  return { urls: seeds, dynamicNoUrl: seeds.length === 0 };
}

/** Adds a route's URLs to a mapping, each with the reason. */
function hitsOfRoute(route: AppRoute, reason: string, ctx: Context, out: Mapped): void {
  const { urls, dynamicNoUrl } = urlsOfRoute(route, ctx);
  for (const url of urls) out.hits.push({ url, reason });
  if (dynamicNoUrl) out.dynamic = true;
}

/** Whether a changed file is a server-only file: a route handler, an API file, or a "use server" file with no JSX. `local` is its app path. */
function isServerOnly(local: string, text: string | undefined): boolean {
  if (ROUTE_HANDLER.test(local) && /^(?:src\/)?app\//.test(local)) return true;
  if (API_FILE.test(local)) return true;
  return text !== undefined && USE_SERVER.test(text) && !JSX_TAG.test(text);
}

/** Pages covered by a layout: every route whose file is in the layout's folder or below. */
function coveredRoutes(layoutPath: string, routes: AppRoute[]): AppRoute[] {
  const prefix = `${posix.dirname(layoutPath)}/`;
  return routes.filter((r) => r.file.startsWith(prefix));
}

/** The URL path of a public/ file (app-relative): the path after `public/`, with a leading slash. */
function assetUrlPath(path: string): string {
  return `/${path.slice("public/".length)}`;
}

/** What a public/ file's mapping needs: the base scan, the file reader, the file set, the ignore globs, the app folder and the per-file mapping. */
interface AssetSources {
  baseAssets: Map<string, Set<string>> | undefined;
  readFile: ((p: string) => Promise<string>) | undefined;
  files: string[];
  ignore: string[];
  appDir: string;
  mapOne: (file: string) => Mapped;
}

/**
 * The mapping of a changed public/ file. With a base scan, its URL path maps to the pages that loaded it. Without one, every
 * file of the set whose source contains the URL path is a referrer: it is mapped like a changed file, and its pages carry the
 * reason "references <path> in <file>". A site-wide referrer (a global stylesheet) makes the asset site-wide.
 */
async function mapAsset(path: string, src: AssetSources): Promise<Mapped> {
  const out: Mapped = { hits: [], dynamic: false };
  const urlPath = assetUrlPath(appPathOf(path, src.appDir) ?? path);
  if (src.baseAssets) {
    for (const url of src.baseAssets.get(urlPath) ?? []) out.hits.push({ url, reason: `asset ${urlPath} loaded by the base scan` });
    return out;
  }
  for (const file of src.files) {
    if (file === path || !TEXT_FILE.test(file) || isIgnored(file, src.ignore)) continue;
    const text = await readOrUndefined(src.readFile, file);
    if (!text?.includes(urlPath)) continue;
    const reason = `references ${urlPath} in ${file}`;
    const mapped = src.mapOne(file);
    for (const hit of mapped.hits) out.hits.push({ url: hit.url, reason });
    if (mapped.dynamic) out.dynamic = true;
    if (mapped.siteWide !== undefined) out.siteWide = out.siteWide ?? reason;
  }
  return out;
}

/**
 * The mapping of a changed file that is not an asset. A route file maps to its own URLs; a layout covers its folder's routes;
 * an indexed file maps to its index entries. Any other file is walked up the imports to the route files and indexed files
 * that reach it (the walk stops at those). Global stylesheets reached from a root layout are site-wide.
 */
function mapFile(path: string, ctx: Context, graph: ReverseGraph, index: Map<string, Set<string>> | undefined, routeFiles: Map<string, AppRoute>): Mapped {
  const out: Mapped = { hits: [], dynamic: false };
  const route = routeFiles.get(path);
  if (route) {
    hitsOfRoute(route, `route file ${path}`, ctx, out);
    return out;
  }
  if (isLayoutLike(path, ctx.appDir)) {
    for (const covered of coveredRoutes(path, ctx.routes)) hitsOfRoute(covered, `${path} covers route file ${covered.file}`, ctx, out);
    return out;
  }
  const indexed = index?.get(path);
  if (indexed) {
    for (const url of indexed) out.hits.push({ url, reason: `indexed file ${path}` });
    return out;
  }
  const stop = (f: string) => routeFiles.has(f) || isLayoutLike(f, ctx.appDir) || (index?.has(f) ?? false);
  const reached = importersOf(path, graph, stop);
  if (STYLE_FILE.test(path)) {
    for (const f of reached) {
      const local = appPathOf(f, ctx.appDir);
      if (local !== undefined && siteWideReason(local) === "root layout") return { hits: [], dynamic: false, siteWide: `global CSS imported by root layout ${f}` };
    }
  }
  for (const f of reached) {
    const reason = `imports ${path} via ${f}`;
    const r = routeFiles.get(f);
    if (r) hitsOfRoute(r, reason, ctx, out);
    else if (isLayoutLike(f, ctx.appDir)) for (const covered of coveredRoutes(f, ctx.routes)) hitsOfRoute(covered, reason, ctx, out);
    else for (const url of index?.get(f) ?? []) out.hits.push({ url, reason });
  }
  return out;
}

/** The compare order of two URLs: the URL list's order, then the URL text for URLs not in the list. */
function compareUrls(order: Map<string, number>, a: string, b: string): number {
  const oa = order.get(a) ?? Infinity;
  const ob = order.get(b) ?? Infinity;
  if (oa !== ob) return oa < ob ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The cap: when there are more candidate pages than maxPages, one URL per route type first (the heaviest of each type, the
 * types in order of their heaviest), then the heaviest of the rest. Returns the selected URLs.
 */
function selectWithinCap(candidates: { url: string; type: string; bytes: number }[], maxPages: number, order: Map<string, number>): Set<string> {
  const byWeight = [...candidates].sort((a, b) => b.bytes - a.bytes || compareUrls(order, a.url, b.url));
  const bestOfType = new Map<string, { url: string; type: string; bytes: number }>();
  for (const c of byWeight) if (!bestOfType.has(c.type)) bestOfType.set(c.type, c);
  const selected = new Set<string>();
  for (const c of bestOfType.values()) {
    if (selected.size >= maxPages) break;
    selected.add(c.url);
  }
  for (const c of byWeight) {
    if (selected.size >= maxPages) break;
    selected.add(c.url);
  }
  return selected;
}

/**
 * The pages a change can affect, the site-wide changes, and the changed files that reach nothing. Changed files are read in
 * their input order; the pages are listed in URL order (the order of `urls`). Ignored files are dropped without a mention.
 */
export async function pickPages(input: PickInput): Promise<PickResult> {
  const { changed, ignore, graph, routes, urls, index, readFile, baseAssets, baseBytes } = input;
  const appDir = input.appDir ?? "";
  const maxPages = input.maxPages ?? DEFAULT_MAX_PAGES;
  const origin = originOf(urls);
  const order = new Map(urls.map((u, i) => [u, i] as const));
  const routeFiles = new Map(routes.map((r) => [r.file, r] as const));

  const urlsByFile = new Map<string, string[]>();
  for (const url of urls) {
    const hit = matchRoute(url, routes);
    if (hit) urlsByFile.set(hit.file, [...(urlsByFile.get(hit.file) ?? []), url]);
  }
  const ctx: Context = { origin, routes, urls, urlsByFile, samplePerPattern: input.samplePerPattern, appDir };

  let indexTotal = 0;
  if (index) {
    const all = new Set<string>();
    for (const set of index.values()) for (const url of set) all.add(url);
    indexTotal = all.size;
  }
  const unresolvedFiles = new Set(graph.unresolved.map((u) => u.file));

  const pages = new Map<string, string[]>();
  const addPage = (url: string, reason: string) => {
    const list = pages.get(url) ?? [];
    if (!list.includes(reason)) list.push(reason);
    pages.set(url, list);
  };
  const siteWide: PickResult["siteWide"] = [];
  const unmapped: PickResult["unmapped"] = [];

  for (const file of changed) {
    const path = file.path;
    if (isIgnored(path, ignore)) continue;
    // The app's path of the file (undefined outside the app folder: the app's own rules do not apply to it).
    const local = appPathOf(path, appDir);

    const reason = local === undefined ? undefined : siteWideReason(local);
    if (reason !== undefined) {
      siteWide.push({ file: path, reason });
      continue;
    }
    const indexed = index?.get(path);
    if (index && indexed && indexTotal >= SITE_WIDE_MIN_PAGES && indexed.size * SITE_WIDE_SHARE_DENOMINATOR >= indexTotal * SITE_WIDE_SHARE_NUMERATOR) {
      siteWide.push({ file: path, reason: `in ${Math.round((100 * indexed.size) / indexTotal)}% of indexed pages` });
      continue;
    }

    const mapped = local?.startsWith("public/")
      ? await mapAsset(path, {
          baseAssets,
          readFile,
          files: graph.files,
          ignore,
          appDir,
          mapOne: (file) => mapFile(file, ctx, graph, index, routeFiles),
        })
      : mapFile(path, ctx, graph, index, routeFiles);
    if (mapped.siteWide !== undefined) {
      siteWide.push({ file: path, reason: mapped.siteWide });
      continue;
    }
    // The fan-out rule: a file that reaches 9 of 10 indexed pages through its importers (a data module in a layout, a shared
    // stylesheet, an asset in every layout) is site-wide, whatever its kind. It is labelled as the component rule is, so the
    // sampled check runs instead of a scan of every page as "imports ... via" hits.
    const reached = new Set(mapped.hits.map((hit) => hit.url)).size;
    if (index && indexTotal >= SITE_WIDE_MIN_PAGES && reached * SITE_WIDE_SHARE_DENOMINATOR >= indexTotal * SITE_WIDE_SHARE_NUMERATOR) {
      siteWide.push({ file: path, reason: `in ${Math.round((100 * reached) / indexTotal)}% of indexed pages through its importers` });
      continue;
    }
    for (const hit of mapped.hits) addPage(hit.url, hit.reason);

    // Listed only when no picker mapped the file, once: an unresolved (alias) import is then its reason.
    if (mapped.hits.length === 0) {
      let why: UnmappedWhy;
      if (unresolvedFiles.has(path)) why = "unresolved import";
      else if (mapped.dynamic) why = "dynamic route, no known URL";
      else if (local === undefined) why = "outside the app folder";
      else if (SCRIPT_FILE.test(path) && isServerOnly(local, await readOrUndefined(readFile, path))) why = "not a page file";
      else if (API_FILE.test(local) || ROUTE_HANDLER.test(local) || !FRONT_END_FILE.test(local)) why = "not a page file";
      else why = "no page";
      unmapped.push({ file: path, why });
    }
  }

  // A site-wide change diffs the sample the sampled check scans, each sampled page with a reason per site-wide file.
  if (input.siteSample !== undefined) {
    for (const url of input.siteSample) for (const s of siteWide) addPage(url, `site-wide sample (${s.file})`);
  }

  const candidates = [...pages.entries()].map(([url, reasons]) => ({
    url,
    reasons,
    type: matchRoute(url, routes)?.pattern ?? url,
    bytes: baseBytes?.get(url) ?? 0,
  }));
  const selected = candidates.length <= maxPages ? new Set(candidates.map((c) => c.url)) : selectWithinCap(candidates, maxPages, order);
  const byUrl = (a: { url: string }, b: { url: string }) => compareUrls(order, a.url, b.url);
  const chosen = candidates.filter((c) => selected.has(c.url)).sort(byUrl).map((c) => ({ url: c.url, reasons: c.reasons }));
  const capped = candidates.filter((c) => !selected.has(c.url)).sort(byUrl).map((c) => ({ url: c.url, reasons: c.reasons }));

  return { pages: chosen, siteWide, unmapped, capped };
}

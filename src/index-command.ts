// `imgtune index`: the dev-server index of a site (6.3). It scans the pages with the cheap path only (all six viewports, no quality
// search, no encodes: `--no-quality`, since `--survey` drops viewports), records each page's owner files, chunk files and asset
// digests, and writes `.imgtune/index/<commit>.json` (or --out-index). The URLs are the target's list, spread over the route types
// up to --max-pages. Run it against a dev server (next dev, astro dev, vite): production builds have no owner source.
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseCheckFlags, resolveCheckUrls, routeMapOf, type CheckArgs } from "./check.js";
import { DEFAULT_VIEWPORTS } from "./config.js";
import { headCommitOf, type PageReads } from "./diff/index-file.js";
import { repoRootOf } from "./diff/run.js";
import { writeIndexOfPages } from "./diff/index-write.js";
import { groupRoutes, type RouteMapRule } from "./routes.js";
import { readStorageState, runScan, type PageResult } from "./remote.js";
import { safeText } from "./text.js";
import { DEFAULT_THIRD_PARTY } from "./third-party.js";

/**
 * The index folder: the folder of --out-index, else `<cwd>/.imgtune/index` (the same place as the index file by default). The
 * index's own files go under it, so an index run writes nothing into the scanned app's .imgtune/cache.
 */
export function indexFolderOf(cwd: string, outIndex: string | undefined): string {
  return outIndex !== undefined ? dirname(resolve(cwd, outIndex)) : join(cwd, ".imgtune", "index");
}

/** The index's files under its folder: the result cache, the asset digests (see asset-join.ts) and the per-page scan output. */
export function indexPathsOf(cwd: string, outIndex: string | undefined): { folder: string; cacheDir: string; assetDigestsFile: string; scanDir: string } {
  const folder = indexFolderOf(cwd, outIndex);
  const cacheDir = join(folder, "cache");
  return { folder, cacheDir, assetDigestsFile: join(cacheDir, "asset-digests.json"), scanDir: join(folder, "scan", new Date().toISOString().replace(/[:.]/g, "-")) };
}

/** The pages an index run scans when --max-pages is not given. */
export const DEFAULT_INDEX_MAX_PAGES = 50;

export const INDEX_USAGE =
  "usage: imgtune index <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> [--out-index <file>] [--max-pages N] [--out dir] [--route-map file] [--storage-state file] [--ignore-robots] [--no-cache]";

/** The index's own flags, and the check's flags for the URL source. */
export interface IndexArgs {
  check: CheckArgs;
  outIndex?: string;
  maxPages: number;
}

/** The arguments after `index`. Throws with the usage line the CLI prints. */
export function parseIndexArgs(argv: string[]): IndexArgs {
  let outIndex: string | undefined;
  let maxPages = DEFAULT_INDEX_MAX_PAGES;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out-index" || arg === "--max-pages") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value (${INDEX_USAGE})`);
      if (arg === "--out-index") outIndex = value;
      else {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new Error(`--max-pages needs a whole number of 1 or more (${INDEX_USAGE})`);
        maxPages = n;
      }
      i++;
      continue;
    }
    rest.push(arg);
  }
  const check = parseCheckFlags(rest);
  if (check.target === undefined && check.urlsFrom === undefined) throw new Error(INDEX_USAGE);
  if (check.target !== undefined && check.urlsFrom !== undefined) throw new Error("index takes a URL or --urls-from, not both");
  if (check.diff !== undefined) throw new Error("index does not take the diff flags (--since, --changed-files, ...)");
  return { check, outIndex, maxPages };
}

/**
 * The URLs to scan: the list (deduplicated), at most `max` of them, one URL per route type first and then the rest in order, so
 * every route type is seen before any is repeated. Returned in list order.
 */
export function spreadUrls(urls: string[], max: number, routeMap?: RouteMapRule[]): string[] {
  if (urls.length <= max) return urls;
  const grouping = groupRoutes(urls, { routeMap });
  const picked = new Set<string>();
  for (let i = 0; picked.size < max; i++) {
    let took = false;
    for (const type of grouping.types) {
      if (picked.size >= max) break;
      if (i < type.urls.length) {
        picked.add(type.urls[i]);
        took = true;
      }
    }
    if (!took) break;
  }
  return urls.filter((url) => picked.has(url));
}

/**
 * `imgtune index`: scans the pages, writes the index file, and returns the one-screen summary and the exit code (1 when no page
 * could be read). Needs a git repository: the index is keyed by HEAD.
 */
export async function indexCommand(argv: string[], cwd: string, log: (message: string) => void): Promise<{ output: string; exitCode: number }> {
  const args = parseIndexArgs(argv);
  const { root, git } = await repoRootOf(cwd);
  if (!git) throw new Error("imgtune index needs a git repository: the index is keyed by the commit (HEAD)");
  const commit = await headCommitOf(root);
  const listed = await resolveCheckUrls(args.check, cwd, log);
  const routeMap = await routeMapOf(args.check.routeMap, cwd);
  const urls = spreadUrls([...new Set(listed.urls)], args.maxPages, routeMap);
  log(`index: ${urls.length} of ${listed.urls.length} URL(s) scanned (all viewports, no quality search, no encodes)`);
  const storageState = args.check.storageState !== undefined ? await readStorageState(resolve(cwd, args.check.storageState)) : undefined;
  const paths = indexPathsOf(cwd, args.outIndex);
  const outDir = resolve(cwd, args.check.out ?? paths.scanDir);
  await mkdir(outDir, { recursive: true });
  const results: PageResult[] = await runScan(urls, {
    outDir,
    cwd,
    log,
    aggressive: false,
    quality: false,
    viewports: [...DEFAULT_VIEWPORTS],
    cache: !args.check.noCache,
    cacheDir: paths.cacheDir,
    index: true,
    thirdParty: args.check.thirdParty ?? DEFAULT_THIRD_PARTY,
    ignoreRobots: args.check.ignoreRobots,
    storageState,
  });
  const written = await writeIndexOfPages({ cwd, root, commit, pages: results, outIndex: args.outIndex, assetDigestsFile: paths.assetDigestsFile, log });
  if (written === undefined) return { output: `imgtune index: no page was read (${urls.length} scanned)\n`, exitCode: 1 };
  return { output: written.summary, exitCode: 0 };
}

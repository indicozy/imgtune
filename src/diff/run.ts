// The diff check's run (run.ts): finds the repo root and its tracked files, reads the change (git or a diff or path list from
// a file or standard input), builds the import graph and the routes, reads the base side (a base scan or the base origin), picks
// the pages (pick.ts), maps each scanned page to diff items (items.ts), classifies them (classify.ts) and returns the DiffRun
// (result.ts). The scans themselves run in check.ts (scanCheckPages); this file only plans and reads. Pages that cannot be
// measured are not classed: a failed head page goes in failedPages. Ignored, site-wide and unmapped files are listed, not silent.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { routesFromFiles, type AppRoute } from "../app-routes.js";
import { changedFromGit, parseChangedInput, type ChangedFile } from "./git-diff.js";
import { appPathOf, indexInRepoBase, repoPathOf, resolveAppDir } from "./paths.js";
import { buildReverseGraph, isScannable, type ReverseGraph } from "./imports.js";
import { pickPages, type PickResult } from "./pick.js";
import { groupRoutes, type RouteMapRule } from "../routes.js";
import { sampleByPattern } from "../urls.js";
import { AUTO_MAX_COMMITS, filesChangedBetween, filesMapOf, findAutoIndex, mergeBaseOf, readIndex, type ProjectIndex } from "./index-file.js";
import { classifyFindings, type DiffItem } from "./classify.js";
import { diffItemsOf } from "./items.js";
import { readBaseScan, refuseMismatchedOptions, withOrigin, type BaseScan } from "./base.js";
import { agentReason, parseAgentUrlList, type AgentUrl, type DiffOptions } from "./flags.js";
import { isSitemapText } from "../urls.js";
import type { DiffRun } from "./result.js";
import type { PageResult } from "../remote.js";
import { safeText } from "../text.js";

const execFileAsync = promisify(execFile);

/** The default page cap of the pick (--max-pages), and the samples per dynamic route when --sample-per-pattern is not given. */
export const DEFAULT_MAX_PAGES = 30;

/** The repo root: the git top level of cwd. Without git, cwd itself. */
export async function repoRootOf(cwd: string): Promise<{ root: string; git: boolean }> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], { cwd, env: { ...process.env, LC_ALL: "C" } });
    return { root: stdout.trim(), git: true };
  } catch {
    return { root: cwd, git: false };
  }
}

/**
 * The files of the repo, repo-relative: the tracked ones, and with includeUntracked the untracked ones that git does not ignore
 * (a local run's new files, before they are committed). The import graph is built from them.
 */
export async function trackedFiles(root: string, includeUntracked = false): Promise<string[]> {
  const env = { ...process.env, LC_ALL: "C" };
  const list = async (args: string[]) => {
    const { stdout } = await execFileAsync("git", ["ls-files", "-z", ...args], { cwd: root, env, maxBuffer: 256 * 1024 * 1024 });
    return stdout.split("\0").filter((f) => f !== "");
  };
  try {
    const tracked = await list([]);
    if (!includeUntracked) return tracked;
    const untracked = await list(["--others", "--exclude-standard"]);
    return [...new Set([...tracked, ...untracked])];
  } catch {
    throw new Error("the diff check needs a git repository (its file list is git ls-files)");
  }
}

/** Standard input, read to its end. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * The change of the run: --since (git, with the working tree's edits unless CI is set), or --changed-files (a file, or "-" for
 * standard input, read as a unified diff or a path list). Paths are as the file gives them: repo-relative from git, and a list may
 * name the app's own files relative to its folder (planDiff maps them).
 */
export async function readChange(options: DiffOptions, root: string, cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<{ changed: ChangedFile[]; since: string | null }> {
  if (options.since !== undefined) {
    const changed = await changedFromGit(root, options.since, { includeUncommitted: env.CI !== "true" });
    return { changed, since: options.since };
  }
  const source = options.changedFiles ?? "";
  const text = source === "-" ? await readStdin() : await readFile(resolve(cwd, source), "utf8");
  return { changed: parseChangedInput(text), since: null };
}

/** The URL-path keys of a base scan's assets (images, videos, resources), each with the base pages that loaded it. */
export function baseAssetsOf(pages: PageResult[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (url: string | undefined, page: string) => {
    if (url === undefined || url === "") return;
    let path: string;
    try {
      path = new URL(url, page).pathname;
    } catch {
      return;
    }
    const set = out.get(path) ?? new Set<string>();
    set.add(page);
    out.set(path, set);
  };
  for (const result of pages) {
    for (const image of result.images ?? []) add(image.current.src, result.url);
    for (const video of result.videos ?? []) add(video.src, result.url);
    for (const finding of result.resources ?? []) add(finding.url, result.url);
  }
  return out;
}

/** The bytes per view of each base page: the sum of its diff items' bytes per view (images, videos and resources). */
export function baseBytesOf(pages: PageResult[], repoFiles: ReadonlySet<string>, appDir = ""): Map<string, number> {
  return new Map(pages.map((p) => [p.url, diffItemsOf(p, { page: p.url, repoFiles, appDir }).reduce((sum, i) => sum + i.bytesPerView, 0)] as const));
}

/** What the run planned before any page is scanned. */
export interface DiffPlan {
  root: string;
  git: boolean;
  since: string | null;
  changed: ChangedFile[];
  files: string[];
  graph: ReverseGraph;
  routes: AppRoute[];
  pick: PickResult;
  /** The pages a head scan measures: the picked pages and the agent's URLs, in pick order. */
  scanUrls: string[];
  /** The site-wide changes: when there are any, the pages are the sample (with a base) or the run falls back to the sampled check. */
  siteWide: boolean;
  /** True when the run diffs pages: always, except a site-wide change with no base (the sampled check, no per-page diff). */
  diffed: boolean;
  /** The site-wide sample: how many URLs the sample holds, of how many listed. Set when the sample's pages are diffed. */
  sample?: { sampled: number; listed: number };
  /** The base scan, when --base-scan was given (read and version-checked). */
  baseScan?: BaseScan;
  /** The agent URLs (--urls-from with reasons), with their reasons. */
  agent: AgentUrl[];
  /** The repo's files as a set (for the public/ asset check). */
  repoFiles: Set<string>;
  /** The app folder the diff maps names through, repo-relative ("" when the app is the repository). See paths.ts. */
  appDir: string;
  /** The dev-server index the pick read (6.3), when one was found: its file and commit, and how many commits before the base. */
  index?: { file: string; commit: string; distance: number };
}

/**
 * Plans the diff: the change, the graph, the routes, the base scan and the pick. `urls` is the list the target gave (the full
 * list), and `agent` the URLs an agent listed with reasons. Logs one line per page, unmapped file, capped page and site-wide file.
 */
export async function planDiff(input: {
  cwd: string;
  options: DiffOptions;
  urls: string[];
  agent: AgentUrl[];
  samplePerPattern: number;
  /** The route map of the check (--route-map): the sample groups the URLs the way the sampled check does. */
  routeMap?: RouteMapRule[];
  log: (message: string) => void;
  env?: NodeJS.ProcessEnv;
}): Promise<DiffPlan> {
  const { cwd, options, urls, agent, log } = input;
  const { root, git } = await repoRootOf(cwd);
  // A local run includes the untracked files (new, not ignored); a CI checkout has none to add.
  const includeUntracked = (input.env ?? process.env).CI !== "true";
  const files = git ? await trackedFiles(root, includeUntracked) : [];
  const tracked = new Set(files);
  const { changed: changedInput, since } = await readChange(options, root, cwd, input.env);
  const read = (path: string) => readFile(join(root, path), "utf8");
  const graph = await buildReverseGraph(root, files, read);
  const baseScan = options.baseScan !== undefined ? await readBaseScan(options.baseScan, cwd) : undefined;
  const baseList = baseScan !== undefined ? [...baseScan.pages.values()].filter((p) => p.status === "ok") : [];
  const dev = await diffIndexOf({ root, cwd, option: options.index, since, log });
  // The app folder: every name of the change, the index and the routes is mapped from the app's own names to the repo base here.
  const appDir = resolveAppDir({ root, cwd, index: dev.index, tracked });
  const index = dev.index !== undefined ? indexInRepoBase(dev.index, appDir, tracked) : undefined;
  // The files changed between the index's commit and the base are part of the change (their lines count as all changed).
  const extra = dev.extra.filter((e) => !changedInput.some((c) => c.path === e.path));
  const changed = [...changedInput, ...extra].map((c) => toRepoChange(c, appDir, tracked));
  const routes = routesOfApp(files, appDir);
  // With a base, a site-wide change diffs the sample the sampled check would scan (the same URLs, per route type).
  const hasBase = baseScan !== undefined || options.baseUrl !== undefined;
  const siteSample = hasBase ? sampleByPattern(urls, input.samplePerPattern, groupRoutes(urls, { routeMap: input.routeMap })).urls : undefined;
  const pick = await pickPages({
    changed,
    ignore: options.diffIgnore,
    graph,
    routes,
    urls,
    appDir,
    baseAssets: baseScan !== undefined ? baseAssetsOf(baseList) : undefined,
    baseBytes: baseScan !== undefined ? baseBytesOf(baseList, tracked, appDir) : undefined,
    index: index !== undefined ? filesMapOf(index) : undefined,
    readFile: read,
    maxPages: options.maxPages ?? DEFAULT_MAX_PAGES,
    samplePerPattern: input.samplePerPattern,
    siteSample,
  });
  const siteWide = pick.siteWide.length > 0;
  const sampled = siteWide && siteSample !== undefined;
  log(`diff: ${changed.length} changed file(s)${since !== null ? ` since ${safeText(since, 100)}` : ""}, ${pick.pages.length} page(s) picked`);
  if (appDir !== "") log(`app folder: ${safeText(appDir, 200)}`);
  for (const s of pick.siteWide) log(`site-wide: ${safeText(s.file, 200)} (${safeText(s.reason, 200)})`);
  if (siteWide && siteSample !== undefined) log(`site-wide change: diffing a sample of ${siteSample.length} of ${urls.length} URL(s) on head and base`);
  if (siteWide && siteSample === undefined) log("site-wide change: the sampled check runs over the whole list; no per-page diff");
  const pages = siteWide && !sampled ? [] : mergePages(pick.pages, agent);
  for (const page of pages) log(`page ${safeText(page.url, 200)}: ${page.reasons.map((r) => safeText(r, 200)).join("; ")}`);
  for (const u of pick.unmapped) log(`unmapped: ${safeText(u.file, 200)} (${u.why})`);
  for (const c of pick.capped) log(`capped (over --max-pages): ${safeText(c.url, 200)}`);
  return {
    root,
    git,
    since,
    changed,
    files,
    graph,
    routes,
    pick: { ...pick, pages },
    scanUrls: pages.map((p) => p.url),
    siteWide,
    diffed: !siteWide || sampled,
    sample: sampled ? { sampled: siteSample.length, listed: urls.length } : undefined,
    baseScan,
    agent,
    repoFiles: tracked,
    appDir,
    index: dev.found,
  };
}

/** A changed file with its path (and an old path) in the repo base (paths.ts repoPathOf: a list may name the app's own files). */
function toRepoChange(change: ChangedFile, appDir: string, tracked: ReadonlySet<string>): ChangedFile {
  const path = repoPathOf(change.path, appDir, tracked, "keep") ?? change.path;
  if (change.oldPath === undefined) return { ...change, path };
  return { ...change, path, oldPath: repoPathOf(change.oldPath, appDir, tracked, "keep") ?? change.oldPath };
}

/**
 * The app's routes, read from its own files (routesFromFiles takes paths relative to the app folder), with each route file named in
 * the repo base.
 */
function routesOfApp(files: string[], appDir: string): AppRoute[] {
  const appFiles = files.flatMap((f) => {
    const app = appPathOf(f, appDir);
    return app === undefined ? [] : [app];
  });
  return routesFromFiles(appFiles).map((route) => ({ ...route, file: appDir === "" ? route.file : `${appDir}/${route.file}` }));
}

/**
 * The dev-server index the diff reads (6.3): `--index <file>` as given, else `auto` (the default of a --since run): the index of the
 * base commit (the merge-base of the ref and HEAD) or of its nearest ancestor that has one, at most AUTO_MAX_COMMITS back. With
 * `auto` the files changed between that ancestor and the base are added to the change. Logs the index used, or "no index".
 * `extra` are those added files, with every line changed.
 */
export async function diffIndexOf(input: {
  root: string;
  cwd: string;
  option?: string;
  since: string | null;
  log: (message: string) => void;
}): Promise<{ index?: ProjectIndex; found?: { file: string; commit: string; distance: number }; extra: ChangedFile[] }> {
  const { root, cwd, option, since, log } = input;
  if (option !== undefined && option !== "auto") {
    const file = resolve(cwd, option);
    const index = await readIndex(file);
    log(`index: ${safeText(file, 200)} (commit ${safeText(index.commit.slice(0, 12))}, ${Object.keys(index.pages).length} page(s))`);
    return { index, extra: [] };
  }
  if (since === null) {
    log("no index: --changed-files names no base commit (use --since, or --index <file>)");
    return { extra: [] };
  }
  let base: string;
  try {
    base = await mergeBaseOf(root, since);
  } catch (err) {
    log(`no index: ${safeText((err as Error).message, 200)}`);
    return { extra: [] };
  }
  const found = await findAutoIndex(root, cwd, base);
  if (found === undefined) {
    log(`no index: none at the base ${base.slice(0, 12)} or its ${AUTO_MAX_COMMITS} ancestors (build one with imgtune index)`);
    return { extra: [] };
  }
  const index = await readIndex(found.file);
  const between = found.commit === base ? [] : await filesChangedBetween(root, found.commit, base);
  const before = found.distance > 0 ? `, ${found.distance} commit(s) before the base` : "";
  log(`index: ${safeText(found.file, 200)} (commit ${found.commit.slice(0, 12)}${before}, ${Object.keys(index.pages).length} page(s))`);
  if (between.length > 0) log(`index: ${between.length} file(s) changed between the index and the base are added to the diff`);
  for (const [url, page] of Object.entries(index.pages)) {
    if (page.owners.length === 0 && !page.sources.chunkMaps) log(`index: ${safeText(url, 200)} has no owners and no chunk maps`);
  }
  const extra = between.map((path) => ({ path, status: "modified" as const, binary: false, ranges: [{ start: 1, end: Number.POSITIVE_INFINITY }] }));
  return { index, found, extra };
}

/** The picked pages with the agent's URLs added (each agent URL once; its reasons are its own). */
export function mergePages(picked: { url: string; reasons: string[] }[], agent: AgentUrl[]): { url: string; reasons: string[] }[] {
  const out = new Map<string, { url: string; reasons: string[] }>(picked.map((p) => [p.url, { url: p.url, reasons: [...p.reasons] }]));
  for (const entry of agent) {
    const reason = agentReason(entry);
    const hit = out.get(entry.url);
    if (hit) {
      if (!hit.reasons.includes(reason)) hit.reasons.push(reason);
    } else {
      out.set(entry.url, { url: entry.url, reasons: [reason] });
    }
  }
  return [...out.values()];
}

/** The agent's URLs with their reasons, from a --urls-from list file (a sitemap or a remote list has none). */
export async function agentUrlsOf(urlsFrom: string, cwd: string): Promise<AgentUrl[]> {
  if (/^https?:\/\//i.test(urlsFrom)) return [];
  const text = await readFile(resolve(cwd, urlsFrom), "utf8");
  return isSitemapText(text) ? [] : parseAgentUrlList(text);
}

/** The base URL of each head URL, when the base is an origin (--base-url). */
export function baseUrlsOf(headUrls: string[], baseOrigin: string): string[] {
  return headUrls.map((url) => withOrigin(url, baseOrigin));
}

/**
 * The DiffRun, from the planned pick and the scanned pages. `head` are the head's deep pages (one per scanned URL); `base` the
 * base's pages by head URL (from --base-scan or --base-url), each checked against its settings first (refuseMismatchedOptions).
 * A head page that did not measure is failed; a base page that did not measure is no base for its page.
 */
export function diffRunOf(input: {
  plan: DiffPlan;
  head: PageResult[];
  base?: Map<string, PageResult>;
  baseLabel: string;
  headLabel: string;
  /** --keep-drift: drift-prone changes are classed as usual (see drift.ts). */
  keepDrift?: boolean;
}): DiffRun {
  const { plan } = input;
  const failedPages = new Set(input.head.filter((p) => p.status !== "ok").map((p) => p.url));
  if (!plan.diffed) {
    return {
      base: input.baseLabel,
      head: input.headLabel,
      since: plan.since,
      pages: [],
      findings: [],
      unmapped: plan.pick.unmapped,
      capped: [],
      siteWide: plan.pick.siteWide,
      noBase: input.base === undefined,
    };
  }
  const headByUrl = new Map(input.head.map((p) => [p.url, p] as const));
  const withBase: DiffItem[] = [];
  const headWithBase: DiffItem[] = [];
  const withoutBase: DiffItem[] = [];
  for (const url of plan.scanUrls) {
    const headPage = headByUrl.get(url);
    if (headPage === undefined) continue;
    const headItems = diffItemsOf(headPage, { page: url, repoFiles: plan.repoFiles, appDir: plan.appDir });
    const basePage = input.base?.get(url);
    if (basePage !== undefined && basePage.status === "ok") {
      withBase.push(...diffItemsOf(basePage, { page: url, repoFiles: plan.repoFiles, appDir: plan.appDir }));
      headWithBase.push(...headItems);
    } else {
      withoutBase.push(...headItems);
    }
  }
  const keepDrift = input.keepDrift === true;
  const classified = [
    ...classifyFindings(withBase, headWithBase, plan.changed, { failedPages, keepDrift }),
    ...classifyFindings(undefined, withoutBase, plan.changed, { failedPages, keepDrift }),
  ];
  return {
    base: input.baseLabel,
    head: input.headLabel,
    since: plan.since,
    pages: plan.pick.pages,
    findings: classified,
    unmapped: plan.pick.unmapped,
    capped: plan.pick.capped,
    siteWide: plan.pick.siteWide,
    noBase: input.base === undefined,
    sample: plan.sample,
  };
}

/** Checks each head page against its base page's settings, and throws with the reason on a mismatch (--base-scan). */
export function checkBaseSettings(baseScan: BaseScan, head: PageResult[]): void {
  for (const page of head) if (page.status === "ok") refuseMismatchedOptions(baseScan, page);
}

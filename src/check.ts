// `imgtune check`: the production check. Browser only, no source, no dev server. The URLs (a site's sitemap, an origin's
// sitemap, one page, or a list) are surveyed on two viewports with exact savings only, then the heaviest page of each route
// type is full-scanned (six viewports, the quality estimate). It writes the run directory: the survey and deep JSON, the
// urls.txt, run.json (the manifest: `imgtune summary` reads it) and report.md (the report, built by check-report.ts).
// The phases are shared with `imgtune audit` (audit.ts): scanCheckPages and finishCheck.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_VIEWPORTS } from "./config.js";
import { writeFileAtomic } from "./atomic.js";
import { GpuSetting, gpuSettingOf, gpuSettingOne } from "./gpu.js";
import { parseQualities } from "./hints.js";
import { BROKEN_EXIT, surveyStop, type SurveyStop } from "./broken.js";
import { DEFAULT_THIRD_PARTY, parseAllowHosts, thirdPartyFromFlags, type ThirdPartyPolicy } from "./third-party.js";
import { checksValueAt, parseChecks, type OptInCheck } from "./checks.js";
import { checkDiffOptions, DIFF_FLAGS, DIFF_USAGE, newDiffOptions, setDiffFlag, type DiffOptions } from "./diff/flags.js";
import { commentText, diffHintLines, diffJson, diffLines, overAddedLimit, summaryOf, type DiffRun } from "./diff/result.js";
import { agentUrlsOf, baseUrlsOf, checkBaseSettings, diffRunOf, planDiff, repoRootOf, type DiffPlan } from "./diff/run.js";
import { writeIndexOfPages } from "./diff/index-write.js";
import { headCommitOf } from "./diff/index-file.js";
import {
  MAX_IDLE_TIMEOUT_MS,
  MAX_PAGE_CONCURRENCY,
  MAX_RESOURCE_TIME,
  MAX_SVG_BUDGET,
  FAIL_OVER_EXIT,
  pagesOverBudget,
  parseFailOver,
  parseLimit,
  parseRange,
  readStorageState,
  runScan,
  scanPlan,
  type PageResult,
  type StorageState,
} from "./remote.js";
import type { Viewport } from "./types.js";
import { restrictRoutes, groupRoutes, parseRouteMap, type RouteGrouping, type RouteMapRule } from "./routes.js";
import { sampleByPattern, urlsFromSource } from "./urls.js";
import { deepRetries, selectDeepPages, type DeepRetry, type DeepSelection } from "./deep.js";
import { buildCheckReport } from "./check-report.js";
import { DEFAULT_DEEP, deepSelectionNote, filesOf, type RunManifest } from "./run.js";
import { safeText, shellWord } from "./text.js";
import { IMGTUNE_VERSION } from "./version.js";

/** Where a check's directory goes when --out is not given: a timestamped folder under this. */
export const DEFAULT_CHECK_DIR = ".imgtune/check";
/** The URLs per route type the survey measures when --sample-per-pattern is not given. */
export const DEFAULT_CHECK_SAMPLE = 3;

/** The options a check and an audit share: the scan, the deep selection and the report. */
export interface CheckSettings {
  deep: number;
  /** --route-map: the file of route rules, relative to the cwd. */
  routeMap?: string;
  /** At most this many URLs per route type in the survey. Undefined: DEFAULT_CHECK_SAMPLE. */
  samplePerPattern?: number;
  gpu?: GpuSetting;
  pageConcurrency?: number;
  /** The framework's allowed qualities (--qualities): targets are snapped up to them. */
  qualities?: number[];
  idleTimeoutMs?: number;
  /** --svg-budget: the flat images of the deep pages traced to SVG (see vector-phase.ts). Undefined: the default. */
  svgBudget?: number;
  noCache: boolean;
  /** --gpu-encode (experimental): the media is encoded on the GPUs. Off by default: CPU encodes. */
  gpuEncode?: boolean;
  /** --no-resources: no resource capture and no resource analysis (see resources/). */
  noResources?: boolean;
  /** --resource-time: the heavy resource work per run, in seconds. */
  resourceTime?: number;
  /** --checks: the opt-in checks turned on (audio, vector). Undefined: none. */
  checks?: Set<OptInCheck>;
  ignoreRobots: boolean;
  thirdParty: ThirdPartyPolicy;
  /** A bare --index on a full run: the deep pages' dev-server index is written to .imgtune/index/<commit>.json (see index-command.ts). */
  writeIndex?: boolean;
}

/** The flags of `check` as parsed. The URL source (target or --urls-from) is checked by parseCheckArgs. */
export interface CheckArgs extends CheckSettings {
  /** The site origin, a sitemap URL, or one page URL (the positional argument). */
  target?: string;
  /** --urls-from: a URL list, a local sitemap, or a remote sitemap (instead of the target). */
  urlsFrom?: string;
  out?: string;
  storageState?: string;
  /** The diff flags (--since, --changed-files, --base-scan, ...): undefined when none was given (see diff/flags.ts). */
  diff?: DiffOptions;
  /** --markdown: a file for the PR comment (the diff's Markdown, or the report), at most COMMENT_CHARS long. */
  markdown?: string;
  /** --fail-over <pct>: exit 3 when a deep page's exact + est. share is above this percentage. Undefined: never fails. */
  failOver?: number;
}

const CHECK_USAGE =
  `usage: imgtune check <origin | sitemap-url | page-url> | --urls-from <file|sitemap-url> [--sample-per-pattern N] [--deep N] [--route-map file] [--out dir] [--qualities list] [--checks list] [--gpu] [--gpu-device n] [--page-concurrency N] [--idle-timeout ms] [--no-cache] [--no-resources] [--ignore-robots] [--storage-state file] [--block-third-party] [--allow-host h1,h2] [--fail-over pct] ${DIFF_USAGE}`;

/**
 * The flags of `check`, with the positional URL as the target. Does not check that a URL source was given: audit uses it
 * too, with its own source. Throws with the message the CLI prints.
 */
export function parseCheckFlags(argv: string[]): CheckArgs {
  const args: CheckArgs = { deep: DEFAULT_DEEP, noCache: false, ignoreRobots: false, thirdParty: DEFAULT_THIRD_PARTY };
  let blockThirdParty = false;
  let allowHosts: string[] | undefined;
  let diff: DiffOptions | undefined;
  let indexValue: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--no-cache") args.noCache = true;
    else if (arg === "--keep-drift") {
      diff ??= newDiffOptions();
      diff.keepDrift = true;
    }
    else if (arg === "--index" || arg.startsWith("--index=")) {
      // --index <file|auto> reads the index of a diff run; a bare --index writes the index of a full run. The value is taken only
      // when it is `auto` or a .json file (a URL or a bare flag never is), so a URL that follows a bare --index is still the target.
      if (arg.startsWith("--index=")) indexValue = arg.slice("--index=".length);
      else if (argv[i + 1] !== undefined && isIndexValue(argv[i + 1])) {
        indexValue = argv[i + 1];
        i++;
      } else args.writeIndex = true;
      if (indexValue !== undefined && indexValue.trim() === "") throw new Error("--index needs a file or auto");
    }
    else if (arg === "--gpu-encode") args.gpuEncode = true;
    else if (arg === "--no-resources") args.noResources = true;
    else if (arg === "--checks") {
      args.checks = parseChecks(checksValueAt(argv, i));
      i++;
    } else if (arg === "--ignore-robots") args.ignoreRobots = true;
    else if (arg === "--block-third-party") blockThirdParty = true;
    // --allow-third-party: deprecated, accepted as a no-op (the note is printed by the CLI).
    else if (arg === "--allow-third-party") continue;
    else if (arg === "--gpu") args.gpu ??= gpuSettingOne(0);
    else if (arg === "--gpu-device") {
      args.gpu = gpuSettingOf(valueOf(argv, i, arg));
      i++;
    } else if (
      arg === "--urls-from" ||
      arg === "--out" ||
      arg === "--sample-per-pattern" ||
      arg === "--deep" ||
      arg === "--route-map" ||
      arg === "--page-concurrency" ||
      arg === "--qualities" ||
      arg === "--idle-timeout" ||
      arg === "--svg-budget" ||
      arg === "--resource-time" ||
      arg === "--storage-state" ||
      arg === "--allow-host" ||
      arg === "--markdown" ||
      arg === "--fail-over" ||
      DIFF_FLAGS.includes(arg)
    ) {
      const value = valueOf(argv, i, arg);
      i++;
      if (arg === "--urls-from") args.urlsFrom = value;
      else if (arg === "--out") args.out = value;
      else if (arg === "--sample-per-pattern") args.samplePerPattern = parseLimit(arg, value);
      else if (arg === "--deep") args.deep = parseLimit(arg, value);
      else if (arg === "--route-map") args.routeMap = value;
      else if (arg === "--page-concurrency") args.pageConcurrency = parseRange(arg, value, 1, MAX_PAGE_CONCURRENCY);
      else if (arg === "--qualities") args.qualities = parseQualities(value);
      else if (arg === "--idle-timeout") args.idleTimeoutMs = parseRange(arg, value, 0, MAX_IDLE_TIMEOUT_MS);
      else if (arg === "--svg-budget") args.svgBudget = parseRange(arg, value, 0, MAX_SVG_BUDGET);
    else if (arg === "--resource-time") args.resourceTime = parseRange(arg, value, 0, MAX_RESOURCE_TIME);
      else if (arg === "--storage-state") args.storageState = value;
      else if (arg === "--markdown") args.markdown = value;
      else if (arg === "--fail-over") args.failOver = parseFailOver(value);
      else if (DIFF_FLAGS.includes(arg)) {
        diff ??= newDiffOptions();
        setDiffFlag(diff, arg, value);
      } else allowHosts = parseAllowHosts(value);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option ${safeText(arg)} (${CHECK_USAGE})`);
    } else {
      if (args.target !== undefined) throw new Error(`check takes one site, sitemap or page URL, not two (${CHECK_USAGE})`);
      args.target = parseHttpUrl(arg);
    }
  }
  args.thirdParty = thirdPartyFromFlags(blockThirdParty, allowHosts);
  if (indexValue !== undefined) {
    diff ??= newDiffOptions();
    diff.index = indexValue;
  }
  if (args.writeIndex && diff !== undefined && (diff.since !== undefined || diff.changedFiles !== undefined)) {
    throw new Error("a bare --index writes the index of a full run; a diff run reads one: give --index auto or --index <file>");
  }
  if (diff !== undefined) checkDiffOptions(diff);
  args.diff = diff;
  return args;
}

/** The value of --index that names an index file (or `auto`): never a URL, never another flag. */
function isIndexValue(value: string): boolean {
  if (value.startsWith("--") || /^https?:\/\//i.test(value)) return false;
  return value === "auto" || /\.json$/i.test(value);
}

/** The arguments after `check`. Throws with the message the CLI prints. */
export function parseCheckArgs(argv: string[]): CheckArgs {
  const args = parseCheckFlags(argv);
  if (args.target === undefined && args.urlsFrom === undefined) throw new Error(CHECK_USAGE);
  if (args.target !== undefined && args.urlsFrom !== undefined) throw new Error("check takes a URL or --urls-from, not both");
  return args;
}

/** The --checks flag as the commands spell it (none when no check is on). */
export function checksFlags(checks: ReadonlySet<OptInCheck> | undefined): string[] {
  return checks !== undefined && checks.size > 0 ? ["--checks", [...checks].sort().join(",")] : [];
}

function valueOf(argv: string[], index: number, name: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
}

function parseHttpUrl(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`${safeText(text)} is not a URL (${CHECK_USAGE})`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${safeText(text)} is not an http or https URL`);
  return url.href;
}

/**
 * The URLs of a check and where they came from: --urls-from as given; an origin (no path) reads its /sitemap.xml, and
 * falls back to the home page alone when there is none; a URL that ends in .xml is a sitemap; any other URL is one page.
 */
export async function resolveCheckUrls(
  args: CheckArgs,
  cwd: string,
  log: (message: string) => void,
): Promise<{ urls: string[]; site: string }> {
  if (args.urlsFrom !== undefined) {
    const source = await urlsFromSource(args.urlsFrom, cwd);
    log(`--urls-from: ${source.urls.length} URL(s) from ${safeText(args.urlsFrom)}`);
    return { urls: source.urls, site: args.urlsFrom };
  }
  const target = new URL(args.target as string);
  if (target.pathname === "/" && target.search === "") {
    const sitemap = `${target.origin}/sitemap.xml`;
    try {
      const source = await urlsFromSource(sitemap, cwd);
      if (source.urls.length > 0) {
        log(`sitemap ${sitemap}: ${source.urls.length} URL(s)`);
        return { urls: source.urls, site: target.origin };
      }
    } catch (err) {
      log(`no sitemap at ${sitemap} (${safeText((err as Error).message, 200)}); checking the home page alone`);
    }
    return { urls: [target.href], site: target.origin };
  }
  if (/\.xml$/i.test(target.pathname)) {
    const source = await urlsFromSource(target.href, cwd);
    log(`sitemap ${target.href}: ${source.urls.length} URL(s)`);
    return { urls: source.urls, site: target.href };
  }
  return { urls: [target.href], site: target.href };
}

/** The route rules of a --route-map file (read relative to cwd). Empty when there is none. */
export async function routeMapOf(path: string | undefined, cwd: string): Promise<RouteMapRule[]> {
  if (path === undefined) return [];
  return parseRouteMap(await readFile(resolve(cwd, path), "utf8"));
}

/**
 * The URLs to survey: the list as read (deduplicated), and at most `perType` of each route type, spread over the type. The
 * grouping is read from the whole list, then restricted to the sample (see restrictRoutes).
 */
export function sampleUrls(
  urls: string[],
  fullRoutes: RouteGrouping,
  perType: number,
  log: (message: string) => void,
): { urls: string[]; routes: RouteGrouping } {
  const sample = sampleByPattern(urls, perType, fullRoutes);
  log(`--sample-per-pattern ${perType}: ${sample.urls.length} of ${urls.length} URL(s), ${sample.patterns} route type(s)`);
  return { urls: sample.urls, routes: restrictRoutes(fullRoutes, sample.urls) };
}

const stamp = (date: Date): string => date.toISOString().replace(/[:.]/g, "-");
const secondsSince = (startedAt: number): number => Math.round((performance.now() - startedAt) / 100) / 10;
const viewportsOf = (names: string[] | undefined): Viewport[] => DEFAULT_VIEWPORTS.filter((v) => names === undefined || names.includes(v.name)).map((v) => ({ ...v }));

/** What the survey and the deep phase measured, and what the report and the manifest need from them. */
export interface CheckScans {
  survey: PageResult[];
  deep: PageResult[];
  selection: DeepSelection;
  /** The deep pages that failed to load, each with the page scanned in its place (one retry). */
  retries: DeepRetry[];
  /** Why the deep phase did not run, when it did not (the survey was mostly broken or measured nothing). */
  stop: SurveyStop;
  surveyViewports: string[];
  surveySeconds: number;
  deepSeconds: number;
  broken: RunManifest["broken"];
  commands: RunManifest["commands"];
}

/** The survey (every URL given, exact savings only) and the deep scan of the heaviest page of each route type. */
export async function scanCheckPages(input: {
  cwd: string;
  log: (message: string) => void;
  outRoot: string;
  urls: string[];
  routes: RouteGrouping;
  settings: CheckSettings;
  storageState?: StorageState;
  /** A diff run: every URL is full-scanned as given (no survey, no route-type selection). */
  deepAll?: boolean;
}): Promise<CheckScans> {
  const { cwd, log, outRoot, urls, routes, settings } = input;
  const common = {
    cwd,
    log,
    locateImports: true,
    storageState: input.storageState,
    cache: !settings.noCache,
    ignoreRobots: settings.ignoreRobots,
    aggressive: false,
    thirdParty: settings.thirdParty,
    resources: settings.noResources !== true,
    checks: settings.checks,
  };
  const base = { urls: [], out: outRoot, aggressive: false, quality: true, thirdParty: settings.thirdParty };
  const surveyPlan = scanPlan({ ...base, survey: true });
  const fullPlan = scanPlan({ ...base, pageConcurrency: settings.pageConcurrency, idleTimeoutMs: settings.idleTimeoutMs });
  const commands: RunManifest["commands"] = [];
  const broken: RunManifest["broken"] = [];

  const urlsFile = join(outRoot, "urls.txt");
  await writeFileAtomic(urlsFile, `${urls.join("\n")}\n`, { root: outRoot });

  // 1. Survey: every URL given (or the sample), exact savings only.
  const surveyDir = join(outRoot, "survey");
  if (input.deepAll !== true) commands.push({
    phase: "survey",
    command: [
      "imgtune scan",
      "--urls-from",
      shellWord(urlsFile),
      "--survey",
      "--out",
      shellWord(surveyDir),
      ...(settings.thirdParty.block ? ["--block-third-party"] : []),
      ...(settings.noCache ? ["--no-cache"] : []),
      ...(settings.gpuEncode ? ["--gpu-encode"] : []),
      ...(settings.noResources ? ["--no-resources"] : []),
      ...(settings.resourceTime !== undefined ? ["--resource-time", String(settings.resourceTime)] : []),
      ...checksFlags(settings.checks),
    ].join(" "),
  });
  log(`survey: ${urls.length} URL(s), ${routes.types.length} route type(s)`);
  const surveyStart = performance.now();
  const survey: PageResult[] = input.deepAll === true ? [] : await runScan(urls, {
    ...common,
    outDir: surveyDir,
    viewports: viewportsOf(surveyPlan.viewports),
    quality: false,
    survey: true,
    pageConcurrency: surveyPlan.pageConcurrency,
    idleTimeoutMs: surveyPlan.idleTimeoutMs,
  });
  const surveySeconds = secondsSince(surveyStart);
  for (const page of survey) if (page.status === "broken" && page.broken !== undefined) broken.push({ url: page.url, phase: "survey", kind: page.broken.kind, reason: page.broken.reason, fix: page.broken.fix });

  // 2. Deep: the heaviest page of each route type, full scan. Skipped when the survey is mostly broken or measured nothing.
  const stop: SurveyStop = input.deepAll === true ? { stop: false } : surveyStop(survey);
  let selection: DeepSelection = { picks: [], leftOut: [] };
  let deep: PageResult[] = [];
  let retries: DeepRetry[] = [];
  let deepSeconds = 0;
  if (!stop.stop) {
    const deepDir = join(outRoot, "deep");
    selection = input.deepAll === true ? { picks: urls.map((url) => ({ url, type: "diff", typePages: 0, kbPerView: 0, typeKbPerView: 0 })), leftOut: [] } : selectDeepPages(survey, routes, settings.deep);
    log(deepSelectionNote(selection.picks, selection.leftOut));
    const deepUrls = selection.picks.map((pick) => pick.url);
    const expected = new Map<string, number>();
    for (const page of survey) if (page.status === "ok") expected.set(page.url, page.counts.images);
    const flags = [
      ...(settings.gpu !== undefined ? ["--gpu-device", settings.gpu.devices.join(",")] : []),
      ...(settings.thirdParty.block ? ["--block-third-party"] : []),
      ...(settings.thirdParty.allowHosts.length > 0 ? ["--allow-host", shellWord(settings.thirdParty.allowHosts.join(","))] : []),
      ...(settings.noCache ? ["--no-cache"] : []),
      ...(settings.gpuEncode ? ["--gpu-encode"] : []),
      ...(settings.noResources ? ["--no-resources"] : []),
      ...(settings.resourceTime !== undefined ? ["--resource-time", String(settings.resourceTime)] : []),
      ...checksFlags(settings.checks),
      ...(settings.ignoreRobots ? ["--ignore-robots"] : []),
      ...(settings.pageConcurrency !== undefined ? ["--page-concurrency", String(settings.pageConcurrency)] : []),
      ...(settings.idleTimeoutMs !== undefined ? ["--idle-timeout", String(settings.idleTimeoutMs)] : []),
      ...(settings.svgBudget !== undefined ? ["--svg-budget", String(settings.svgBudget)] : []),
    ];
    commands.push({ phase: "deep", command: ["imgtune scan", ...deepUrls.map(shellWord), "--out", shellWord(deepDir), ...flags].join(" ") });
    log(`deep: ${deepUrls.length} page(s), full scan`);
    const deepRun = {
      ...common,
      outDir: deepDir,
      viewports: viewportsOf(fullPlan.viewports),
      quality: true,
      pageConcurrency: fullPlan.pageConcurrency,
      idleTimeoutMs: fullPlan.idleTimeoutMs,
      gpu: settings.gpu,
      svgBudget: settings.svgBudget,
      checks: settings.checks,
      expectImages: (url: string) => expected.get(url),
      index: settings.writeIndex === true,
    };
    const deepStart = performance.now();
    deep = await runScan(deepUrls, deepRun);
    // A deep page the browser could not load (status failed) gets one retry: the next-heaviest measured page of its route
    // type, scanned in its place. The failed page stays in the results, so the counts and the report say it failed.
    retries = deepRetries(
      deep.filter((page) => page.status === "failed").map((page) => page.url),
      survey,
      routes,
      deepUrls,
    );
    if (retries.length > 0) {
      const replacements = retries.map((retry) => retry.replacement);
      commands.push({ phase: "deep", command: ["imgtune scan", ...replacements.map(shellWord), "--out", shellWord(deepDir), ...flags].join(" ") });
      log(`deep: ${retries.length} failed page(s) retried with the next-heaviest page of their route type`);
      deep = [...deep, ...(await runScan(replacements, deepRun))];
    }
    deepSeconds = secondsSince(deepStart);
    for (const page of deep) if (page.status === "broken" && page.broken !== undefined) broken.push({ url: page.url, phase: "deep", kind: page.broken.kind, reason: page.broken.reason, fix: page.broken.fix });
  }
  return {
    survey,
    deep,
    selection,
    retries,
    stop,
    surveyViewports: [...(surveyPlan.viewports ?? [])],
    surveySeconds,
    deepSeconds,
    broken,
    commands,
  };
}

/** What finishCheck writes and prints: the mode, the names, and the numbers the report and the manifest carry. */
export interface FinishInput {
  mode: "check" | "audit";
  /** The report's title and the first word of the terminal line: "imgtune check" or "imgtune audit". */
  title: string;
  cwd: string;
  outRoot: string;
  started: Date;
  /** The site as the reader named it (origin, sitemap, list, or the --prod origin). */
  site: string;
  /** The URLs the list had before sampling, and the URLs surveyed. */
  listed: number;
  routes: RouteGrouping;
  settings: CheckSettings;
  sample: number;
  scans: CheckScans;
  storageState: boolean;
  /** Extra phases after the survey and the deep scan (audit: locate). */
  extraPhases?: RunManifest["phases"];
  /** Extra commands the run executed (audit: locate). */
  extraCommands?: RunManifest["commands"];
  /** Extra warnings for the manifest (audit: a located page that failed). */
  warnings?: string[];
  /** The diff check's result, when the run was a diff check (see diff/result.ts). */
  diff?: DiffRun;
  /** --fail-on-added: exit 3 when the added and grew bytes per view are over this many KB. */
  failOnAdded?: number;
  /** --fail-over: exit 3 when a deep page's exact + est. share is above this percentage (see CheckArgs.failOver). */
  failOver?: number;
  /** The qualities note for the report (audit: assumed or read from next.config). */
  qualitiesNote?: string;
  /** The dev origin of an audit (--dev). */
  dev?: string;
  /** The route files of each route type (audit): the report's route-file column. */
  routeFiles?: Map<string, string[]>;
}

/**
 * The exit code after the gates: a run that otherwise succeeded exits 3 when the diff's added and grew bytes are over
 * --fail-on-added, or a deep page is over --fail-over. Any other exit code stands.
 */
export function gateExitCode(baseExit: number, gates: { addedOver: boolean; overBudget: number }): number {
  return baseExit === 0 && (gates.addedOver || gates.overBudget > 0) ? FAIL_OVER_EXIT : baseExit;
}

/** Writes report.md and run.json for a check or an audit, and returns the terminal text and the exit code. */
export async function finishCheck(input: FinishInput): Promise<{ output: string; exitCode: number; report: string }> {
  const { scans, settings, outRoot, started } = input;
  const surveySeconds = scans.surveySeconds;
  const deepSeconds = scans.deepSeconds;
  const deepOk = scans.deep.filter((p) => p.status === "ok" && p.page !== undefined);
  const deepFailed = scans.deep.filter((p) => p.status === "failed").length;
  const stop = scans.stop;

  const reportStart = performance.now();
  const report = buildCheckReport({
    title: input.title,
    site: input.site,
    date: started.toISOString().slice(0, 10),
    version: IMGTUNE_VERSION,
    survey: scans.survey,
    deep: scans.deep,
    routes: input.routes,
    selection: scans.selection,
    retries: scans.retries,
    urls: { listed: input.listed, surveyed: scans.survey.length },
    timings: { survey: surveySeconds, deep: deepSeconds },
    options: {
      surveyViewports: scans.surveyViewports,
      deepViewports: DEFAULT_VIEWPORTS.map((v) => v.name),
      qualities: settings.qualities,
      thirdParty: settings.thirdParty.block ? "blocked" : "allowed",
      allowHosts: settings.thirdParty.allowHosts.length > 0 ? [...settings.thirdParty.allowHosts] : undefined,
      gpu: settings.gpu?.device,
      quality: true,
      samplePerPattern: input.sample,
    },
    qualitiesNote: input.qualitiesNote,
    routeFiles: input.routeFiles,
    ...(stop.stop ? { stop: { reason: stop.reason ?? "", fix: stop.fix ?? "" } } : {}),
  });
  await writeFileAtomic(join(outRoot, "report.md"), report, { root: outRoot });
  const reportSeconds = secondsSince(reportStart);

  const baseExit = stop.stop ? (scans.survey.some((p) => p.status === "broken") ? BROKEN_EXIT : 1) : deepOk.length === 0 ? 1 : 0;
  // The gate of --fail-on-added (exit 3) applies only to a run that otherwise succeeded.
  // The gate of --fail-over (the page share, as scan's) applies to the deep pages, which carry the full estimate.
  const overBudget = input.failOver !== undefined ? pagesOverBudget(deepOk, input.failOver) : [];
  const addedOver = input.diff !== undefined && overAddedLimit(summaryOf(input.diff), input.failOnAdded);
  const exitCode = gateExitCode(baseExit, { addedOver, overBudget: overBudget.length });
  const warnings: string[] = [...(input.warnings ?? [])];
  if (!stop.stop && deepOk.length === 0) warnings.push("no deep page was measured: see the deep/ JSON files for the status of each page");
  const manifest: RunManifest = {
    tool: "imgtune",
    version: IMGTUNE_VERSION,
    mode: input.mode,
    site: input.site,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    out: outRoot,
    urls: { count: scans.survey.length, types: input.routes.types.length, file: "urls.txt" },
    options: {
      deep: settings.deep,
      qualities: settings.qualities,
      gpu: settings.gpu?.device,
      pageConcurrency: settings.pageConcurrency,
      idleTimeoutMs: settings.idleTimeoutMs,
      noCache: settings.noCache,
      ...(settings.noResources ? { noResources: true } : {}),
      ...(settings.resourceTime !== undefined ? { resourceTime: settings.resourceTime } : {}),
      ...(settings.checks !== undefined && settings.checks.size > 0 ? { checks: [...settings.checks].sort() } : {}),
      ignoreRobots: settings.ignoreRobots,
      storageState: input.storageState,
      thirdParty: settings.thirdParty.block ? "blocked" : "allowed",
      ...(settings.thirdParty.block && settings.thirdParty.allowHosts.length > 0 ? { allowHosts: [...settings.thirdParty.allowHosts] } : {}),
      ...(settings.routeMap !== undefined ? { routeMap: settings.routeMap } : {}),
      ...(input.dev !== undefined ? { dev: input.dev } : {}),
    },
    deep: scans.selection.picks.map((pick) => pick.url),
    deepLeftOut: scans.selection.leftOut,
    ...(scans.retries.length > 0 ? { deepRetries: scans.retries } : {}),
    phases: [
      { name: "survey", seconds: surveySeconds, pages: scans.survey.length, ok: scans.survey.filter((p) => p.status === "ok").length, broken: scans.survey.filter((p) => p.status === "broken").length, failed: scans.survey.filter((p) => p.status === "failed").length },
      ...(stop.stop ? [] : [{ name: "deep" as const, seconds: deepSeconds, pages: scans.deep.length, ok: deepOk.length, broken: scans.deep.filter((p) => p.status === "broken").length, failed: deepFailed }]),
      ...(input.extraPhases ?? []),
    ],
    ...(input.diff !== undefined ? { diff: diffJson(input.diff) } : {}),
    commands: [...scans.commands, ...(input.extraCommands ?? [])],
    files: [],
    broken: scans.broken,
    stop: stop.stop ? { phase: "survey", reason: stop.reason ?? "", fix: stop.fix ?? "" } : null,
    warnings,
    exitCode,
    report: "report.md",
  };
  // The rendered hint lines of a diff, for `hints --diff` (the JSON leaves them out).
  if (input.diff !== undefined) await writeFileAtomic(join(outRoot, "diff-hints.txt"), `${diffHintLines(input.diff).join("\n")}\n`, { root: outRoot });
  manifest.files = await filesOf(outRoot);
  await writeFileAtomic(join(outRoot, "run.json"), `${JSON.stringify(manifest, null, 2)}\n`, { root: outRoot });

  const lines = [
    `${input.title}: ${safeText(input.site, 200)}: ${scans.survey.length} URL(s) surveyed, ${input.routes.types.length} route type(s), ${scans.selection.picks.length} deep page(s), ${deepOk.length} measured, ${deepFailed} failed, exit ${exitCode}`,
    `time: survey ${surveySeconds.toFixed(1)} s, deep ${deepSeconds.toFixed(1)} s, report ${reportSeconds.toFixed(1)} s`,
    `report: ${safeText(join(outRoot, "report.md"), 500)}`,
    `run:    ${safeText(join(outRoot, "run.json"), 500)}`,
  ];
  if (stop.stop) lines.push(`stopped before the deep phase: ${safeText(stop.reason ?? "", 300)}`);
  if (overBudget.length > 0) lines.push(`exact + est. above ${input.failOver}% on ${overBudget.length} of ${deepOk.length} deep page(s) (--fail-over)`);
  if (input.diff !== undefined) lines.push("", ...diffLines(input.diff, "text"));
  return { output: `${lines.join("\n")}\n`, exitCode, report };
}

/**
 * The diff check's result for a run: the head's deep pages against the base (a base scan, the base origin's scan of the same
 * pages, or none). A site-wide change with no base has no per-page diff; with a base it diffs the sample. The base origin's scan
 * goes to base/ in the run folder.
 */
export async function diffResultOf(input: {
  cwd: string;
  log: (message: string) => void;
  outRoot: string;
  args: CheckArgs;
  plan: DiffPlan;
  scans: CheckScans;
  routeMap: RouteMapRule[];
  storageState?: StorageState;
  headLabel: string;
  extraCommands: RunManifest["commands"];
}): Promise<DiffRun> {
  const { plan, scans, args } = input;
  const keepDrift = args.diff?.keepDrift === true;
  if (!plan.diffed) return diffRunOf({ plan, head: [], baseLabel: "none", headLabel: input.headLabel, keepDrift });
  if (plan.baseScan !== undefined) {
    checkBaseSettings(plan.baseScan, scans.deep);
    return diffRunOf({ plan, head: scans.deep, base: plan.baseScan.pages, baseLabel: `base-scan ${plan.baseScan.dir}`, headLabel: input.headLabel, keepDrift });
  }
  const origin = args.diff?.baseUrl;
  if (origin !== undefined) {
    const baseUrls = baseUrlsOf(plan.scanUrls, origin);
    input.log(`base: ${baseUrls.length} page(s) scanned on ${safeText(origin)}`);
    await mkdir(join(input.outRoot, "base"), { recursive: true });
    const baseScans = await scanCheckPages({
      cwd: input.cwd,
      log: input.log,
      outRoot: join(input.outRoot, "base"),
      urls: baseUrls,
      routes: groupRoutes(baseUrls, { routeMap: input.routeMap }),
      settings: args,
      storageState: input.storageState,
      deepAll: true,
    });
    input.extraCommands.push(...baseScans.commands);
    const byUrl = new Map(baseScans.deep.map((p) => [p.url, p] as const));
    const base = new Map<string, PageResult>();
    plan.scanUrls.forEach((url, i) => {
      const page = byUrl.get(baseUrls[i]);
      if (page !== undefined) base.set(url, page);
    });
    return diffRunOf({ plan, head: scans.deep, base, baseLabel: `base-url ${origin}`, headLabel: input.headLabel, keepDrift });
  }
  return diffRunOf({ plan, head: scans.deep, baseLabel: "none", headLabel: input.headLabel, keepDrift });
}

/**
 * A full run's index (a bare --index): the deep pages' dev-server index, written under cwd at HEAD's commit. Logged, not printed:
 * the run's report is the output. A run whose pages carry no index says so.
 */
export async function writeRunIndex(cwd: string, pages: PageResult[], log: (message: string) => void): Promise<void> {
  const { root, git } = await repoRootOf(cwd);
  if (!git) {
    log("index: not written: the folder is not a git repository (the index is keyed by the commit)");
    return;
  }
  const written = await writeIndexOfPages({ cwd, root, commit: await headCommitOf(root), pages, log });
  if (written === undefined) log("index: not written: no page carried an index (the deep pages were not scanned with it)");
  else log(written.summary.trimEnd());
}

/** `imgtune check`: the arguments after `check`. Writes the run directory and returns the terminal text and the exit code. */
export async function checkCommand(argv: string[], cwd: string, log: (message: string) => void): Promise<{ output: string; exitCode: number }> {
  const args = parseCheckArgs(argv);
  const started = new Date();
  const outRoot = resolve(cwd, args.out ?? join(DEFAULT_CHECK_DIR, stamp(started)));
  await mkdir(outRoot, { recursive: true });

  const routeMap = await routeMapOf(args.routeMap, cwd);
  const source = await resolveCheckUrls(args, cwd, log);
  const listed = source.urls.length;
  const urls = [...new Set(source.urls)];
  if (urls.length === 0) throw new Error("no URL to check");
  const sample = args.samplePerPattern ?? DEFAULT_CHECK_SAMPLE;
  const storageState: StorageState | undefined = args.storageState !== undefined ? await readStorageState(resolve(cwd, args.storageState)) : undefined;

  // A diff run scans the pages the pick chose (full scan, no survey); a site-wide change with no base falls back to the sampled check.
  const plan =
    args.diff !== undefined
      ? await planDiff({
          cwd,
          options: args.diff,
          urls,
          agent: args.urlsFrom !== undefined ? await agentUrlsOf(args.urlsFrom, cwd) : [],
          samplePerPattern: sample,
          routeMap,
          log,
        })
      : undefined;
  const diffRunning = plan !== undefined && plan.diffed;
  let scanUrls: string[];
  let routes: RouteGrouping;
  if (plan !== undefined && diffRunning) {
    scanUrls = plan.scanUrls;
    routes = groupRoutes(scanUrls, { routeMap });
  } else {
    const picked = sampleUrls(urls, groupRoutes(urls, { routeMap }), sample, log);
    scanUrls = picked.urls;
    routes = picked.routes;
  }

  const scans = await scanCheckPages({ cwd, log, outRoot, urls: scanUrls, routes, settings: args, storageState, deepAll: diffRunning });
  if (args.writeIndex === true) await writeRunIndex(cwd, scans.deep, log);
  const extraCommands: RunManifest["commands"] = [];
  const diff =
    plan !== undefined
      ? await diffResultOf({ cwd, log, outRoot, args, plan, scans, routeMap, storageState, headLabel: source.site, extraCommands })
      : undefined;
  const finished = await finishCheck({
    mode: "check",
    title: "imgtune check",
    cwd,
    outRoot,
    started,
    site: source.site,
    listed,
    routes,
    settings: args,
    sample,
    scans,
    storageState: args.storageState !== undefined,
    extraCommands,
    diff,
    failOnAdded: args.diff?.failOnAdded,
    failOver: args.failOver,
  });
  if (args.markdown !== undefined) {
    const body = diff !== undefined ? diffLines(diff, "markdown").join("\n") : finished.report;
    const file = resolve(cwd, args.markdown);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${commentText(body)}\n`);
  }
  return { output: finished.output, exitCode: finished.exitCode };
}

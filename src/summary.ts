// `imgtune summary`: the one-screen read of a run (or of scan files). The renderer is pure and never prints more than
// MAX_SUMMARY_LINES lines, so an agent decides the next step from it without opening the JSON.
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { hiddenVideoSummaryLine, hintsCommand, videosHaveBytes, videoTotalsLine } from "./hints.js";
import { safeText, shellWord } from "./text.js";
import { APPROX_MARK, APPROX_NOTE, pageFileName, type PageResult, siteNumbers, surveyLabelOf } from "./remote.js";
import { vectorLine } from "./vector-phase.js";
import type { VideoRecord } from "./video-analysis.js";
import { candidatesOf, patternRanking } from "./worst.js";
import { variesOf } from "./load-variance.js";
import { groupRoutes, parseRouteMap, type RouteGrouping } from "./routes.js";
import type { RunManifest } from "./run.js";

/** The phases a manifest may name: the only values a manifest's phase name can take when it is printed. */
export const PHASE_NAMES = ["survey", "recheck", "deep", "locate", "hints"] as const;
/** A plain file name in the run directory: letters, digits, dots, dashes and underscores, not starting with a dot. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The modes a manifest may name: a plain run leaves `mode` out, a check or an audit writes one of these. */
const RUN_MODES = ["run", "check", "audit"] as const;
/** The largest count a manifest may carry (pages, images, patterns): far above any real run. */
const MAX_COUNT = 1_000_000_000;

/** The most lines the summary prints. */
export const MAX_SUMMARY_LINES = 40;
/** Rows shown in each table; the rest are counted on one line. */
const PATTERN_ROWS = 3;
const DEEP_ROWS = 5;
const CALL_SITE_ROWS = 10;
const WARNING_ROWS = 3;
const NEXT_ROWS = 2;
/** Longest label printed for a page or a call site, in characters. */
const LABEL_WIDTH = 34;

/** One call site of the hints: its saving per view, where it is, and why it is not located when it is not. */
export interface CallSite {
  saved: number;
  file?: string;
  line?: number;
  component?: string;
  count: number;
  pages: number;
  /** For a call site with no file:line: why it is not located. */
  reason?: string;
  /** The call site's largest contentful paint at some viewport: listed first, marked LCP. */
  lcp?: boolean;
  /** For a call site with no file:line: the element's selector (the label of the row when no component is known). */
  selector?: string;
}

/** Everything the renderer prints. The loaders build it from a run directory or from scan files. */
export interface SummaryInput {
  heading: string;
  /** The run directory, as shown to the reader. */
  out?: string;
  timings: { name: string; seconds: number }[];
  surveyLabel?: string;
  /** The survey's pages (every status). Absent for a scan of files. */
  survey?: PageResult[];
  /** The survey pages per route type that captured resources (--resource-sample; 0 is none). Absent: not a run, or --no-resources. */
  resourceSample?: number;
  /** The route types of the survey's URLs (with the run's --route-map). Absent: grouped without a map. */
  routes?: RouteGrouping;
  /** The full-scan pages (every status), in the order they were scanned. */
  deep: PageResult[];
  /** Call sites worst first; undefined when the hints were not read. */
  callSites?: CallSite[];
  /** Whether the run had --dev (so the call sites were located). Undefined (a scan of files): rows print as before. */
  devRan?: boolean;
  stop?: { reason: string; fix: string };
  warnings: string[];
  next: string[];
}

const trim = (text: string, width: number): string => {
  const clean = safeText(text);
  return clean.length <= width ? clean : `${clean.slice(0, width - 3)}...`;
};

/** A path as the reader should type it: relative to the working directory when it is inside it, else absolute. */
export function showPath(path: string, cwd: string): string {
  const absolute = resolve(cwd, path);
  const rel = relative(cwd, absolute);
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? absolute : rel;
}

/** The path and query of a page URL, the short label of a page in the tables. */
export function labelOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

const kbText = (kb: number): string => kb.toFixed(1);
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;
const pctText = (value: number): string => `${value.toFixed(1)}%`;

/** The lines of the summary, capped at MAX_SUMMARY_LINES (the row limits keep it under the cap; the cap is the backstop). */
export function renderSummary(input: SummaryInput): string {
  const lines: string[] = [safeText(input.heading)];
  if (input.out !== undefined) lines.push(`out: ${safeText(input.out)}`);
  if (input.timings.length > 0) {
    const total = input.timings.reduce((sum, t) => sum + t.seconds, 0);
    const parts = input.timings.map((t) => `${safeText(t.name)} ${t.seconds.toFixed(0)} s`).join(", ");
    lines.push(`time: ${total.toFixed(0)} s total (${parts})`);
  }
  // The media phase's note is printed once, at the top (the same note is on each page that has media).
  const media = [...(input.survey ?? []), ...input.deep].find((p) => p.mediaNote !== undefined)?.mediaNote;
  if (media !== undefined) lines.push(safeText(media));
  const vectorNote = input.deep.find((p) => p.vectorNote !== undefined)?.vectorNote;
  if (vectorNote !== undefined) lines.push(safeText(vectorNote));
  lines.push("");
  if (input.stop !== undefined) {
    lines.push(`STOPPED before the deep phase: ${safeText(input.stop.reason)}`, `  fix: ${safeText(input.stop.fix)}`, "");
  }
  if (input.survey !== undefined) lines.push(...surveyBlock(input.survey, input.surveyLabel, input.routes, input.resourceSample), "");
  else if (input.surveyLabel !== undefined) lines.push(safeText(input.surveyLabel), "");
  if (input.deep.length > 0) lines.push(...deepBlock(input.deep), "");
  // The vector line only when an image was traced to a smaller SVG: a line of zeros is noise.
  const traced = input.deep.some((p) => (p.images ?? []).some((i) => i.fix.vector?.passed === true && (i.fix.vector.savedPerView ?? 0) > 0));
  const vector = traced ? vectorLine(input.deep) : undefined;
  if (vector !== undefined) lines.push(vector, "");
  const withVideo = input.deep.filter((p) => p.status === "ok" && (p.videos ?? []).length > 0);
  const videoLines = withVideo.length > 0 ? videoBlock(withVideo) : [];
  if (videoLines.length > 0) lines.push(...videoLines, "");
  if (input.callSites !== undefined) lines.push(...callSiteBlock(input.callSites, input.devRan), "");
  if (input.warnings.length > 0) lines.push(...listBlock("warnings", input.warnings, WARNING_ROWS), "");
  if (input.next.length > 0) lines.push(...listBlock("next", input.next, NEXT_ROWS));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length > MAX_SUMMARY_LINES) {
    const cut = lines.length - (MAX_SUMMARY_LINES - 1);
    return `${[...lines.slice(0, MAX_SUMMARY_LINES - 1), `... ${cut} line(s) cut: the JSON files have the rest`].join("\n")}\n`;
  }
  return `${lines.join("\n")}\n`;
}

/** The survey: its page counts, the label (exact only), the site totals, and the worst route patterns. */
function surveyBlock(survey: PageResult[], label: string | undefined, routes?: RouteGrouping, resourceSample?: number): string[] {
  const grouping = routes ?? groupRoutes(survey.map((p) => p.url));
  const ok = survey.filter((p) => p.status === "ok" && p.page !== undefined);
  const count = (status: string) => survey.filter((p) => p.status === status).length;
  const broken = count("broken");
  const failed = count("failed");
  const other = survey.length - ok.length - broken - failed;
  const lines: string[] = [`survey: ${survey.length} page(s), ${ok.length} ok, ${broken} broken, ${failed} failed, ${other} not measured`];
  if (label !== undefined) lines.push(`  ${safeText(label.replace(/^survey: /, ""))}`);
  if (resourceSample !== undefined) lines.push(`  ${resourcesLineOf(survey, resourceSample)}`);
  // A page whose image weight changed between two loads keeps its first numbers, but is left out of the mean and the ranking.
  const varied = survey.filter(variesOf);
  const steady = ok.filter((p) => !variesOf(p));
  const numbers = steady.map((p) => p.page as NonNullable<PageResult["page"]>);
  lines.push(
    numbers.length === 0
      ? "  site: no page measured"
      : `  site (${numbers.length} ok, mean): image KB/view ${kbText(siteNumbers(numbers).meanImageBytes / 1024)} · exact ${pctText(siteNumbers(numbers).exactPct)} · exact + est. ${pctText(siteNumbers(numbers).exactEstPct)}${siteNumbers(numbers).estApprox === true ? APPROX_MARK : ""}`,
  );
  if (varied.length > 0) lines.push(...variesLinesOf(varied));
  const ranks = patternRanking(candidatesOf(steady, grouping.typeOf));
  if (ranks.length > 0) {
    const shown = Math.min(PATTERN_ROWS, ranks.length);
    lines.push(`  worst route types (mean exact KB/view per page, ${shown} of ${ranks.length} shown):`);
    for (const rank of ranks.slice(0, PATTERN_ROWS)) {
      lines.push(`    ${trim(rank.pattern, 22).padEnd(22)} ${String(rank.pages).padStart(3)} page(s)  ${kbText(rank.meanExactKB).padStart(6)} KB  worst ${trim(labelOf(rank.worst.url), 30)}`);
    }
  }
  return lines;
}

/** The resources line of the survey: how many pages captured them, and how many per route type (0: none in the survey). */
function resourcesLineOf(survey: PageResult[], resourceSample: number): string {
  if (resourceSample === 0) return "resources: none in the survey (--resource-sample 0); the deep pages have them";
  const on = survey.filter((p) => p.options?.resources === true).length;
  return `resources on ${on} of ${survey.length} pages (${resourceSample} per route type)`;
}

/** The lines of the pages that changed between two loads: the count, one example, and up to three of them. */
function variesLinesOf(varied: PageResult[]): string[] {
  const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  const describe = (page: PageResult) => {
    const mark = page.variesBetweenLoads as NonNullable<PageResult["variesBetweenLoads"]>;
    const image = mark.images[0] !== undefined ? `; an image that loads only sometimes: ${trim(mark.images[0], 60)}` : "";
    return `${trim(labelOf(page.url), 30)}: ${mb(mark.loads[0])} vs ${mb(mark.loads[1])}${image}`;
  };
  const first = describe(varied[0]);
  const lines = [`  ${varied.length} page(s) changed between two loads (e.g. ${first}): left out of the site mean`];
  for (const page of varied.slice(0, 3)) lines.push(`    ${describe(page)}`);
  return lines;
}

/** The full-scan pages, worst first by exact KB per view. */
function deepBlock(deep: PageResult[]): string[] {
  const ok = deep.filter((p) => p.status === "ok" && p.page !== undefined);
  const sorted = [...ok].sort((a, b) => exactOf(b) - exactOf(a) || a.url.localeCompare(b.url));
  const shown = Math.min(DEEP_ROWS, sorted.length);
  const failed = deep.filter((p) => p.status === "failed").length;
  const lines = [`deep: ${deep.length} page(s) full-scanned, ${ok.length} ok, ${failed} failed (${shown} of ${ok.length} shown, worst first)`];
  if (sorted.length === 0) return lines;
  lines.push(
    `  ${"page".padEnd(LABEL_WIDTH)} ${"KB/view".padStart(8)} ${"exact".padStart(7)} ${"exact+est".padStart(10)} ${"sharp KB".padStart(9)}`,
  );
  for (const page of sorted.slice(0, DEEP_ROWS)) {
    const n = page.page as NonNullable<PageResult["page"]>;
    lines.push(
      `  ${trim(labelOf(page.url), LABEL_WIDTH).padEnd(LABEL_WIDTH)} ${kbText(n.meanImageBytes / 1024).padStart(8)} ${pctText(n.exactPct).padStart(7)} ${(pctText(n.exactEstPct) + (n.estApprox === true ? APPROX_MARK : "")).padStart(10)} ${`+${n.sharpnessKB.toFixed(1)}${n.sharpnessApprox === true ? APPROX_MARK : ""}`.padStart(9)}`,
    );
  }
  if (sorted.slice(0, DEEP_ROWS).some((page) => (page.page as NonNullable<PageResult["page"]>).estApprox === true)) lines.push(`  ${APPROX_NOTE}`);
  return lines;
}


const exactOf = (page: PageResult): number => {
  const n = page.page as NonNullable<PageResult["page"]>;
  return (n.meanImageBytes * n.exactPct) / 100;
};

/** The deep pages with a `<video>`: one line each, the page's video totals (per view, per play, saveable est.). */
function videoBlock(all: PageResult[]): string[] {
  // A page whose videos show no KB (per view, per play, saveable) is left out; no page left means no block.
  const pages = all.filter((page) => videosHaveBytes(page.videos ?? []));
  if (pages.length === 0) return [];
  const shown = Math.min(DEEP_ROWS, pages.length);
  const lines = [`videos: ${pages.length} deep page(s) with <video> (${shown} of ${pages.length} shown)`];
  for (const page of pages.slice(0, DEEP_ROWS)) {
    lines.push(`  ${trim(labelOf(page.url), LABEL_WIDTH).padEnd(LABEL_WIDTH)}  ${videoTotalsLine(page.videos ?? []) ?? ""}`);
  }
  // The loaded-but-not-shown group: the videos the browser fetched that no viewport shows in full, largest first.
  const hidden = pages.flatMap((page) => (page.videos ?? []).filter((video) => video.hidden !== undefined).map((video) => ({ page, video })));
  const hiddenLine = hiddenVideoSummaryLine(hidden.map((h) => h.video));
  if (hiddenLine !== undefined) {
    lines.push(`  ${hiddenLine}`);
    const sizable = [...hidden].filter((h) => Math.round((h.video.hidden?.perViewBytes ?? 0) / 1024) > 0);
    const rows = sizable.sort((a, b) => (b.video.hidden?.perViewBytes ?? 0) - (a.video.hidden?.perViewBytes ?? 0)).slice(0, HIDDEN_VIDEO_ROWS);
    for (const row of rows) {
      const hiddenFix = row.video.hidden as NonNullable<VideoRecord["hidden"]>;
      const where = row.video.locator.file !== undefined ? `${row.video.locator.file}:${row.video.locator.line ?? 0}` : row.video.locator.selector;
      lines.push(`    ${JSON.stringify(safeText(where))}  hidden at ${hiddenFix.viewports.length} of ${hiddenFix.of}  ${kb(hiddenFix.perViewBytes)}/view  ${hiddenFix.action}`);
    }
    if (sizable.length > rows.length) lines.push(`    (+${sizable.length - rows.length} more: see imgtune hints)`);
  }
  return lines;
}

/** The loaded-but-not-shown video rows the summary lists per run. */
const HIDDEN_VIDEO_ROWS = 5;

/**
 * The call sites, LCP images first (the order the hints give), then by saving. A row that saves 0.0 KB is left out when some
 * row saves; with no saving at all, one line says so. `devRan` false (no --dev, nothing located): the rows drop the repeated
 * "not located: no source found" and one line under the block says how to locate them.
 */
function callSiteBlock(all: CallSite[], devRan?: boolean): string[] {
  if (all.length === 0) return ["call sites by saving per view: none (no deep page has a fix hint)"];
  const sites = all.filter((site) => (site.saved / 1024).toFixed(1) !== "0.0");
  if (sites.length === 0) return ["call sites: no saving found"];
  const shown = sites.slice(0, CALL_SITE_ROWS);
  const title = shown.some((site) => site.lcp === true) ? "call sites, LCP images first, then by saving per view" : "call sites by saving per view";
  const lines = [`${title} (top ${shown.length} of ${sites.length}):`];
  shown.forEach((site, index) => {
    const saved = `${(site.saved / 1024).toFixed(1)} KB`.padStart(9);
    const head = `  ${String(index + 1).padStart(2)}. ${saved}${site.lcp === true ? " LCP" : ""}`;
    const tail = `${site.count} img, ${site.pages} page(s)`;
    const where = callSiteWhere(site, devRan);
    lines.push(where === "" ? `${head}  ${tail}` : `${head}  ${where}  ${tail}`);
  });
  if (devRan === false && shown.some((site) => site.file === undefined)) {
    lines.push("no source files: re-run with --dev <your dev server origin> to find the file and line of each call site");
  }
  return lines;
}

/** The place of a call site row: its file:line, or (not located) its search hint, else its component or selector. */
function callSiteWhere(site: CallSite, devRan?: boolean): string {
  if (site.file !== undefined) return `${trim(`${site.file}:${site.line ?? 0}`, 52)}${site.component !== undefined ? ` (${trim(site.component, 20)})` : ""}`;
  if (devRan === false) {
    if (site.reason?.startsWith("search ") === true) return trim(site.reason, 60);
    const label = site.component ?? site.selector;
    return label === undefined ? "" : trim(label, 60);
  }
  return `not located: ${trim(site.reason ?? "no source found", 60)}`;
}

/** A titled list: the count in the title, and only the first `limit` rows. */
function listBlock(title: string, rows: string[], limit: number): string[] {
  const head = rows.length > limit ? `${title} (${rows.length}, first ${limit} shown):` : `${title}:`;
  return [head, ...rows.slice(0, limit).map((row) => `  ${trim(row, 150)}`)];
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading: a run directory (run.json, survey/, deep/, located/, hints.json) or a list of scan files
// ---------------------------------------------------------------------------------------------------------------------

/** The page JSON files of a folder: the ones that hold a scan result (a url and an image list). */
export async function readPages(dir: string): Promise<PageResult[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".json") && !name.endsWith(".located.json") && name !== "hints.json").sort();
  } catch {
    return [];
  }
  const pages: PageResult[] = [];
  for (const name of names) {
    const page = await readPageFile(join(dir, name));
    // A page without the completeness marker is an interrupted run's: its media results are not in yet (see remote.ts).
    if (page.complete === true) pages.push(page);
  }
  return pages;
}

/** A scan folder's pages for a comparison, and the pages that were not scanned: a failed, blocked or broken page (no image list). */
export interface RunPages {
  pages: PageResult[];
  failed: { url: string; status: string; error?: string }[];
}

/**
 * Reads a scan folder for the repeat comparison (scripts/repeat-diff.mjs). Unlike readPages, a page that is not "ok" (failed,
 * blocked, broken) is not an error: it is listed in `failed` with its status and left out of `pages`. A page without the
 * completeness marker is skipped, as readPages skips it.
 */
export async function readRunPages(dir: string): Promise<RunPages> {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json") && !name.endsWith(".located.json") && name !== "hints.json").sort();
  const out: RunPages = { pages: [], failed: [] };
  for (const name of names) {
    let parsed: Partial<PageResult> | null;
    try {
      parsed = JSON.parse(await readFile(join(dir, name), "utf8")) as Partial<PageResult> | null;
    } catch (err) {
      out.failed.push({ url: name, status: "unreadable", error: (err as Error).message });
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || parsed.complete !== true) continue;
    if (parsed.status !== "ok" || !Array.isArray(parsed.images)) {
      out.failed.push({ url: String(parsed.url ?? name), status: String(parsed.status ?? "unknown"), ...(parsed.error !== undefined ? { error: String(parsed.error).split("\n")[0] } : {}) });
      continue;
    }
    out.pages.push(parsed as PageResult);
  }
  return out;
}

async function readPageFile(file: string): Promise<PageResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    throw new Error(`cannot read ${safeText(file)} as a scan file: ${(err as Error).message}`);
  }
  const page = parsed as Partial<PageResult> | null;
  if (page === null || typeof page !== "object" || typeof page.url !== "string" || !Array.isArray(page.images)) {
    throw new Error(`${safeText(file)} is not a scan file (no url and image list)`);
  }
  return page as PageResult;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Reads the call sites of the pages' scan files (the grouped hints, worst first). */
async function callSitesOf(files: string[], cwd: string, qualities?: string): Promise<CallSite[]> {
  const argv = [...files, "--format", "json"];
  if (qualities !== undefined) argv.push("--qualities", qualities);
  const { output } = await hintsCommand(argv, cwd);
  return callSitesFromJson(output);
}

/** The call sites of the hints JSON (the `callSites` of `hints --format json`). */
export function callSitesFromJson(text: string): CallSite[] {
  const body = JSON.parse(text) as { callSites?: { saved: number; lcp?: boolean; file?: string | null; line?: number | null; component?: string[]; count: number; pages: string[]; hints?: { selector?: string; find?: { component: string; glob: string } }[] }[] };
  return (body.callSites ?? []).map((site) => {
    const out: CallSite = { saved: site.saved, count: site.count, pages: site.pages.length, lcp: site.lcp === true };
    if (typeof site.file === "string") {
      out.file = site.file;
      out.line = typeof site.line === "number" ? site.line : 0;
    } else {
      const find = site.hints?.[0]?.find;
      out.reason = find !== undefined ? `search ${find.component} in ${find.glob}` : "no source found";
      if (typeof site.hints?.[0]?.selector === "string") out.selector = site.hints[0].selector;
    }
    if (site.component?.[0] !== undefined) out.component = site.component[0];
    return out;
  });
}

/** The warnings the pages themselves carry: broken pages by kind, and pages that were not measured, by status. */
function pageWarnings(label: string, pages: PageResult[]): string[] {
  const warnings: string[] = [];
  const broken = pages.filter((p) => p.status === "broken" && p.broken !== undefined);
  const byKind = new Map<string, { reason: string; fix: string; n: number }>();
  for (const page of broken) {
    const info = page.broken as NonNullable<PageResult["broken"]>;
    const entry = byKind.get(info.kind);
    if (entry) entry.n++;
    else byKind.set(info.kind, { reason: info.reason, fix: info.fix, n: 1 });
  }
  for (const entry of byKind.values()) warnings.push(`${label}: ${entry.n} page(s) broken: ${entry.reason}`);
  const notMeasured = new Map<string, number>();
  for (const page of pages) {
    if (page.status === "ok" || page.status === "broken") continue;
    notMeasured.set(page.status, (notMeasured.get(page.status) ?? 0) + 1);
  }
  if (notMeasured.size > 0) {
    const detail = [...notMeasured].map(([status, n]) => `${n} ${status}`).join(", ");
    warnings.push(`${label}: not measured: ${detail}`);
  }
  const robotsIgnored = pages.filter((p) => p.robotsIgnored === true).length;
  if (robotsIgnored > 0) warnings.push(`${label}: ${robotsIgnored} page(s) scanned past robots.txt (--ignore-robots)`);
  return warnings;
}

/** The located pages' gaps: flagged images with no file:line, by the page's locate summary. */
async function locateWarnings(dir: string): Promise<string[]> {
  const warnings: string[] = [];
  let names: string[];
  try {
    names = (await readdir(join(dir, "located"))).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return warnings;
  }
  for (const name of names) {
    const page = await readPageFile(join(dir, "located", name));
    const locate = page.locate;
    if (locate === undefined || locate.notJoined === 0) continue;
    const reasons = Object.entries(locate.reasons).map(([code, n]) => `${n} ${code}`).join(", ");
    warnings.push(`located ${labelOf(page.url)}: ${locate.notJoined} of ${locate.flagged} flagged image(s) not located (${reasons})`);
  }
  return warnings;
}

/** `imgtune summary <dir|scan files...> [--qualities list]`: the arguments after `summary`. */
export async function summaryCommand(argv: string[], cwd: string): Promise<{ output: string; exitCode: number }> {
  let qualities: string | undefined;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--qualities") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("--qualities needs a list, e.g. 75,85,100");
      qualities = value;
      i++;
    } else if (argv[i].startsWith("--")) {
      throw new Error(`Unknown option ${safeText(argv[i])} (usage: imgtune summary <run dir | scan.json ...> [--qualities list])`);
    } else {
      paths.push(argv[i]);
    }
  }
  if (paths.length === 0) throw new Error("usage: imgtune summary <run dir | scan.json ...> [--qualities list]");
  const first = resolve(cwd, paths[0]);
  const isDir = paths.length === 1 && (await stat(first).then((s) => s.isDirectory(), () => false));
  if (isDir && (await exists(join(first, "run.json")))) {
    // The exit code is the run's own (its manifest), so a summary and the run that wrote it agree.
    const { input, exitCode } = await runDirInput(first, cwd);
    return { output: renderSummary(input), exitCode };
  }
  let files = paths.map((p) => resolve(cwd, p));
  if (isDir) {
    files = (await readdir(first)).filter((n) => n.endsWith(".json") && n !== "hints.json").sort().map((n) => join(first, n));
    if (files.length === 0) throw new Error(`${safeText(paths[0])} has no scan files and no run.json`);
  }
  return { output: renderSummary(await scanFilesInput(files, cwd, qualities)), exitCode: 0 };
}

async function runDirInput(dir: string, cwd: string): Promise<{ input: SummaryInput; exitCode: number }> {
  const manifestFile = join(dir, "run.json");
  const manifest = parseManifest(await readFile(manifestFile, "utf8"), manifestFile);
  const survey = (await exists(join(dir, "survey"))) ? await readPages(join(dir, "survey")) : undefined;
  const deep = (await exists(join(dir, "deep"))) ? await readPages(join(dir, "deep")) : [];
  const routeMap = manifest.options.routeMap !== undefined ? parseRouteMap(await readFile(resolve(cwd, manifest.options.routeMap), "utf8")) : [];
  const routes = survey !== undefined ? groupRoutes(survey.map((p) => p.url), { routeMap }) : undefined;
  const warnings: string[] = [];
  if (survey !== undefined) warnings.push(...pageWarnings("survey", survey));
  warnings.push(...pageWarnings("deep", deep));
  warnings.push(...(await locateWarnings(dir)));
  warnings.push(...(manifest.warnings ?? []));
  // Every value in a printed command is quoted (shellWord): an agent pastes these lines.
  const qualities = manifest.options.qualities !== undefined ? ` --qualities ${shellWord(manifest.options.qualities.join(","))}` : "";
  const next: string[] = [];
  if (manifest.stop != null) {
    next.push(`after the fix, run again: imgtune run --urls-from ${shellWord(showPath(join(dir, manifest.urls.file), cwd))} --out <new dir>`);
  } else if (deep.some((p) => p.status === "ok")) {
    const located = (await exists(join(dir, "located"))) && (await readdir(join(dir, "located"))).some((n) => n.endsWith(".json"));
    if (located) {
      next.push(`imgtune hints ${shellWord(showPath(join(dir, "located"), cwd))}/*.json --limit 10${qualities}`);
    } else {
      // The worst deep page, the one the table shows first (scan order is not the worst order).
      const worst = [...deep.filter((p) => p.status === "ok" && p.page !== undefined)].sort((a, b) => exactOf(b) - exactOf(a))[0];
      next.push(`locate: imgtune scan <dev-url> --locate-only --from ${shellWord(showPath(join(dir, "deep", pageFileName(new URL(worst.url))), cwd))}`);
      next.push(`imgtune hints ${shellWord(showPath(join(dir, "deep"), cwd))}/*.json --limit 10${qualities}`);
    }
  }
  const hintsFile = join(dir, "hints.json");
  const callSites = (await exists(hintsFile)) ? callSitesFromJson(await readFile(hintsFile, "utf8")) : undefined;
  const input: SummaryInput = {
    heading: `imgtune run: ${manifest.urls.count} URL(s), ${manifest.urls.types} route type(s), exit ${manifest.exitCode}`,
    out: showPath(dir, cwd),
    timings: manifest.phases.map((p) => ({ name: p.name, seconds: p.seconds })),
    surveyLabel: survey !== undefined ? surveyLabelOf(survey) : undefined,
    survey,
    resourceSample: manifest.options.resourceSample,
    routes,
    deep,
    callSites,
    devRan: manifest.options.dev !== undefined,
    stop: manifest.stop ?? undefined,
    warnings,
    next,
  };
  return { input, exitCode: manifest.exitCode };
}

async function scanFilesInput(files: string[], cwd: string, qualities?: string): Promise<SummaryInput> {
  const pages: PageResult[] = [];
  for (const file of files) pages.push(await readPageFile(resolve(cwd, file)));
  const callSites = await callSitesOf(files, cwd, qualities);
  const next = [
    `imgtune hints ${files.map((f) => shellWord(showPath(f, cwd))).join(" ")} --limit 10${qualities ? ` --qualities ${shellWord(qualities)}` : ""}`,
  ];
  return {
    heading: `imgtune summary: ${pages.length} scan file(s)`,
    timings: [],
    surveyLabel: surveyLabelOf(pages),
    deep: pages,
    callSites,
    warnings: pageWarnings("scan", pages),
    next,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The manifest: run.json is read back from disk, so every field the summary prints or quotes is checked first
// ---------------------------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

function bad(file: string, field: string, why: string): never {
  throw new Error(`${safeText(file)} is not a valid run manifest: ${field} ${why}`);
}

function objectOf(value: unknown, file: string, field: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) bad(file, field, "must be an object");
  return value as Json;
}

function integerOf(value: unknown, file: string, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    bad(file, field, `must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function numberOf(value: unknown, file: string, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) bad(file, field, "must be a number of at least 0");
  return value;
}

function stringOf(value: unknown, file: string, field: string): string {
  if (typeof value !== "string") bad(file, field, "must be a string");
  return value;
}

/**
 * Parses and checks a run.json. A field the summary prints or puts in a command is checked here: qualities are whole numbers,
 * urls.file and report are plain names in the run directory (no path, no `..`), counts and exitCode are numbers, phase names are
 * known, mode is one of the run modes, and each deepLeftOut entry has a type, a page count, a size and a known reason.
 * Anything else is an error that names the field, so nothing unchecked reaches the terminal or a pasted command.
 */
export function parseManifest(text: string, file: string): RunManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${safeText(file)} is not JSON`);
  }
  const root = objectOf(parsed, file, "the file");
  if (root.tool !== "imgtune") bad(file, "tool", 'must be "imgtune"');
  const urls = objectOf(root.urls, file, "urls");
  const fileName = stringOf(urls.file, file, "urls.file");
  if (!PLAIN_NAME.test(fileName) || fileName.includes("..")) bad(file, "urls.file", "must be a plain file name in the run directory");
  integerOf(urls.count, file, "urls.count", 0, MAX_COUNT);
  integerOf(urls.types, file, "urls.types", 0, MAX_COUNT);
  const options = objectOf(root.options, file, "options");
  if (options.qualities !== undefined) {
    if (!Array.isArray(options.qualities) || options.qualities.length === 0) bad(file, "options.qualities", "must be a list of whole numbers");
    for (const quality of options.qualities) integerOf(quality, file, "options.qualities", 1, 100);
  }
  integerOf(root.exitCode, file, "exitCode", 0, 255);
  if (!Array.isArray(root.phases)) bad(file, "phases", "must be a list");
  for (const phase of root.phases) {
    const entry = objectOf(phase, file, "phases[]");
    if (!(PHASE_NAMES as readonly unknown[]).includes(entry.name)) bad(file, "phases[].name", `must be one of ${PHASE_NAMES.join(", ")}`);
    numberOf(entry.seconds, file, "phases[].seconds");
    for (const key of ["pages", "ok", "broken", "failed", "exitCode"]) if (entry[key] !== undefined) numberOf(entry[key], file, `phases[].${key}`);
  }
  if (root.deepRetries !== undefined) {
    if (!Array.isArray(root.deepRetries)) bad(file, "deepRetries", "must be a list");
    for (const retry of root.deepRetries) {
      const entry = objectOf(retry, file, "deepRetries[]");
      stringOf(entry.type, file, "deepRetries[].type");
      stringOf(entry.failed, file, "deepRetries[].failed");
      stringOf(entry.replacement, file, "deepRetries[].replacement");
    }
  }
  if (root.stop !== null && root.stop !== undefined) {
    const stop = objectOf(root.stop, file, "stop");
    stringOf(stop.phase, file, "stop.phase");
    stringOf(stop.reason, file, "stop.reason");
    stringOf(stop.fix, file, "stop.fix");
  }
  if (root.warnings !== undefined) {
    if (!Array.isArray(root.warnings)) bad(file, "warnings", "must be a list of strings");
    for (const warning of root.warnings) stringOf(warning, file, "warnings[]");
  }
  if (root.mode !== undefined && !(RUN_MODES as readonly unknown[]).includes(root.mode)) bad(file, "mode", 'must be "run", "check" or "audit"');
  if (root.site !== undefined) stringOf(root.site, file, "site");
  if (root.report !== undefined) {
    const report = stringOf(root.report, file, "report");
    if (!PLAIN_NAME.test(report) || report.includes("..")) bad(file, "report", "must be a plain file name in the run directory");
  }
  if (!Array.isArray(root.deepLeftOut)) bad(file, "deepLeftOut", "must be a list");
  for (const left of root.deepLeftOut) {
    const entry = objectOf(left, file, "deepLeftOut[]");
    stringOf(entry.type, file, "deepLeftOut[].type");
    integerOf(entry.pages, file, "deepLeftOut[].pages", 0, MAX_COUNT);
    numberOf(entry.typeKbPerView, file, "deepLeftOut[].typeKbPerView");
    if (entry.reason !== "cap" && entry.reason !== "no-images") bad(file, "deepLeftOut[].reason", 'must be "cap" or "no-images"');
  }
  return root as unknown as RunManifest;
}

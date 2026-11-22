// `imgtune pages`: the page pick of a diff check, printed, with no scan. The arguments are those of `check` (a target or
// --urls-from, and --since or --changed-files, with the other diff flags); --format text|json chooses the output. It shows the
// pages with their reasons, the site-wide files, the unmapped files and the capped pages, and exits 0.
import { DEFAULT_CHECK_SAMPLE, parseCheckFlags, resolveCheckUrls, routeMapOf } from "../check.js";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { safeText } from "../text.js";
import { UsageError } from "../usage-error.js";
import { agentUrlsOf, planDiff } from "./run.js";

/** Splits `--format` from the rest of the arguments (check's parser does not know it). */
export function splitFormat(argv: string[]): { format: "text" | "json"; rest: string[] } {
  const rest: string[] = [];
  let format: "text" | "json" = "text";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--format") {
      const value = argv[i + 1];
      if (value !== "text" && value !== "json") throw new Error(`--format needs text or json, not ${safeText(value ?? "")}`);
      format = value;
      i++;
    } else rest.push(argv[i]);
  }
  return { format, rest };
}

/** The pick as printed: the pages with their reasons, then the site-wide, unmapped and capped entries. */
export interface PagesOutput {
  pages: { url: string; reasons: string[] }[];
  siteWide: { file: string; reason: string }[];
  unmapped: { file: string; why: string }[];
  capped: { url: string; reasons: string[] }[];
  sample?: { sampled: number; listed: number };
}

/** The URL sources pages accepts, named in its usage error. */
const PAGES_SOURCE_MESSAGE =
  "pages needs a URL source: <origin | sitemap-url | page-url> or --urls-from <file|sitemap-url> (the same sources as check)";

/** `imgtune pages`: the arguments after `pages`. Prints the pick and returns the exit code (0). */
export async function pagesCommand(argv: string[], cwd: string, progress: (message: string) => void = () => {}): Promise<{ output: string; exitCode: number }> {
  const { format, rest } = splitFormat(argv);
  const args = parseCheckFlags(rest);
  if (args.target === undefined && args.urlsFrom === undefined) throw new UsageError(PAGES_SOURCE_MESSAGE);
  if (args.target !== undefined && args.urlsFrom !== undefined) throw new UsageError("pages takes a URL or --urls-from, not both");
  if (args.diff === undefined) throw new UsageError("pages needs --since <ref> or --changed-files <file|->");
  const source = await resolveCheckUrls(args, cwd, progress);
  const urls = [...new Set(source.urls)];
  const plan = await planDiff({
    cwd,
    options: args.diff,
    urls,
    agent: args.urlsFrom !== undefined ? await agentUrlsOf(args.urlsFrom, cwd) : [],
    samplePerPattern: args.samplePerPattern ?? DEFAULT_CHECK_SAMPLE,
    routeMap: await routeMapOf(args.routeMap, cwd),
    log: () => {},
  });
  const result: PagesOutput = {
    pages: plan.pick.pages,
    siteWide: plan.pick.siteWide,
    unmapped: plan.pick.unmapped,
    capped: plan.pick.capped,
    sample: plan.sample,
  };
  if (format === "json") return { output: `${JSON.stringify(result, null, 2)}\n`, exitCode: 0 };
  return { output: textOf(result, plan.changed.length), exitCode: 0 };
}

/** The terminal text of the pick. */
export function textOf(result: PagesOutput, changedCount: number): string {
  const lines = [`pages: ${result.pages.length} picked from ${changedCount} changed file(s)`];
  for (const page of result.pages) lines.push(`  ${safeText(page.url, 300)}  ${page.reasons.map((r) => safeText(r, 200)).join("; ")}`);
  for (const s of result.siteWide) lines.push(`site-wide: ${safeText(s.file, 200)} (${safeText(s.reason, 200)}): ${result.sample !== undefined ? "the pages below are the sample" : "the whole list is checked by sample"}`);
  for (const u of result.unmapped) lines.push(`unmapped: ${safeText(u.file, 200)} (${u.why})`);
  for (const c of result.capped) lines.push(`capped (over --max-pages): ${safeText(c.url, 300)}`);
  return `${lines.join("\n")}\n`;
}

/**
 * `imgtune hints --diff <run dir>`: the added, grew and touched hints of a diff check (its diff-hints.txt). Prints the lines
 * for an agent to apply; the other findings are in run.json.
 */
export async function hintsDiffCommand(argv: string[], cwd: string): Promise<{ output: string; exitCode: number }> {
  const dir = argv.find((a) => !a.startsWith("--"));
  if (dir === undefined) throw new Error("usage: imgtune hints --diff <check or audit run dir>");
  let text: string;
  try {
    text = await readFile(join(resolve(cwd, dir), "diff-hints.txt"), "utf8");
  } catch {
    throw new Error(`${safeText(dir)} has no diff: run check with --since or --changed-files into it`);
  }
  return { output: text, exitCode: 0 };
}

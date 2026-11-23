// The diff check's result and how it is shown (result.ts): the summary numbers, the headline line, the terminal text, the
// Markdown for the report and the PR comment (touched findings in a collapsed block there), the JSON object, the
// --fail-on-added gate, and the lines of `hints --diff`. Page text goes through safeText or mdText (see text.ts).
import { mdCode, mdText, safeText } from "../text.js";
import type { Classified, DiffClass } from "./classify.js";
import type { DiffItem } from "./classify.js";

/** One run's diff: the base and head named, the pick, the classified findings, and what was not mapped or capped. */
export interface DiffRun {
  /** The base: "base-scan <dir>", "base-url <origin>", or "none". */
  base: string;
  /** The head: the site or list the run checked. */
  head: string;
  /** The git ref (--since), or null for --changed-files. */
  since: string | null;
  /** Each picked page with its reasons, in URL order. */
  pages: { url: string; reasons: string[] }[];
  /** Every classified finding, head findings first, then the gone base findings. */
  findings: Classified[];
  unmapped: { file: string; why: string }[];
  capped: { url: string; reasons: string[] }[];
  siteWide: { file: string; reason: string }[];
  /** True when no base was given: only touched and untouched are classed. */
  noBase: boolean;
  /** The site-wide sample whose pages are diffed: how many URLs it holds, of how many listed. */
  sample?: { sampled: number; listed: number };
}

/** The numbers of the headline and the gate. Sizes are KB per view. */
export interface DiffSummary {
  pages: number;
  added: number;
  grew: number;
  fixed: number;
  touched: number;
  untouched: number;
  failed: number;
  /** The added and grew bytes per view, summed over the pages (KB). */
  addedKB: number;
  /** The fixed bytes per view, summed (KB). */
  fixedKB: number;
}

const kb = (bytes: number): string => (bytes / 1024).toFixed(1);

/** The longest PR comment the action posts, in characters (GitHub's comment limit is 65536). */
export const COMMENT_CHARS = 60_000;

/**
 * The Markdown of a PR comment: the lines joined, cut at the last line that fits COMMENT_CHARS, with a note that the rest is in
 * the run folder. Text that fits is returned as it is.
 */
export function commentText(text: string, limit = COMMENT_CHARS): string {
  if (text.length <= limit) return text;
  const cut = text.lastIndexOf("\n", limit - 200);
  return `${text.slice(0, cut > 0 ? cut : limit - 200)}\n\nThe rest is in the run folder (report.md, run.json).\n`;
}

/** The numbers of a run. A finding's delta is bytes per view (or a saving) in bytes. */
export function summaryOf(run: DiffRun): DiffSummary {
  const count = (cls: DiffClass) => run.findings.filter((f) => f.class === cls).length;
  const sum = (cls: DiffClass, sign: 1 | -1) => run.findings.filter((f) => f.class === cls).reduce((total, f) => total + sign * f.delta, 0);
  return {
    pages: run.pages.length,
    added: count("added"),
    grew: count("grew"),
    fixed: count("fixed"),
    touched: count("touched"),
    untouched: count("untouched"),
    failed: count("failed"),
    addedKB: (sum("added", 1) + sum("grew", 1)) / 1024,
    fixedKB: -sum("fixed", 1) / 1024,
  };
}

/** The first line of the report and the PR comment. */
export function headlineOf(summary: DiffSummary): string {
  return `This change: +${summary.addedKB.toFixed(1)} KB per view on ${summary.pages} pages (added ${summary.added}, grew ${summary.grew}), fixed ${summary.fixedKB.toFixed(1)} KB`;
}

/**
 * The line that counts the drift-prone changes ignored (see drift.ts): "N drift-prone resource changes ignored: dev-server 12,
 * third-party 2". Undefined when none was ignored (or the filter is off). Reasons with more changes come first.
 */
export function driftLineOf(run: DiffRun): string | undefined {
  const counts = new Map<string, number>();
  for (const f of run.findings) if (f.drift !== undefined) counts.set(f.drift, (counts.get(f.drift) ?? 0) + 1);
  if (counts.size === 0) return undefined;
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const parts = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([reason, n]) => `${reason} ${n}`);
  return `${total} drift-prone resource ${total === 1 ? "change" : "changes"} ignored: ${parts.join(", ")}`;
}

/** The gate of --fail-on-added: true when the added and grew bytes per view are over the limit (KB). */
export function overAddedLimit(summary: DiffSummary, limitKB: number | undefined): boolean {
  return limitKB !== undefined && summary.addedKB > limitKB;
}

/** A finding as the JSON carries it: its item without the rendered lines. */
function jsonItem(item: DiffItem): Omit<DiffItem, "detail"> {
  const { detail: _detail, ...rest } = item;
  return rest;
}

/** The JSON object of a run (`diff` in run.json and in the output). */
export type DiffJson = ReturnType<typeof diffJson>;

export function diffJson(run: DiffRun): {
  base: string;
  head: string;
  since: string | null;
  pages: { url: string; reasons: string[] }[];
  findings: { class: DiffClass; delta: number; drift?: string; item: Omit<DiffItem, "detail"> }[];
  unmapped: { file: string; why: string }[];
  capped: { url: string; reasons: string[] }[];
  siteWide: { file: string; reason: string }[];
  sample?: { sampled: number; listed: number };
} {
  return {
    base: run.base,
    head: run.head,
    since: run.since,
    pages: run.pages,
    findings: run.findings.map((f) => ({ class: f.class, delta: f.delta, ...(f.drift !== undefined ? { drift: f.drift } : {}), item: jsonItem(f.item) })),
    unmapped: run.unmapped,
    capped: run.capped,
    siteWide: run.siteWide,
    ...(run.sample !== undefined ? { sample: run.sample } : {}),
  };
}

/** The findings of one class, largest change first (fixed: largest fix first), then by page and key. */
function ofClass(run: DiffRun, cls: DiffClass): Classified[] {
  return run.findings
    .filter((f) => f.class === cls)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.item.page.localeCompare(b.item.page) || a.item.key.localeCompare(b.item.key));
}

/**
 * The lines of a run, for the terminal (mode "text") or a Markdown report and PR comment (mode "markdown"). The headline is
 * first; then added, grew, fixed and touched with their hint lines; then the untouched count, the site-wide files, the
 * unmapped files and the capped pages. In markdown, touched findings sit in a collapsed block.
 */
export function diffLines(run: DiffRun, mode: "text" | "markdown"): string[] {
  const esc = mode === "markdown" ? mdText : (text: string) => safeText(text, 300);
  const code = mode === "markdown" ? mdCode : (text: string) => safeText(text, 300);
  const summary = summaryOf(run);
  // The headline is our own text (numbers only), so it is not escaped: the colon stays a colon in the Markdown.
  const out: string[] = [mode === "markdown" ? `## ${headlineOf(summary)}` : headlineOf(summary)];
  out.push(`base: ${esc(run.base)}${run.noBase ? " (touched and untouched only: no base to compare with)" : ""}`);
  const drift = driftLineOf(run);
  if (drift !== undefined) out.push(drift);
  const findingLines = (f: Classified): string[] => {
    const size = `${f.delta >= 0 ? "+" : ""}${kb(f.delta)} KB/view`;
    if (f.item.detail !== undefined && f.item.detail.length > 0) {
      return [`- ${size} ${code(f.item.key)} on ${code(f.item.page)}`, ...f.item.detail.map((line) => `  ${esc(line)}`)];
    }
    const file = f.item.file !== undefined ? ` at ${code(f.item.file)}${f.item.line !== undefined ? `:${f.item.line}` : ""}` : "";
    return [`- ${size} ${code(f.item.key)} on ${code(f.item.page)}${file}`];
  };
  const section = (title: string, rows: Classified[]): string[] => (rows.length === 0 ? [] : [``, `${title} (${rows.length}):`, ...rows.flatMap(findingLines)]);
  out.push(...section("Added", ofClass(run, "added")));
  out.push(...section("Grew", ofClass(run, "grew")));
  out.push(...section("Fixed", ofClass(run, "fixed")));
  out.push(...section("Failed (a page that failed in the head: not counted as fixed)", ofClass(run, "failed")));
  const touched = ofClass(run, "touched");
  if (touched.length > 0) {
    if (mode === "markdown") {
      out.push("", "<details>", `<summary>In code you touched (fix while you're here): ${touched.length}</summary>`, "", ...touched.flatMap(findingLines), "", "</details>");
    } else {
      out.push("", `Touched, in code this change edits (fix while you're here) (${touched.length}):`, ...touched.flatMap(findingLines));
    }
  }
  if (summary.untouched > 0) out.push("", `${summary.untouched} untouched finding(s), not listed.`);
  if (run.siteWide.length > 0) {
    const title = run.sample !== undefined ? `Site-wide (the pages are a sample: ${run.sample.sampled} of ${run.sample.listed} URL(s)):` : "Site-wide (the whole URL list was checked by sample):";
    out.push("", title, ...run.siteWide.map((s) => `- ${code(s.file)}: ${esc(s.reason)}`));
  }
  if (run.unmapped.length > 0) out.push("", "Changed, not mapped to a page:", ...run.unmapped.map((u) => `- ${code(u.file)}: ${esc(u.why)}`));
  if (run.capped.length > 0) {
    out.push("", `Over --max-pages (not scanned): ${run.capped.length}`, ...run.capped.map((c) => `- ${code(c.url)}`));
  }
  return out;
}

/** The lines of `hints --diff`: the added, grew and touched findings only, for an agent to apply. */
export function diffHintLines(run: DiffRun): string[] {
  const rows = [...ofClass(run, "added"), ...ofClass(run, "grew"), ...ofClass(run, "touched")];
  return rows.flatMap((f) => {
    const head = `${f.class}: ${f.delta >= 0 ? "+" : ""}${kb(f.delta)} KB/view ${safeText(f.item.key, 200)} on ${safeText(f.item.page, 200)}`;
    return [head, ...(f.item.detail ?? []).map((line) => `  ${safeText(line, 300)}`)];
  });
}

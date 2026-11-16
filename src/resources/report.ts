// Rendering of the resource findings: the text lines of a page (scan, check), the totals line, and the rows of the hints
// JSON. The findings are already sorted by savedBytes (phase.ts).
import type { ResourceFinding } from "./types.js";

/** Rows shown per page in the text output; the JSON has all of them. */
export const RESOURCE_TEXT_ROWS = 8;

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;
const kb1 = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

/**
 * A favicon (or apple-touch icon) is fetched once per site, on a first visit: its bytes and its saving are per first visit,
 * not per view. It is counted apart from the per-view savings, and its unit is never "/view".
 */
export const isOncePerSite = (finding: ResourceFinding): boolean => finding.kind === "favicon";

/**
 * The findings of a site with each favicon once: a favicon is fetched once per site, so the same URL on several pages is one
 * finding (the first one listed). Other findings are kept as they are.
 */
export function dedupeOncePerSite(findings: ResourceFinding[]): ResourceFinding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    if (!isOncePerSite(f)) return true;
    if (seen.has(f.url)) return false;
    seen.add(f.url);
    return true;
  });
}

/** A finding's saving as the text says it: "saves 14.7 KB per first visit" (once per site) or "saves 14 KB/view". */
export function savingOf(finding: ResourceFinding): string {
  return isOncePerSite(finding) ? `saves ${kb1(finding.savedBytes)} per first visit` : `saves ${kb(finding.savedBytes)}/view`;
}

/** A finding's saving smaller than this, for a kind that is weak for its cost, is a lead (see labelFinding in phase.ts). */
export const LEAD_BYTES = 5 * 1024;

/**
 * The order and the totals of a finding: 0 a first-party saving (the headline), 1 a third-party saving (ask the vendor),
 * 2 a lead (a small saving of a weak-for-cost kind), 3 informational (no saving). Sorting and totals both read this.
 */
export function findingTier(f: ResourceFinding): 0 | 1 | 2 | 3 {
  if (f.savedBytes <= 0) return 3;
  if (f.details?.lead === true) return 2;
  return f.details?.thirdParty === true ? 1 : 0;
}

/**
 * The totals of a page's findings: first-party savings (their count and bytes per view, marked when part of it is an
 * estimate), third-party savings apart, leads and informational findings counted apart. None of the rest adds to the
 * headline saving.
 */
export function resourceTotalsLine(findings: ResourceFinding[]): string | undefined {
  if (findings.length === 0) return undefined;
  const of = (tier: number): ResourceFinding[] => findings.filter((f) => findingTier(f) === tier);
  const first = of(0);
  const third = of(1);
  const leads = of(2);
  const informational = of(3).length;
  const sumOf = (list: ResourceFinding[]): number => list.reduce((sum, f) => sum + f.savedBytes, 0);
  const estimated = first.some((f) => f.estimate);
  // Favicons are per first visit (see isOncePerSite): summed apart, so no per-view total carries their bytes.
  const perView = first.filter((f) => !isOncePerSite(f));
  const perSite = dedupeOncePerSite(first.filter(isOncePerSite));
  let head: string;
  if (first.length > 0) {
    const viewPart = perView.length > 0 ? `saves ~${kb(sumOf(perView))}/view${estimated ? " (est. in part)" : ""}` : "";
    const sitePart = perSite.length > 0 ? `${viewPart ? ", " : ""}~${kb1(sumOf(perSite))} once per first visit (favicon)` : "";
    head = `resources: ${first.length} finding(s), ${viewPart}${sitePart}`;
  } else head = third.length > 0 || leads.length > 0 ? "resources: no first-party saving" : "resources: no saving";
  const thirdPart = third.length > 0 ? `; third-party ${third.length} finding(s) ~${kb(sumOf(third))}/view (ask the vendor)` : "";
  const leadPart = leads.length > 0 ? `; ${leads.length} lead(s) ~${kb(sumOf(leads))}/view (small)` : "";
  const info = informational > 0 ? `, ${informational} informational` : "";
  return `${head}${thirdPart}${leadPart}${info}, not in the image totals`;
}

/** The one line the Loading group links the no-srcset hints with (see resourceLinesOf). */
export const LOADING_SEE_ALSO = "see also: missing srcset on small slots";

/**
 * The rank of findings in a list that is cut to a few rows: LCP-path findings first (they save no bytes, but they are the
 * loading headline), then by bytes saved, then by id. Every list that is cut (the text, the PR comment, the summary) uses it.
 */
export function compareByRank(a: ResourceFinding, b: ResourceFinding): number {
  const lcp = (f: ResourceFinding): number => (f.details?.lcpPath === true ? 1 : 0);
  return lcp(b) - lcp(a) || b.savedBytes - a.savedBytes || a.id.localeCompare(b.id);
}

/**
 * Text lines for a page's resource findings: the totals, then one row per finding and its first fix line. The loading
 * findings (kind loading) follow under a Loading heading, LCP-path first. `srcsetHints`: the page has plain images with a
 * no-srcset hint, which the Loading group links with one line.
 */
export function resourceLinesOf(findings: ResourceFinding[], text: (value: string) => string, options: { srcsetHints?: boolean } = {}): string[] {
  const total = resourceTotalsLine(findings);
  if (total === undefined) return [];
  const lines = [`  ${total}`];
  const rows = findings.filter((f) => f.kind !== "loading");
  const loadingRows = findings.filter((f) => f.kind === "loading").sort(compareByRank);
  const rowLines = (finding: ResourceFinding, indent: string): void => {
    const saved = finding.savedBytes > 0 ? `  ${savingOf(finding)}${finding.estimate ? " (est.)" : ""}` : "";
    lines.push(`${indent}${finding.kind === "loading" ? "" : `${finding.kind}: `}${text(finding.title)}${saved}`);
    if (finding.fix[0] !== undefined) lines.push(`${indent}  fix: ${text(finding.fix[0])}`);
  };
  for (const finding of rows.slice(0, RESOURCE_TEXT_ROWS)) rowLines(finding, "    ");
  if (rows.length > RESOURCE_TEXT_ROWS) lines.push(`    ... ${rows.length - RESOURCE_TEXT_ROWS} more in the JSON (resources)`);
  if (loadingRows.length > 0) {
    lines.push("  Loading");
    for (const finding of loadingRows.slice(0, RESOURCE_TEXT_ROWS)) rowLines(finding, "    ");
    if (loadingRows.length > RESOURCE_TEXT_ROWS) lines.push(`    ... ${loadingRows.length - RESOURCE_TEXT_ROWS} more in the JSON (resources)`);
    if (options.srcsetHints === true) lines.push(`    ${LOADING_SEE_ALSO}`);
  }
  return lines;
}

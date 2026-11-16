// The run-level part of the JS and CSS weight check: "never runs" and the unused-everywhere check compare every page of the
// run, so they run once after all pages (here), and their findings are merged into each page's resources. Also the text lines
// of the JavaScript and CSS section, and the merge of a page's resource findings with these.

import { EMBED_VENDORS, hostOfVendor } from "../embeds.js";
import { findingTier, resourceTotalsLine } from "../resources/report.js";
import type { ResourceFinding } from "../resources/types.js";
import { jsCssFindings, JS_TEXT_ROWS, type PageJsCss, type PageJsCssFindings } from "./findings.js";
import type { PageJsCssInput } from "./page-input.js";

/** Whether a finding is a JavaScript or CSS one (its own section in the text output). */
export const isJsCss = (finding: ResourceFinding): boolean => finding.kind === "js" || finding.kind === "css";

/**
 * The JavaScript and CSS lines that a loading finding of the page already claims: an embed-no-embed finding (the loader and
 * the vendor's frames, see loading.ts) and an unused preload of a script or stylesheet (its whole file). Those lines claim
 * nothing more: the loading line counts the file's bytes once.
 */
export function withoutLoadingClaims(existing: ResourceFinding[], added: ResourceFinding[]): ResourceFinding[] {
  const embeds = existing.filter((f) => f.details?.check === "embed-no-embed");
  const preloads = existing.filter((f) => f.details?.check === "unused-preload" && f.savedBytes > 0 && (f.details.as === "script" || f.details.as === "style"));
  if (embeds.length === 0 && preloads.length === 0) return added;
  return added.map((f) => {
    if (f.savedBytes === 0 || !isJsCss(f)) return f;
    if (preloads.some((p) => p.url === f.url)) return { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "preload" } };
    const embed = embeds.find((e) => {
      if (e.url === f.url) return true;
      const vendor = EMBED_VENDORS.find((v) => v.vendor === e.details?.vendor);
      return vendor !== undefined && hostOfVendor(f.url, vendor);
    });
    return embed === undefined ? f : { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "embed" } };
  });
}

/**
 * A page's resource findings with the JavaScript and CSS ones added, in the resource order (the tier, then the saving). A
 * JavaScript or CSS line never claims the bytes of an embed-no-embed finding (see withoutEmbedClaims).
 */
export function mergeResources(existing: ResourceFinding[], added: ResourceFinding[]): ResourceFinding[] {
  // A script that ran (its coverage shows used bytes) is not an unused preload of that file.
  const ran = new Set(added.filter((f) => isJsCss(f) && (f.details?.usedBytes as number | undefined ?? 0) > 0).map((f) => f.url));
  const kept = existing.map((f) =>
    f.kind === "loading" && f.details?.check === "unused-preload" && f.savedBytes > 0 && ran.has(f.url) ? { ...f, savedBytes: 0, details: { ...f.details, claimedBy: "executed" } } : f,
  );
  // A vendor row whose saving is 0 once the claims are counted is no finding: its files' own lines and loading lines hold the bytes.
  // The vendor table keeps its presence and weight (vendors.ts); the row is not in the findings, the hints or the totals.
  const merged = capClaimsPerFile([...kept, ...withoutLoadingClaims(kept, added)]).filter((f) => !(f.id.startsWith("js:vendor:") && f.savedBytes <= 0));
  return merged.sort((a, b) => findingTier(a) - findingTier(b) || b.savedBytes - a.savedBytes || a.id.localeCompare(b.id));
}

/** The priority of a claim on a file: a loading finding first, then the JavaScript and CSS lines, then the other kinds. */
const claimRank = (f: ResourceFinding): number => (f.kind === "loading" ? 0 : isJsCss(f) ? 1 : f.kind === "font" ? 2 : f.kind === "compression" ? 4 : 3);

/**
 * One claim per byte across the kinds: the claims on one file add up to at most the file's bytes. They are taken in priority
 * order (claimRank), each one capped at what the file has left; a claim cut to 0 keeps its finding with savedBytes 0.
 */
export function capClaimsPerFile(findings: ResourceFinding[]): ResourceFinding[] {
  const byUrl = new Map<string, ResourceFinding[]>();
  for (const f of findings) {
    if (f.url === undefined || f.savedBytes <= 0) continue;
    byUrl.set(f.url, [...(byUrl.get(f.url) ?? []), f]);
  }
  const capped = new Map<ResourceFinding, number>();
  for (const claims of byUrl.values()) {
    // Two claims of one kind on one URL are one file's own lines (the inline blocks of a page share its URL, and each
    // block is already sized to its share), so the cap is across kinds only.
    if (claims.length < 2 || new Set(claims.map((f) => f.kind)).size < 2) continue;
    const size = Math.max(...claims.map((f) => f.bytes));
    let left = size;
    for (const f of [...claims].sort((a, b) => claimRank(a) - claimRank(b) || b.savedBytes - a.savedBytes || a.id.localeCompare(b.id))) {
      const saved = Math.min(f.savedBytes, Math.max(0, left));
      left -= saved;
      if (saved < f.savedBytes) capped.set(f, saved);
    }
  }
  // A css, minify or inline js line cut by another line's claim is judged again on what it keeps: below the floor it is no
  // finding, and above it the title states the kept saving (a css title says its saving in KB; a minify title says the file's share).
  const out: ResourceFinding[] = [];
  for (const f of findings) {
    if (!capped.has(f)) {
      out.push(f);
      continue;
    }
    const saved = capped.get(f) ?? 0;
    const isBlock = f.kind === "css" || (f.kind === "js" && (f.id.includes(":minify:") || f.details?.inline === true));
    if (isBlock && (saved < TINY_SAVING_BYTES || saved < TINY_SAVING_SHARE * f.bytes)) continue;
    const title = f.title.replace(/\(\d+(?:\.\d)? KB of transfer\)/, `(${kibOf(saved)} of transfer)`);
    out.push({ ...f, savedBytes: saved, title });
  }
  return out;
}

/** The floor of a CSS or minify saving: under 1 KB, or under 5% of the file's transfer bytes, is no finding (see findings.ts). */
const TINY_SAVING_BYTES = 1024;
const TINY_SAVING_SHARE = 0.05;
const kibOf = (bytes: number): string => (bytes < 10 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${Math.round(bytes / 1024)} KB`);

/** The page inputs with their route types. The route type of a page is the run's grouping of its URL (routes.ts). */
export function withRouteTypes(inputs: PageJsCssInput[], routeTypeOf: (url: string) => string): PageJsCss[] {
  return inputs.map((input) => ({ ...input, routeType: routeTypeOf(input.pageUrl) }));
}

/**
 * The run-level pass: the findings of every page with a JS and CSS input, from all of the pages together. `locate` fills the
 * import locators of the findings (see locate-imports.ts) when the run has a project root; it is optional.
 */
export async function runJsCssFindings(
  inputs: PageJsCssInput[],
  routeTypeOf: (url: string) => string,
  locate?: (findings: ResourceFinding[]) => Promise<void>,
): Promise<Map<string, PageJsCssFindings>> {
  const pages = withRouteTypes(inputs, routeTypeOf);
  const perPage = await jsCssFindings(pages);
  const all = perPage.flatMap((p) => p.findings);
  if (locate !== undefined && all.length > 0) await locate(all);
  return new Map(perPage.map((p) => [p.pageUrl, p]));
}

/**
 * The JavaScript and CSS section of a page's text output: its heading, the totals, and the heaviest JS_TEXT_ROWS findings with
 * their first fix line. The JSON has all of them. Empty when the page has none.
 */
export function jsCssLinesOf(findings: ResourceFinding[], text: (value: string) => string): string[] {
  const rows = findings.filter(isJsCss);
  if (rows.length === 0) return [];
  const total = resourceTotalsLine(rows);
  const lines = ["  JavaScript and CSS", ...(total !== undefined ? [`  ${total}`] : [])];
  for (const finding of rows.slice(0, JS_TEXT_ROWS)) {
    const saved = finding.savedBytes > 0 ? `  saves ${(finding.savedBytes / 1024).toFixed(0)} KB/view${finding.estimate ? " (est.)" : ""}` : "";
    lines.push(`    ${finding.kind}: ${text(finding.title)}${saved}`);
    if (finding.fix[0] !== undefined) lines.push(`      fix: ${text(finding.fix[0])}`);
  }
  if (rows.length > JS_TEXT_ROWS) lines.push(`    ... ${rows.length - JS_TEXT_ROWS} more in the JSON (resources)`);
  return lines;
}

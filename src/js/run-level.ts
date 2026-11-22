// The run-level part of the JS and CSS weight check: "never runs" and the unused-everywhere check compare every page of the
// run, so they run once after all pages (here), and their findings are merged into each page's resources. Also the text lines
// of the JavaScript and CSS section, and the merge of a page's resource findings with these.

import { devServerFindings, isPrefetchFinding, PREFETCH_TEXT_ROWS, type ChunkInput, type ModuleName } from "./findings.js";
import { namesFor } from "./next-modules.js";
import { EMBED_VENDORS, hostOfVendor } from "../embeds.js";
import { findingTier, resourceTotalsLine } from "../resources/report.js";
import type { ResourceFinding } from "../resources/types.js";
import { capClaimsPerFile } from "../resources/claims.js";
import { jsCssFindings, JS_TEXT_ROWS, type PageJsCss, type PageJsCssFindings } from "./findings.js";
import type { PageJsCssInput } from "./page-input.js";

export { capClaimsPerFile };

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
export function mergeResources(existing: ResourceFinding[], added: ResourceFinding[], devServer = false): ResourceFinding[] {
  // A dev server page keeps no build-only saving: its minify lines (the JS ones are made here) and compression lines go (findings.ts).
  if (devServer) {
    existing = devServerFindings(existing);
    added = devServerFindings(added);
  }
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

/** The page inputs with their route types. The route type of a page is the run's grouping of its URL (routes.ts). */
export function withRouteTypes(inputs: PageJsCssInput[], routeTypeOf: (url: string) => string): PageJsCss[] {
  return inputs.map((input) => ({ ...input, routeType: routeTypeOf(input.pageUrl) }));
}

/** The names of the modules a build's manifests give, by module id (see next-modules.ts). */
export type ModuleNames = ReadonlyMap<string, ModuleName>;

/** A chunk with the names of its modules, when it has module ids and the build named some of them. */
function namedChunk(c: ChunkInput, names: ModuleNames): ChunkInput {
  if (c.moduleIds === undefined || c.hasMap) return c;
  const found = namesFor(c.moduleIds, names);
  return found === undefined ? c : { ...c, names: found };
}

/**
 * The run-level pass: the findings of every page with a JS and CSS input, from all of the pages together. `locate` fills the
 * import locators of the findings (see locate-imports.ts) when the run has a project root; it is optional. `moduleNames` names the
 * modules of the chunks that have no source map (from the project's build, see next-modules.ts); it is optional.
 */
export async function runJsCssFindings(
  inputs: PageJsCssInput[],
  routeTypeOf: (url: string) => string,
  locate?: (findings: ResourceFinding[]) => Promise<void>,
  moduleNames?: ModuleNames,
): Promise<Map<string, PageJsCssFindings>> {
  const routed = withRouteTypes(inputs, routeTypeOf);
  const pages = moduleNames === undefined || moduleNames.size === 0 ? routed : routed.map((page) => ({ ...page, chunks: page.chunks.map((c) => namedChunk(c, moduleNames)) }));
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
  const rows = findings.filter((f) => isJsCss(f) && !isPrefetchFinding(f));
  const prefetched = findings.filter(isPrefetchFinding);
  if (rows.length === 0 && prefetched.length === 0) return [];
  const lines = ["  JavaScript and CSS"];
  if (rows.length > 0) {
    const total = resourceTotalsLine(rows);
    if (total !== undefined) lines.push(`  ${total}`);
    for (const finding of rows.slice(0, JS_TEXT_ROWS)) {
      const saved = finding.savedBytes > 0 ? `  saves ${(finding.savedBytes / 1024).toFixed(0)} KB/view${finding.estimate ? " (est.)" : ""}` : "";
      lines.push(`    ${finding.kind}: ${text(finding.title)}${saved}`);
      if (finding.fix[0] !== undefined) lines.push(`      fix: ${text(finding.fix[0])}`);
      const modules = finding.details?.modules;
      if (Array.isArray(modules) && modules.length > 0) lines.push(`      contains: ${modules.map((m) => text(String(m))).join(", ")}`);
    }
    if (rows.length > JS_TEXT_ROWS) lines.push(`    ... ${rows.length - JS_TEXT_ROWS} more in the JSON (resources)`);
  }
  if (prefetched.length > 0) lines.push(...prefetchLinesOf(prefetched, text));
  return lines;
}

/** The one line that totals the prefetched route code of a list of findings (no saving: it is not in the totals). */
export function prefetchSummaryOf(prefetched: ResourceFinding[]): string {
  const bytes = prefetched.reduce((sum, f) => sum + f.bytes, 0);
  return `prefetched route code, not a saving: ${(bytes / 1024).toFixed(0)} KB in ${prefetched.length} file(s) (loaded for links, never run on this page)`;
}

/** The prefetch group of the text output: its total, its fix line, and the largest files. */
function prefetchLinesOf(prefetched: ResourceFinding[], text: (value: string) => string): string[] {
  const sorted = [...prefetched].sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id));
  const lines = [`  ${prefetchSummaryOf(sorted)}`];
  for (const finding of sorted.slice(0, PREFETCH_TEXT_ROWS)) lines.push(`    ${finding.kind}: ${text(finding.title)}`);
  if (sorted.length > PREFETCH_TEXT_ROWS) lines.push(`    ... ${sorted.length - PREFETCH_TEXT_ROWS} more in the JSON (resources)`);
  if (sorted[0]?.fix[0] !== undefined) lines.push(`    fix: ${text(sorted[0].fix[0])}`);
  return lines;
}

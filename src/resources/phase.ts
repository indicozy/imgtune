// The resource phase of a page: the analyzers run per page view (each viewport's records and page context), and their
// findings are deduped by id across the viewports (the largest bytes kept). Icons the page did not load (a declared icon
// link, or /favicon.ico when none is declared) are fetched here, under the run's third-party policy, so the favicon
// analyzer sees them the way a first visit would.
import type { Fetcher } from "../fetch.js";
import { count, measure } from "../timing.js";
import type { ResultCache } from "../result-cache.js";
import { isFirstParty, isThirdPartyBlocked, type ThirdPartyPolicy } from "../third-party.js";
import type { Viewport } from "../types.js";
import { newResourceRun, withResourceScope, type ResourceRun } from "./cache.js";
import { analyzersFor } from "./index.js";
import type { OptInCheck } from "../checks.js";
import { ICON_READ_MAX } from "./favicon.js";
import { completeFontFaces, fontFaceRulesOf, RESOURCE_BODY_MAX, type FontFaceRule } from "./capture.js";
import type { PageContextData } from "./capture.js";
import { findingTier, LEAD_BYTES } from "./report.js";
import { capClaimsPerFile } from "./claims.js";
import { firstPartyTitle } from "./compression.js";
import { DEV_SERVER_URL, devServerFindings } from "../js/findings.js";
import type { PageContext, ResourceAnalyzer, ResourceFinding, ResourceKind, ResourceRecord } from "./types.js";

/** The kinds that are weak for their cost: a small saving is a lead, not a headline (the spec: svg minify, lottie, favicon). */
const WEAK_KINDS: ReadonlySet<ResourceKind> = new Set<ResourceKind>(["svg", "lottie", "favicon"]);

/**
 * Labels a finding by where its bytes come from: a file on another registrable domain than the page is a third-party
 * finding (the vendor fixes it), and a small saving of a weak-for-cost kind is a lead. The title gets the prefix, the
 * details the flags. Applied once per finding, when it enters the page's findings.
 */
export function labelFinding(finding: ResourceFinding, pageUrl: string, late = false): ResourceFinding {
  const thirdParty = finding.url !== "" && !isFirstParty(pageUrl, finding.url);
  // A late third-party saving is a lead: the same tier and totals as a small weak-kind saving.
  const lead = (WEAK_KINDS.has(finding.kind) && finding.savedBytes > 0 && finding.savedBytes < LEAD_BYTES) || (late && thirdParty && finding.savedBytes > 0);
  const lateFirst = late && !thirdParty;
  if (!thirdParty && !lead && !lateFirst) return finding;
  const prefix = `${thirdParty ? "third-party (ask the vendor): " : ""}${lead ? "lead: " : ""}`;
  // A third-party file's minify line asks the vendor for its build: the page's own code is not what is unminified (val5 react-dev 8).
  const fix = thirdParty && finding.details?.minify === true ? finding.fix.map(vendorMinifyLine) : finding.fix;
  return {
    ...finding,
    title: `${prefix}${finding.title}`,
    fix,
    details: { ...finding.details, ...(thirdParty ? { thirdParty: true } : {}), ...(lead ? { lead: true } : {}), ...(lateFirst ? { late: true } : {}) },
  };
}

const ENABLE_MINIFY = "enable minification for ";
/** The action line of a third-party minify finding: the vendor serves the minified build (the line's file is the vendor's). */
function vendorMinifyLine(line: string): string {
  return line.startsWith(ENABLE_MINIFY) ? `ask the vendor to serve ${line.slice(ENABLE_MINIFY.length)} minified (a third-party file: no change in this repo)` : line;
}

/**
 * One saving per file where two resource lines claim the same bytes on different bases (val3 radix-website 7): an SVG's SVGO line
 * and its compression line. A compression finding is a group (per host and type, or per vendor) summed over its files, so the
 * file's own share is subtracted from the group and the other files' saving stays. A group left with nothing is dropped.
 */
export function oneSavingPerFile(findings: ResourceFinding[]): ResourceFinding[] {
  const svgUrls = new Set(findings.filter((f) => f.kind === "svg").map((f) => f.url));
  if (svgUrls.size === 0) return findings;
  // An uncompressed SVG is saved in raw bytes (its svg finding, basis "raw"). The compression line keeps the file, at the optimised
  // file's own size: raw after minus brotli after. The two savings then add up to the file's raw before minus its brotli after,
  // without overlap (val6 review 5). A compressed SVG (basis "served") has no compression line, so it is dropped from the group.
  const optimised = new Map<string, { url: string; bytes: number; brotli: number; saved: number }>();
  for (const f of findings) {
    if (f.kind !== "svg" || f.details?.basis !== "raw") continue;
    const rawAfter = Number(f.details.rawAfter);
    const brotliAfter = Number(f.details.brotliAfter);
    if (!Number.isFinite(rawAfter) || !Number.isFinite(brotliAfter)) continue;
    optimised.set(f.url, { url: f.url, bytes: rawAfter, brotli: brotliAfter, saved: rawAfter - brotliAfter });
  }
  const optimisedOf = new Set(optimised.values());
  const out: ResourceFinding[] = [];
  for (const f of findings) {
    const perFile = f.kind === "compression" ? (f.details?.perFile as { url: string; bytes: number; brotli: number; saved: number }[] | undefined) : undefined;
    if (perFile === undefined || !perFile.some((p) => svgUrls.has(p.url))) {
      out.push(f);
      continue;
    }
    const kept = perFile.flatMap((p) => {
      if (!svgUrls.has(p.url)) return [p];
      const raw = optimised.get(p.url);
      return raw !== undefined && raw.saved > 0 ? [raw] : [];
    });
    if (kept.length === 0) continue;
    const bytes = kept.reduce((sum, p) => sum + p.bytes, 0);
    const brotli = kept.reduce((sum, p) => sum + p.brotli, 0);
    const saved = kept.reduce((sum, p) => sum + p.saved, 0);
    if (saved <= 0) continue;
    const details = { ...f.details, perFile: kept, bytes, brotliBytes: brotli, files: kept.length, urls: kept.map((p) => p.url) };
    // The optimised SVGs count at their optimised size, not the served one (radix-website-rc8 2): the title and the expected line say so,
    // so the row does not read as the served 54 KB file it was copied from.
    const optimisedKept = kept.filter((p) => optimisedOf.has(p));
    const scope = optimisedKept.length === 0 ? "" : " (the optimised SVG at its optimised size, after the svg line)";
    const title = (f.details?.host !== undefined
      ? firstPartyTitle({ count: kept.length, contentType: String(f.details.contentType), host: String(f.details.host), bytes, brotli, saved })
      : f.title) + (scope === "" ? "" : `; ${scope.trim()}`);
    const fix = (f.fix ?? []).map((line) =>
      line.startsWith("expected: ") && optimisedKept.length > 0
        ? `expected: ${kbOf(brotli)} per view for these files (brotli 11), from ${kbOf(bytes)}${scope}`
        : line,
    );
    out.push({ ...f, url: kept[0].url, bytes, savedBytes: saved, title, fix, details: optimisedKept.length > 0 ? { ...details, optimisedUrls: optimisedKept.map((p) => p.url) } : details });
  }
  return out;
}

const kbOf = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

/** The order of a page's findings: by tier (see findingTier), then by bytes saved, then by id. */
export function sortFindings(findings: ResourceFinding[]): ResourceFinding[] {
  return findings.sort((a, b) => findingTier(a) - findingTier(b) || b.savedBytes - a.savedBytes || a.id.localeCompare(b.id));
}

/** One page view as the phase reads it: the viewport, the captured resources, the page context and the page's load time. */
export interface ResourceView {
  viewport: Viewport;
  resources?: ResourceRecord[];
  pageContext?: PageContextData;
  /** The page's load event, in epoch ms (see ResourceRecord.startedAt). Absent: no response is late. */
  loadedAt?: number;
}

/**
 * A response that starts more than this many ms after the page's load event is late: the scan's network-idle wait is not
 * recorded, so the window is fixed. A third-party late response is a lead (its saving is not claimed); a first-party one
 * keeps its claim and is marked details.late. A URL is late when every timed response of it starts late.
 */
export const LATE_AFTER_LOAD_MS = 2000;

/** The URLs whose every timed response, in every view, starts late (see LATE_AFTER_LOAD_MS). */
export function lateUrlsOf(views: ResourceView[]): Set<string> {
  const allLate = new Map<string, boolean>();
  for (const view of views) {
    if (view.loadedAt === undefined) continue;
    for (const r of view.resources ?? []) {
      if (r.startedAt === undefined) continue;
      const late = r.startedAt - view.loadedAt > LATE_AFTER_LOAD_MS;
      allLate.set(r.url, (allLate.get(r.url) ?? true) && late);
    }
  }
  return new Set([...allLate].filter(([, late]) => late).map(([url]) => url));
}

/**
 * A response the capture kept no body for (its read timed out) is fetched again only up to this size: a larger one is not worth
 * a second download in the phase; its analysis is left out, and its bytes are still counted from the response.
 */
export const REFETCH_MAX_BYTES = 1024 * 1024;

export interface ResourceDeps {
  cache?: ResultCache;
  fetcher: Fetcher;
  allowPrivate: boolean;
  thirdParty?: ThirdPartyPolicy;
  /** The opt-in checks of the run (--checks): see analyzersFor. Undefined: none. */
  checks?: ReadonlySet<OptInCheck>;
  /** The run's resource state (the memo of the heavy steps and the --resource-time budget). Undefined: a fresh one per page. */
  run?: ResourceRun;
}

const EMPTY_CONTEXT: PageContextData = { text: "", usedFonts: [], fontFaces: [], icons: [], audio: [], lottie: [], models: [] };

/** The image type of a body by its first bytes, or undefined when it is not a known image. */
export function sniffImageType(body: Buffer): string | undefined {
  if (body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "image/png";
  if (body.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return "image/x-icon";
  if (body[0] === 0xff && body[1] === 0xd8) return "image/jpeg";
  if (body.subarray(0, 4).toString("latin1") === "RIFF" && body.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (/<svg[\s>]/i.test(body.subarray(0, 4096).toString("utf8"))) return "image/svg+xml";
  return undefined;
}

/**
 * The icon URLs the phase fetches: the page's declared icon links (whatever their names; the capture reads only icons
 * named like favicons), or the site's /favicon.ico when none is declared. An icon whose body the capture kept is not
 * fetched again.
 */
function iconUrlsToFetch(view: ResourceView, pageUrl: string): string[] {
  const have = new Set((view.resources ?? []).filter((r) => r.body !== undefined).map((r) => r.url));
  const icons = view.pageContext?.icons ?? [];
  // A mask-icon (Safari's pinned tab) is not a favicon and is not fetched.
  const linked = icons.filter((icon) => !/mask-icon/i.test(icon.rel)).map((icon) => icon.href);
  // Browsers fetch /favicon.ico when the page links no favicon; an apple-touch-icon alone does not stop that (val6 review 7).
  const linksFavicon = icons.some((icon) => !/apple-touch|mask-icon/i.test(icon.rel));
  const urls = linksFavicon ? linked : [...linked, new URL("/favicon.ico", pageUrl).href];
  return [...new Set(urls)].filter((url) => !have.has(url) && /^https?:/i.test(url));
}

/** The findings of a page's views, from the analyzers the run's checks turn on (see analyzersFor). */
export function analyzeResources(views: ResourceView[], pageUrl: string, deps: ResourceDeps): Promise<ResourceFinding[]> {
  return runPhaseWith(analyzersFor(deps.checks), views, pageUrl, deps);
}

/** The phase over the given analyzers: the same merge for any list (the tests run one analyzer through it). */
export async function runPhaseWith(analyzers: ResourceAnalyzer[], views: ResourceView[], pageUrl: string, deps: ResourceDeps): Promise<ResourceFinding[]> {
  const run = deps.run ?? newResourceRun();
  const late = lateUrlsOf(views);
  return withResourceScope(deps.cache, async () => {
    // Icons are fetched once per run (a favicon is shared by the pages of a site), and the fetches of a view run at once.
    const fetchIcon = (url: string): Promise<Buffer | undefined> => {
      const key = `resources:icon:${url}`;
      let pending = run.memo.get(key) as Promise<Buffer | undefined> | undefined;
      if (pending === undefined) {
        pending = measure("resources icon fetch", () => deps.fetcher.get(url, { maxBytes: ICON_READ_MAX, allowPrivate: deps.allowPrivate })).catch(() => undefined);
        run.memo.set(key, pending);
      }
      return pending;
    };
    const byId = new Map<string, ResourceFinding>();
    // The viewports each finding was found in, by id: a finding marked perViewport "all" survives only when every view has it.
    const foundIn = new Map<string, Set<string>>();
    // A body the capture did not keep (Chromium gives none for a range response, or a read timed out) is fetched again when
    // an analyzer wants the response: once per URL, up to RESOURCE_BODY_MAX, and not when the third-party policy blocks it.
    const bodies = new Map<string, Promise<Buffer | undefined>>();
    const bodyOf = (url: string): Promise<Buffer | undefined> => {
      let pending = bodies.get(url);
      if (pending === undefined) {
        pending = measure("resources refetch body", () => deps.fetcher.get(url, { maxBytes: RESOURCE_BODY_MAX, allowPrivate: deps.allowPrivate })).catch(() => undefined);
        count("resources refetch bodies");
        bodies.set(url, pending);
      }
      return pending;
    };
    for (const view of views) {
      const records: ResourceRecord[] = [];
      for (const r of view.resources ?? []) {
        const needsBody = r.body === undefined && r.status >= 200 && r.status < 300 && r.bytes <= REFETCH_MAX_BYTES && analyzers.some((a) => a.needsBody !== false && a.wants(r));
        const blocked = deps.thirdParty !== undefined && isThirdPartyBlocked(deps.thirdParty, { pageUrl: r.pageUrl, requestUrl: r.url, resourceType: r.resourceType, subFrame: false });
        if (needsBody && !blocked) {
          const body = await bodyOf(r.url);
          if (body !== undefined) {
            records.push({ ...r, body, bytes: body.length });
            continue;
          }
        }
        records.push(r);
      }
      // The icons fetched here: the favicon analyzer takes them whatever their names (they are icons by the page's links).
      const fetchedIcons = new Set<ResourceRecord>();
      const iconUrls = iconUrlsToFetch(view, pageUrl).filter(
        (url) => deps.thirdParty === undefined || !isThirdPartyBlocked(deps.thirdParty, { pageUrl, requestUrl: url, resourceType: "image", subFrame: false }),
      );
      const iconBodies = await Promise.all(iconUrls.map((url) => fetchIcon(url)));
      for (const [i, url] of iconUrls.entries()) {
        const body = iconBodies[i];
        const type = body === undefined ? undefined : sniffImageType(body);
        if (body === undefined || type === undefined) continue;
        const record: ResourceRecord = {
          url,
          pageUrl,
          viewport: view.viewport.name,
          resourceType: "image",
          contentType: type,
          bytes: body.length,
          status: 200,
          thirdParty: !isFirstParty(pageUrl, url),
          body,
        };
        records.push(record);
        fetchedIcons.add(record);
      }
      // The @font-face rules of the stylesheets the page loaded, read from their captured text: the faces the CSSOM does not
      // show (cross-origin sheets) get their URL and unicode-range from them.
      const rules: FontFaceRule[] = records
        .filter((r) => r.contentType === "text/css" && r.body !== undefined)
        .flatMap((r) => fontFaceRulesOf((r.body as Buffer).toString("utf8"), r.url));
      const pageContext = view.pageContext ?? EMPTY_CONTEXT;
      const ctx: PageContext = {
        url: pageUrl,
        viewport: { name: view.viewport.name, width: view.viewport.width, height: view.viewport.height, dpr: view.viewport.dpr },
        ...EMPTY_CONTEXT,
        ...pageContext,
        fontFaces: completeFontFaces(pageContext.fontFaces ?? [], rules),
      };
      for (const analyzer of analyzers) {
        // A fetched icon was not a response of the page load: the phase's fetch decodes it and reports no transfer encoding,
        // so only the favicon analyzer takes it (the others would judge its encoding wrongly).
        const wanted = records.filter((r) =>
          fetchedIcons.has(r) ? analyzer.kind === "favicon" : analyzer.wants(r),
        );
        if (wanted.length === 0) continue;
        count(`resources ${analyzer.kind} records`, wanted.length);
        count(`resources ${analyzer.kind} bytes in`, wanted.reduce((sum, r) => sum + (r.body?.length ?? r.bytes), 0));
        let found: ResourceFinding[] = [];
        try {
          found = await measure(`resources ${analyzer.kind}`, () => analyzer.analyze(wanted, ctx));
        } catch {
          found = [];
        }
        for (const finding of found) {
          const prev = byId.get(finding.id);
          if (prev === undefined || finding.bytes > prev.bytes) byId.set(finding.id, labelFinding(finding, pageUrl, late.has(finding.url)));
          const seen = foundIn.get(finding.id) ?? new Set<string>();
          seen.add(view.viewport.name);
          foundIn.set(finding.id, seen);
        }
      }
    }
    // A finding about what a viewport shows (details.perViewport "all", e.g. an unused font face) is kept only when every
    // viewport reports it. Savings come first (first-party, then third-party, then leads), informational findings last.
    const devServer = views.some((v) => (v.resources ?? []).some((r) => DEV_SERVER_URL.test(r.url)));
    const deduped = oneSavingPerFile([...byId.values()]);
    const kept = (devServer ? devServerFindings(deduped) : deduped).filter((f) => f.details?.perViewport !== "all" || (foundIn.get(f.id)?.size ?? 0) === views.length);
    // One claim per byte across the kinds on a file (see claims.ts), so the page's total never counts a file's bytes twice.
    return sortFindings(capClaimsPerFile(kept));
  }, run);
}

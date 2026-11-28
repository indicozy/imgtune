import { describe, expect, it } from "vitest";
import { DEV_BUILD_NOTE, jsCssFindings, jsCssTextRows, type ChunkInput, type PageJsCss } from "../../src/js/findings.js";
import type { ModuleUnused } from "../../src/js/attribute.js";
import type { ResourceFinding, ResourceKind } from "../../src/resources/types.js";
import { calibratedSavedShare, minifyVerdict } from "../../src/js/minify.js";

const SITE = "https://www.site.test";
const APP = `${SITE}/_next/static/chunks/app.js`;

function chunk(over: Partial<ChunkInput> = {}): ChunkInput {
  return { url: APP, kind: "js", totalBytes: 1000, usedBytes: 1000, transferBytes: 400, modules: [], hasMap: false, ...over };
}

function page(pageUrl: string, routeType: string, chunks: ChunkInput[], afterScroll = true): PageJsCss {
  return { pageUrl, routeType, afterScroll, chunks };
}

const mod = (module: string, totalBytes: number, unusedBytes: number, over: Partial<ModuleUnused> = {}): ModuleUnused => ({
  module,
  totalBytes,
  unusedBytes,
  ...over,
});

/** The findings of one page of a run, by their id prefix (the kind of check). */
async function findingsOf(pages: PageJsCss[], index = 0): Promise<ResourceFinding[]> {
  return (await jsCssFindings(pages))[index].findings;
}

describe("file-level unused share", () => {
  it("reports a file at exactly 30% unused, with the saving at its transfer bytes", async () => {
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ usedBytes: 700, transferBytes: 4000 })])]);
    expect(found.kind).toBe("js");
    expect(found.savedBytes).toBeCloseTo(1200, 6);
    expect(found.fix[0]).toBe("split or lazy-load: app.js uses 70% on this page");
    expect(found.estimate).toBe(true);
  });

  it("does not report a file under 30% unused (29.9%)", async () => {
    expect(await findingsOf([page(`${SITE}/`, "home", [chunk({ usedBytes: 701, transferBytes: 4000 })])])).toEqual([]);
  });
});

describe("framework runtime is not a saving", () => {
  const ENTRY = `${SITE}/assets/entry.client-CfK99vGw.js`;

  it("names a framework runtime file (no map, bundler name) as not counted, with no split or lazy-load hint", async () => {
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: ENTRY, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(found.savedBytes).toBe(0);
    expect(found.title).toMatch(/^likely framework runtime \(no source map\): entry\.client-CfK99vGw\.js: 70% unused on this page \(/);
    expect(found.fix.join("\n")).not.toContain("split or lazy-load");
    expect(found.fix[0]).toMatch(/^framework runtime:/);
    expect(found.details).toMatchObject({ frameworkRuntime: true });
    // The line is kept (not dropped), and it is informational, so it is not in the totals.
    expect(found.kind).toBe("js");
  });

  it("matches the bundler names of a runtime with no map, under the path each one needs", async () => {
    const cases = [
      `${SITE}/assets/jsx-runtime-X1rQYlcj.js`,
      `${SITE}/_next/static/chunks/framework-8f2a1c.js`,
      `${SITE}/_next/static/chunks/main-app-19c3.js`,
    ];
    for (const url of cases) {
      const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
      expect(found.savedBytes, url).toBe(0);
    }
  });

  it("does not judge framework- or main-app- outside the Next.js chunks folder, nor an inline block or another origin", async () => {
    const outside = `${SITE}/assets/framework-8f2a1c.js`;
    const [a] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: outside, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(a.savedBytes).toBeGreaterThan(0);
    // An inline block whose page URL names a runtime: the page's own URL, not a .js file.
    const inline = `${SITE}/main-app-page`;
    const [b] = await findingsOf([page(inline, "home", [chunk({ url: inline, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(b.savedBytes).toBeGreaterThan(0);
    // A vendor's widget under a Next.js chunks path on its own host: its saving stays.
    const vendor = "https://widgets.vendor.test/_next/static/chunks/framework-x.js";
    const [c] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: vendor, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(c.savedBytes).toBeGreaterThan(0);
    expect(c.title).not.toMatch(/framework runtime/);
  });

  it("counts a file whose name is not a runtime name, even when it is mostly unused", async () => {
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: `${SITE}/assets/root-Dptfg7dO.js`, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(found.savedBytes).toBeGreaterThan(0);
    expect(found.fix[0]).toMatch(/^split or lazy-load/);
  });

  it("uses the map's module attribution: a chunk whose unused bytes are all react-dom is not a saving", async () => {
    const modules = [mod("pkg:react-dom", 600, 500, { package: "react-dom", version: "19.1.0" }), mod(ENTRY, 400, 0)];
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: ENTRY, hasMap: true, modules, usedBytes: 500, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(found.savedBytes).toBe(0);
    expect(found.title).toMatch(/^framework runtime: not counted/);
  });

  it("keeps the saving when any app module has unused bytes in the same chunk", async () => {
    const modules = [mod("pkg:react-dom", 600, 200, { package: "react-dom" }), mod("src/routes/home.tsx", 400, 300)];
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: ENTRY, hasMap: true, modules, usedBytes: 500, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(found.savedBytes).toBeGreaterThan(0);
    expect(found.fix[0]).toMatch(/^split or lazy-load/);
  });

  it("does not treat a package that only starts with a framework name as the framework", async () => {
    const modules = [mod("pkg:react-hook-form", 600, 500, { package: "react-hook-form" })];
    const [found] = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: ENTRY, hasMap: true, modules, usedBytes: 500, totalBytes: 1000, transferBytes: 4000 })])]);
    expect(found.savedBytes).toBeGreaterThan(0);
  });

  it("a runtime-named file on a third-party host is not framework runtime: its saving stays", async () => {
    const vendorRuntime = "https://cdn.vendor.test/jsx-runtime-1.js";
    const found = await findingsOf([{ ...page(`${SITE}/`, "home", [chunk({ url: vendorRuntime, usedBytes: 300, totalBytes: 1000, transferBytes: 4000 })]), scripts: [{ url: vendorRuntime, transferBytes: 4000 }] }]);
    const file = found.find((f) => f.url === vendorRuntime && !f.id.includes(":vendor:"));
    expect(file?.savedBytes).toBeGreaterThan(0);
    expect(file?.title).not.toMatch(/framework runtime/);
  });
});

describe("vendor bytes reconcile with the script responses", () => {
  it("sums the wire bytes of every script response of the vendor, once per URL, including one with no captured text", async () => {
    const vendorA = "https://cdn.vendor.test/a.js";
    const vendorB = "https://cdn.vendor.test/b.js";
    // A is loaded twice on the page (the same URL): counted once. B has no captured coverage: counted as used, so no claim.
    const scripts = [
      { url: vendorA, transferBytes: 6000 },
      { url: vendorA, transferBytes: 6000 },
      { url: vendorB, transferBytes: 14000 },
    ];
    const found = await findingsOf([{ ...page(`${SITE}/`, "home", [chunk({ url: vendorA, kind: "js", totalBytes: 1000, usedBytes: 1000, transferBytes: 6000 })]), scripts }]);
    const row = found.find((f) => f.id.includes(":vendor:"));
    expect(row?.bytes).toBe(20000);
    expect(row?.savedBytes).toBe(0);
    // The vendor row says what it counts: the scripts, not the iframes its embed row (loading.ts) also counts.
    expect(row?.title).toContain("per view of scripts");
  });
});

describe("on-every-page wording needs two pages", () => {
  it("writes no 'loaded on all N pages' title on a single page, for a first-party file or a vendor", async () => {
    const vendor = chunk({ url: "https://static.hotjar.com/c/hotjar.js", transferBytes: 9000, usedBytes: 0, totalBytes: 1000 });
    const first = chunk({ url: `${SITE}/app.js`, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const found = await findingsOf([page(`${SITE}/`, "home", [first, vendor])]);
    expect(found.filter((f) => f.title.includes("loaded on all"))).toEqual([]);
    expect(found.filter((f) => f.title.includes(" all "))).toEqual([]);
  });
});

describe("loaded on every page: two pages of the run, across route types", () => {
  it("judges a file on every page when the run has two pages, even of two route types", async () => {
    const shared = chunk({ url: `${SITE}/app.js`, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const result = await jsCssFindings([page(`${SITE}/`, "home", [shared]), page(`${SITE}/shop`, "shop", [shared])]);
    for (const { findings } of result) {
      expect(findings.find((f) => f.id.includes(":unused:"))?.title).toContain("is loaded on all 2 pages");
    }
  });

  it("does not judge it on a single-page run", async () => {
    const shared = chunk({ url: `${SITE}/app.js`, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const [only] = await jsCssFindings([page(`${SITE}/`, "home", [shared])]);
    expect(only.findings.filter((f) => f.id.includes(":unused:"))).toEqual([]);
  });
});

describe("build and tooling code on a dev server", () => {
  const refresh = mod("node_modules/react-refresh/cjs/react-refresh-runtime.development.js", 500, 500, { package: "react-refresh", version: "0.14.0" });
  const withRefresh = (value: ModuleUnused): ChunkInput => chunk({ modules: [value], hasMap: true, usedBytes: 500, totalBytes: 1000, transferBytes: 400 });

  it("gives no never-runs finding for build code on a dev-server page, and one note for the run", async () => {
    const devPage = (url: string) => ({ ...page(url, "product", [withRefresh(refresh)]), devServer: true });
    const result = await jsCssFindings([devPage(`${SITE}/p/1`), devPage(`${SITE}/p/2`)]);
    const all = result.flatMap((r) => r.findings);
    expect(all.filter((f) => f.id.includes(":never:"))).toEqual([]);
    // The dev-build note is a note of the run (once), not a finding.
    expect(result.flatMap((r) => r.notes).filter((n) => n === DEV_BUILD_NOTE)).toHaveLength(1);
    expect(all.some((f) => f.title === DEV_BUILD_NOTE)).toBe(false);
  });

  it("keeps the never-runs finding for the same build code in a production build", async () => {
    const prodPage = (url: string) => page(url, "product", [withRefresh(refresh)]);
    const result = await jsCssFindings([prodPage(`${SITE}/p/1`), prodPage(`${SITE}/p/2`)]);
    expect(result.flatMap((r) => r.findings).filter((f) => f.id.includes(":never:"))).toHaveLength(2);
  });
});

describe("the basis of a file's bytes", () => {
  it("labels a file's size in the details as decoded (the captured text), and its saving as transfer", async () => {
    const css = chunk({ url: `${SITE}/site.css`, kind: "css", totalBytes: 20000, usedBytes: 10000, transferBytes: 9000 });
    const [f] = (await findingsOf([page(`${SITE}/`, "home", [css])])).filter((x) => x.kind === "css");
    expect(f.details).toMatchObject({ unusedShare: 0.5, decodedBytes: 20000 });
    expect(f.details).not.toHaveProperty("totalBytes");
    expect(f.savedBytes).toBeCloseTo(4500, 6);
    expect(f.title).toContain("50% unused");
  });
});

describe("tiny CSS savings", () => {
  it("does not report a CSS file whose saving is under 1 KB, and reports one that clears 1 KB and 5% of the file", async () => {
    const tiny = chunk({ url: `${SITE}/p.css`, kind: "css", totalBytes: 5, usedBytes: 0, transferBytes: 5 });
    const big = chunk({ url: `${SITE}/site.css`, kind: "css", totalBytes: 20000, usedBytes: 10000, transferBytes: 9000 });
    const found = (await findingsOf([page(`${SITE}/`, "home", [tiny, big])])).filter((f) => f.kind === "css");
    expect(found.map((f) => f.url)).toEqual([`${SITE}/site.css`]);
  });
});

describe("finding ids of inline blocks", () => {
  it("gives each inline block of one page its own id, and its title and details come from the same block", async () => {
    // Two inline style blocks share the page's URL: their ids must differ, and each row's title must name its own numbers.
    const first = chunk({ url: `${SITE}/`, kind: "css", totalBytes: 10000, usedBytes: 2000, transferBytes: 8000 });
    const second = chunk({ url: `${SITE}/`, kind: "css", totalBytes: 50000, usedBytes: 0, transferBytes: 40000 });
    const found = (await findingsOf([page(`${SITE}/`, "home", [first, second])])).filter((f) => f.kind === "css");
    expect(found).toHaveLength(2);
    expect(new Set(found.map((f) => f.id)).size).toBe(2);
    for (const f of found) {
      expect(f.title).toContain(`${Math.round((f.details?.unusedShare as number) * 100)}% unused`);
    }
  });
});

describe("never runs", () => {
  const heavy = mod("pkg:chart.js", 500, 500, { package: "chart.js", version: "4.4.0" });
  const used = mod("pkg:chart.js", 500, 0, { package: "chart.js", version: "4.4.0" });
  const withChart = (value: ModuleUnused): ChunkInput => chunk({ modules: [value], hasMap: true, usedBytes: 500, totalBytes: 1000, transferBytes: 400 });

  it("reports a module only when every page of its route type never runs it", async () => {
    const pages = [
      page(`${SITE}/p/1`, "product", [withChart(heavy)]),
      page(`${SITE}/p/2`, "product", [withChart(heavy)]),
      page(`${SITE}/`, "home", [chunk({ modules: [mod("pkg:other", 500, 0, { package: "other", version: "1.0.0" })], hasMap: true })]),
    ];
    const result = await jsCssFindings(pages);
    const onProduct = result[0].findings.filter((f) => f.id.includes(":never:"));
    expect(onProduct).toHaveLength(1);
    expect(result[1].findings.filter((f) => f.id.includes(":never:"))).toHaveLength(1);
    expect(result[2].findings.filter((f) => f.id.includes(":never:"))).toEqual([]);
    expect(onProduct[0].title).toBe("chart.js@4.4.0 is loaded on product and did not run during load");
    // The line is a lead: out of the headline totals, as the other leads are.
    expect(onProduct[0].details).toMatchObject({ lead: true });
  });

  it("does not claim a module that another route type's page runs", async () => {
    const pages = [
      page(`${SITE}/p/1`, "product", [withChart(heavy)]),
      page(`${SITE}/p/2`, "product", [withChart(heavy)]),
      page(`${SITE}/`, "home", [withChart(used)]),
    ];
    const result = await jsCssFindings(pages);
    expect(result.flatMap((r) => r.findings).filter((f) => f.id.includes(":never:"))).toEqual([]);
  });

  it("counts a module as never running when at most 1% of its bytes ran, and not above that", async () => {
    const boundary = mod("pkg:chart.js", 1000, 999, { package: "chart.js", version: "4.4.0" });
    const ran = mod("pkg:chart.js", 1000, 980, { package: "chart.js", version: "4.4.0" });
    const atBoundary = await jsCssFindings([page(`${SITE}/p/1`, "product", [withChart(boundary)]), page(`${SITE}/p/2`, "product", [withChart(boundary)])]);
    const aboveBoundary = await jsCssFindings([page(`${SITE}/p/1`, "product", [withChart(ran)]), page(`${SITE}/p/2`, "product", [withChart(ran)])]);
    expect(atBoundary[0].findings.some((f) => f.id.includes(":never:"))).toBe(true);
    expect(aboveBoundary[0].findings.some((f) => f.id.includes(":never:"))).toBe(false);
  });

  it("does not report a module that one page of the route type runs", async () => {
    const pages = [page(`${SITE}/p/1`, "product", [withChart(heavy)]), page(`${SITE}/p/2`, "product", [withChart(used)])];
    const result = await jsCssFindings(pages);
    expect(result.flatMap((r) => r.findings).filter((f) => f.id.includes(":never:"))).toEqual([]);
  });

  it("does not report a module on a route where a page does not load it", async () => {
    const pages = [page(`${SITE}/p/1`, "product", [withChart(heavy)]), page(`${SITE}/p/2`, "product", [chunk()])];
    const result = await jsCssFindings(pages);
    expect(result.flatMap((r) => r.findings).filter((f) => f.id.includes(":never:"))).toEqual([]);
  });

  it("does not report a module before the scroll pass has run", async () => {
    const pages = [page(`${SITE}/p/1`, "product", [withChart(heavy)], false)];
    const result = await jsCssFindings(pages);
    expect(result[0].findings.filter((f) => f.id.includes(":never:"))).toEqual([]);
  });

  it("does not judge a route type with one scanned page: no finding, one not-judged note for the route", async () => {
    const pages = [page(`${SITE}/p/1`, "product", [withChart(heavy)])];
    const [found] = await jsCssFindings(pages);
    expect(found.findings.filter((f) => f.id.includes(":never:"))).toEqual([]);
    // The note is not a resource: it is no finding, so no hint, total or saving can come from it.
    expect(found.findings.some((f) => f.title.startsWith("not judged: "))).toBe(false);
    expect(found.notes).toEqual(["not judged: \"did not run during load\" check for product has 1 scanned page of its route type (needs 2)"]);
  });

  it("writes the not-judged note once per route type, not once per file", async () => {
    const pages = [page(`${SITE}/p/1`, "product", [withChart(heavy), chunk({ url: `${SITE}/other.js` }), chunk({ url: `${SITE}/third.js` })])];
    const [found] = await jsCssFindings(pages);
    expect(found.notes.filter((n) => n.startsWith("not judged: "))).toHaveLength(1);
  });

  it("does not judge a module loaded on all pages of a route type with one scanned page", async () => {
    const pages = [page(`${SITE}/`, "home", [chunk({ url: `${SITE}/shared.js`, modules: [heavy], hasMap: true, usedBytes: 0 })])];
    const found = await findingsOf(pages);
    expect(found.filter((f) => f.title.includes("is loaded on all"))).toEqual([]);
  });

  it("gives the fixed never-runs hint, with the import step and the interaction caveat", async () => {
    const [finding] = (await findingsOf([page(`${SITE}/p/1`, "product", [withChart(heavy)]), page(`${SITE}/p/2`, "product", [withChart(heavy)])])).filter((f) => f.id.includes(":never:"));
    expect(finding.fix).toEqual([
      "import it with dynamic()/import() where it is used",
      "loaded on page load and not run during the scan; check whether it is needed before interaction",
    ]);
    expect(finding.locator).toBeUndefined();
  });
});

describe("duplicates, polyfills, minify and vendors", () => {
  it("dedupes a package at two versions with the fixed wording", async () => {
    const dup = chunk({
      hasMap: true,
      modules: [mod("pkg:react", 300, 0, { package: "react", version: "17.0.2" }), mod("pkg:react", 500, 0, { package: "react", version: "18.2.0" })],
    });
    const found = (await findingsOf([page(`${SITE}/`, "home", [dup])])).find((f) => f.id.includes(":dup:"));
    expect(found?.fix[0]).toBe("dedupe react (versions 17.0.2, 18.2.0)");
    expect(found?.savedBytes).toBeCloseTo((300 / 1000) * 400, 6);
  });

  it("flags a polyfill with its fixed hint", async () => {
    const withCore = chunk({ hasMap: true, modules: [mod("pkg:core-js", 600, 600, { package: "core-js" })] });
    const found = (await findingsOf([page(`${SITE}/`, "home", [withCore])])).find((f) => f.id.includes(":polyfill:"));
    expect(found?.fix).toEqual(["raise the browserslist target or drop core-js; modern browsers do not need it"]);
  });

  it("reports an unminified file of 5 KB or more with the minify fix and an estimate", async () => {
    const pretty = Array.from({ length: 300 }, (_, i) => `    const value${i} = compute(${i}) + offset; // step ${i}`).join("\n");
    const minify = await minifyVerdict(pretty, "js");
    const found = (await findingsOf([page(`${SITE}/`, "home", [chunk({ url: `${SITE}/app.js`, minify, totalBytes: pretty.length, usedBytes: pretty.length, transferBytes: 40000 })])])).find((f) => f.id.includes(":minify:"));
    expect(found?.fix[0]).toBe("enable minification for app.js");
    expect(found?.estimate).toBe(true);
    expect(found?.savedBytes).toBeGreaterThan(0);
    // The title gives the calibrated share (val5 tldraw 1: measured saved shares, not a strip-only floor).
    expect(found?.title).toMatch(/a minifier would make it about \d+% smaller \(estimate, calibrated on measured minifier output\)/);
    expect(found?.title).not.toMatch(/a floor/);
    expect(found?.fix[1]).toMatch(/estimate: the calibrated share of the whole transfer; the unused line takes its share of the rest/);
  });

  it("the minify line takes the calibrated share of the whole transfer, and the unused line the rest (val5 tldraw 1)", async () => {
    // tldraw src-BNe2pY5Z.js: 1,006,025 B transfer, 63% unused, strip 22.8%. Measured minify saving 434,390 B (43.2%).
    const minify = { bytes: 4_381 * 1024, minifiedBytes: 0, strippedShare: 0.228, savedShare: calibratedSavedShare(0.228, "js") };
    const found = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: `${SITE}/app.js`, minify, totalBytes: 1000, usedBytes: 370, transferBytes: 1_006_025 })])]);
    const minifyRow = found.find((f) => f.id.includes(":minify:"));
    const unusedRow = found.find((f) => f.kind === "js" && !f.id.includes(":minify:"));
    // The estimate for strip 22.8% is 30% of the transfer (out of sample under-predicts tldraw's measured 43%, see minify.ts).
    expect(minifyRow?.savedBytes ?? 0).toBeCloseTo(calibratedSavedShare(0.228, "js") * 1_006_025, 0);
    // The unused line takes 63% of what the minifier leaves, so the two lines add up to at most the transfer.
    expect(unusedRow?.savedBytes ?? 0).toBeCloseTo(0.63 * (1_006_025 - (minifyRow?.savedBytes ?? 0)), 0);
    expect((minifyRow?.savedBytes ?? 0) + (unusedRow?.savedBytes ?? 0)).toBeLessThanOrEqual(1_006_025);
  });

  it("a dev-server page claims no minify saving, so its unused line keeps the whole transfer (val6 review 1)", async () => {
    const minify = { bytes: 4_381 * 1024, minifiedBytes: 0, strippedShare: 0.228, savedShare: calibratedSavedShare(0.228, "js") };
    const devPage = { ...page(`${SITE}/`, "home", [chunk({ url: `${SITE}/app.js`, minify, totalBytes: 1000, usedBytes: 370, transferBytes: 1_000_000 })]), devServer: true };
    const found = await findingsOf([devPage]);
    expect(found.some((f) => f.id.includes(":minify:"))).toBe(false);
    const unusedRow = found.find((f) => f.kind === "js" && !f.id.includes(":minify:"));
    // 63% unused of the whole 1,000,000 B transfer: no minify share is taken off it first.
    expect(unusedRow?.savedBytes ?? 0).toBeCloseTo(0.63 * 1_000_000, 0);
  });

  it("words a CSS minify line as the strip share, not as calibrated (val6 review 8)", async () => {
    const css = Array.from({ length: 300 }, (_, i) => `  color: red; /* rule ${i} */`).join("\n");
    const minify = await minifyVerdict(css, "css");
    const found = (await findingsOf([page(`${SITE}/`, "home", [chunk({ url: `${SITE}/site.css`, kind: "css", minify, totalBytes: css.length, usedBytes: css.length, transferBytes: 40000 })])])).find((f) => f.id.includes(":minify:"));
    expect(found?.title).toMatch(/comments and whitespace are \d+% of it \(estimate: the strip share, CSS is not calibrated\)/);
    expect(found?.title).not.toMatch(/calibrated on measured/);
  });

  it("does not report a small unminified file", async () => {
    const small = Array.from({ length: 20 }, (_, i) => `    const value${i} = ${i};`).join("\n");
    const minify = await minifyVerdict(small, "js");
    const found = await findingsOf([page(`${SITE}/`, "home", [chunk({ url: `${SITE}/small.js`, minify, totalBytes: small.length, usedBytes: small.length })])]);
    expect(found.filter((f) => f.id.includes(":minify:"))).toEqual([]);
  });

  it("labels a third-party vendor line with its name and the load-on-interaction hint", async () => {
    const vendor = chunk({ url: "https://static.hotjar.com/c/hotjar.js", transferBytes: 9000, usedBytes: 100, totalBytes: 1000 });
    const found = (await findingsOf([page(`${SITE}/`, "home", [vendor])])).find((f) => f.id.includes(":vendor:"));
    expect(found?.title.startsWith("third-party (ask the vendor): Hotjar")).toBe(true);
    expect(found?.fix).toEqual(["load on interaction or only on pages that use it"]);
    expect(found?.details).toMatchObject({ thirdParty: true });
  });

  it("flags a file almost unused on every page, with the remove-or-lazy-load wording", async () => {
    const shared = chunk({ url: `${SITE}/app.js`, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const result = await jsCssFindings([page(`${SITE}/`, "home", [shared]), page(`${SITE}/shop`, "home", [shared])]);
    for (const { findings } of result) {
      const found = findings.find((f) => f.id.includes(":unused:"));
      expect(found?.fix).toEqual(["remove it, or load it only where it is used"]);
    }
  });
});

describe("output", () => {
  it("gives the text output the 10 heaviest findings, and keeps all of them for the JSON", async () => {
    const many = Array.from({ length: 12 }, (_, i) => chunk({ url: `${SITE}/chunk-${i}.js`, usedBytes: 0, transferBytes: 1000 * (i + 1) }));
    // Each file gives a file-level finding and a shared-file finding (one page loads it, all of it unused): 24 in all.
    const findings = await findingsOf([page(`${SITE}/`, "home", many)]);
    expect(findings.length).toBeGreaterThan(10);
    const rows = jsCssTextRows(findings);
    expect(rows).toHaveLength(10);
    expect(rows[0].savedBytes).toBe(Math.max(...findings.map((f) => f.savedBytes)));
    expect(rows[0].savedBytes).toBeGreaterThanOrEqual(rows[9].savedBytes);
  });

  it("gives every finding of a page a distinct id", async () => {
    const findings = await findingsOf([page(`${SITE}/`, "home", [chunk({ usedBytes: 0 }), chunk({ url: `${SITE}/b.js`, usedBytes: 0 })])]);
    const ids = findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("admits js and css as resource kinds", () => {
    const kinds: ResourceKind[] = ["js", "css"];
    expect(kinds).toHaveLength(2);
  });
});

describe("one claim per byte", () => {
  it("claims a first-party file's bytes once when it is flagged unused on every page", async () => {
    const shared = chunk({ url: `${SITE}/app.js`, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const [home] = await jsCssFindings([page(`${SITE}/`, "home", [shared]), page(`${SITE}/shop`, "home", [shared])]);
    const claims = home.findings.filter((f) => f.url === `${SITE}/app.js` && f.savedBytes > 0);
    expect(claims).toHaveLength(1);
    expect(claims[0].id).toContain(":unused:");
    expect(claims[0].savedBytes).toBe(800);
  });

  it("claims a vendor's bytes once: the vendor line counts only what its file rows do not claim", async () => {
    const vendor = chunk({ url: "https://static.hotjar.com/c/hotjar.js", transferBytes: 9000, usedBytes: 100, totalBytes: 1000 });
    const found = await findingsOf([page(`${SITE}/`, "home", [vendor])]);
    const claimed = found.filter((f) => f.url === vendor.url).reduce((total, f) => total + f.savedBytes, 0);
    expect(claimed).toBeLessThanOrEqual(vendor.transferBytes);
    expect(found.find((f) => f.id.includes(":vendor:"))?.savedBytes).toBe(0);
  });
});

describe("one claim per byte, minify with unused", () => {
  it("claims no more than a file's transfer bytes when the file is both unused and unminified", async () => {
    const pretty = Array.from({ length: 300 }, (_, i) => `    const value${i} = compute(${i}) + offset; // step ${i}`).join("\n");
    const minify = await minifyVerdict(pretty, "js");
    const file = `${SITE}/app.js`;
    const found = await findingsOf([
      page(`${SITE}/`, "home", [chunk({ url: file, minify, totalBytes: pretty.length, usedBytes: pretty.length * 0.2, transferBytes: 40000 })]),
    ]);
    const claimed = found.filter((f) => f.url === file).reduce((total, f) => total + f.savedBytes, 0);
    expect(claimed).toBeLessThanOrEqual(40000);
    expect(found.some((f) => f.id.includes(":minify:"))).toBe(true);
  });
});

describe("a module and its file claim the same bytes once", () => {
  it("zeroes the never-runs lines of a file that the everywhere line claims whole", async () => {
    const heavy = mod("pkg:chart.js", 500, 500, { package: "chart.js", version: "4.4.0" });
    const shared = chunk({ url: `${SITE}/app.js`, modules: [heavy], hasMap: true, usedBytes: 10, totalBytes: 1000, transferBytes: 800 });
    const result = await jsCssFindings([page(`${SITE}/`, "home", [shared]), page(`${SITE}/p`, "product", [shared])]);
    for (const { findings } of result) {
      const claimed = findings.filter((f) => f.url === `${SITE}/app.js`).reduce((total, f) => total + f.savedBytes, 0);
      expect(claimed).toBeLessThanOrEqual(800);
    }
  });
});

describe("a module under a partly unused file claims nothing more than its file line", () => {
  it("keeps a module's named finding, with no saving of its own, when the file line claims the unused share", async () => {
    const heavy = mod("pkg:chart.js", 500, 500, { package: "chart.js", version: "4.4.0" });
    const partly = chunk({ url: `${SITE}/vendor-app.js`, modules: [heavy], hasMap: true, usedBytes: 500, totalBytes: 1000, transferBytes: 800 });
    const [home] = await jsCssFindings([page(`${SITE}/`, "home", [partly]), page(`${SITE}/about`, "home", [partly])]);
    const claimed = home.findings.filter((f) => f.url === `${SITE}/vendor-app.js`).reduce((total, f) => total + f.savedBytes, 0);
    expect(claimed).toBeLessThanOrEqual(800);
    expect(home.findings.some((f) => f.id.includes(":never:"))).toBe(true);
  });
});

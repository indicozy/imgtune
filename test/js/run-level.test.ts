import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pageJsCssInput, type PageJsCssInput } from "../../src/js/page-input.js";
import { isJsCss, jsCssLinesOf, mergeResources, runJsCssFindings } from "../../src/js/run-level.js";
import { sourceMap } from "./support.js";
import type { ResourceFinding } from "../../src/resources/types.js";
import type { CoverageRead } from "../../src/js/capture.js";
import { okPage } from "../page-fixtures.js";
import { renderPage } from "../../src/remote.js";

const SITE = "https://www.site.test";
const APP = `${SITE}/_next/static/chunks/app.js`;
const budgeted = <T>(_key: string, compute: () => Promise<T>): Promise<T | undefined> => compute();
const noMap = async (): Promise<undefined> => undefined;

/** A minified-looking bundle of `n` characters, one line, no whitespace. */
const bundle = (n: number): string => "a".repeat(n);
const fn = (count: number, end: number) => ({ functionName: "", isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: end, count }] });

describe("pageJsCssInput", () => {
  it("is undefined without any coverage", async () => {
    expect(await pageJsCssInput(`${SITE}/`, [{ resources: [] }], noMap, budgeted)).toBeUndefined();
  });

  it("merges the viewports, takes the encoded transfer size, and keeps no file text", async () => {
    const text = bundle(6000);
    const coverage = (ranges: number): CoverageRead => ({ js: [{ url: APP, text, functions: [fn(1, ranges)] }], css: [] });
    const input = await pageJsCssInput(
      `${SITE}/`,
      [
        { coverage: coverage(1000), resources: [{ url: APP, pageUrl: `${SITE}/`, viewport: "d", resourceType: "script", contentType: "text/javascript", bytes: 6000, transferBytes: 2100, status: 200, thirdParty: false }] },
        { coverage: coverage(3000), resources: [] },
      ],
      noMap,
      budgeted,
    );
    const chunk = input!.chunks[0];
    expect(chunk.url).toBe(APP);
    expect(chunk.transferBytes).toBe(2100);
    expect(chunk.usedBytes).toBe(3000);
    expect(chunk).not.toHaveProperty("text");
  });

  it("attributes a first-party script through its source map, and skips the map for a third-party one", async () => {
    const text = bundle(6000);
    const asked: string[] = [];
    const map = sourceMap(["src/chart.ts"], [[[0, 0, 0, 0]]]);
    const input = await pageJsCssInput(
      `${SITE}/`,
      [
        {
          coverage: {
            js: [
              { url: APP, text, functions: [fn(0, 6000)] },
              { url: "https://static.hotjar.com/c/hotjar.js", text, functions: [fn(0, 6000)] },
            ],
            css: [],
          },
          resources: [],
        },
      ],
      async (chunk) => {
        asked.push(chunk);
        return map;
      },
      budgeted,
    );
    expect(asked).toEqual([APP]);
    const first = input!.chunks.find((c) => c.url === APP)!;
    expect(first.hasMap).toBe(true);
    expect(first.modules).toEqual([{ module: "src/chart.ts", totalBytes: 6000, unusedBytes: 6000 }]);
    expect(input!.chunks.find((c) => c.url.includes("hotjar"))!.hasMap).toBe(false);
  });

  it("gives a minify verdict to an unminified file of 5 KB or more", async () => {
    const pretty = Array.from({ length: 300 }, (_, i) => `    const value${i} = compute(${i}) + offset; // step ${i}`).join("\n");
    const input = await pageJsCssInput(`${SITE}/`, [{ coverage: { js: [{ url: APP, text: pretty, functions: [fn(1, pretty.length)] }], css: [] }, resources: [] }], noMap, budgeted);
    expect(input!.chunks[0].minify?.savedShare).toBeGreaterThanOrEqual(0.2);
  });
});

describe("mergeResources", () => {
  const finding = (id: string, savedBytes: number, extra: Partial<ResourceFinding> = {}): ResourceFinding => ({
    id,
    kind: "js",
    url: `${SITE}/${id}.js`,
    bytes: 0,
    savedBytes,
    estimate: false,
    title: id,
    fix: [],
    ...extra,
  });

  it("keeps the resource order: first-party savings first, third-party after, by the saving", () => {
    const merged = mergeResources(
      [finding("font", 500, { kind: "font" })],
      [finding("js-small", 100), finding("js-big", 900), finding("js-third", 5000, { details: { thirdParty: true } })],
    );
    // Both first-party savings are tier 0 and sort by the saving (900, 500, 100); the third-party one is tier 1.
    expect(merged.map((f) => f.id)).toEqual(["js-big", "font", "js-small", "js-third"]);
  });

  it("drops an inline css or minify row whose claim is cut below the floor, and keeps the title number equal to the saving", () => {
    const pageUrl = `${SITE}/`;
    // A loading line claims all of the document's transfer bytes first (claim rank), so the inline css and minify rows are cut to 0.
    const loading = finding("loading:doc", 5508, { kind: "loading", url: pageUrl, bytes: 5508 });
    const inlineCss = finding("css:inline", 3600, { kind: "css", url: pageUrl, bytes: 5508, title: `${pageUrl}: 67% unused on this page (3.6 KB of transfer)` });
    const inlineMinify = finding("js:minify:inline", 1000, { kind: "js", url: pageUrl, bytes: 5508, title: `${pageUrl} is not minified` });
    const merged = mergeResources([loading], [inlineCss, inlineMinify]);
    expect(merged.map((f) => f.id)).toEqual(["loading:doc"]);
    // A row cut but still above the floor keeps a title that states the capped saving, not the claimed one.
    const cover = finding("loading:doc2", 4000, { kind: "loading", url: pageUrl, bytes: 10000 });
    const cut = finding("css:inline2", 6000, { kind: "css", url: pageUrl, bytes: 10000, title: `${pageUrl}: 60% unused on this page (5.9 KB of transfer)` });
    const kept = mergeResources([cover], [cut]).find((f) => f.id === "css:inline2");
    expect(kept?.savedBytes).toBe(6000);
    expect(kept?.title).toContain("5.9 KB of transfer");
  });

  it("drops an inline js row whose claim is cut below the floor, and keeps the title number equal to a kept saving", () => {
    const pageUrl = `${SITE}/`;
    const loading = finding("loading:doc", 5508, { kind: "loading", url: pageUrl, bytes: 5508 });
    const inlineJs = finding("js:inline", 750, { url: pageUrl, bytes: 1047, details: { inline: true }, title: `${pageUrl}: 72% unused on this page (0.7 KB of transfer)` });
    expect(mergeResources([loading], [inlineJs]).map((f) => f.id)).toEqual(["loading:doc"]);
    // Above the floor after the cut: the row stays, with the kept saving (6000 of 8000 is left) in its title.
    const cover = finding("loading:doc2", 4000, { kind: "loading", url: pageUrl, bytes: 10000 });
    const big = finding("js:inline2", 8000, { url: pageUrl, bytes: 10000, details: { inline: true }, title: `${pageUrl}: 80% unused on this page (7.8 KB of transfer)` });
    const kept = mergeResources([cover], [big]).find((f) => f.id === "js:inline2");
    expect(kept?.savedBytes).toBe(6000);
    expect(kept?.title).toContain("5.9 KB of transfer");
  });

  it("drops a vendor row whose saving is 0 once the claims are counted, and keeps a vendor row with a saving", () => {
    const vendorUrl = "https://widgets.test/w.js";
    const zero = finding("js:vendor:zero", 0, { url: "https://zero.test/z.js", bytes: 900, details: { vendor: "zero" } });
    const saves = finding("js:vendor:saves", 700, { url: "https://saves.test/s.js", bytes: 900, details: { vendor: "saves" } });
    expect(mergeResources([], [zero, saves]).map((f) => f.id)).toEqual(["js:vendor:saves"]);
    // A vendor row cut to 0 by a loading line that claims its whole file is not a finding either.
    const loading = finding("loading:w", 900, { kind: "loading", url: vendorUrl, bytes: 900 });
    const cut = finding("js:vendor:cut", 500, { url: vendorUrl, bytes: 900, details: { vendor: "cut" } });
    expect(mergeResources([loading], [cut]).map((f) => f.id)).toEqual(["loading:w"]);
  });

  it("recognises js and css findings", () => {
    expect(isJsCss(finding("a", 1))).toBe(true);
    expect(isJsCss(finding("b", 1, { kind: "css" }))).toBe(true);
    expect(isJsCss(finding("c", 1, { kind: "font" }))).toBe(false);
  });
});

describe("the dev-server flag of a page", () => {
  const res = (url: string) => ({ url, pageUrl: `${SITE}/`, viewport: "d", resourceType: "script", contentType: "text/javascript", bytes: 10, status: 200, thirdParty: false });
  it("is set when the page loads a dev-only client, and not otherwise", async () => {
    const coverage: CoverageRead = { js: [], css: [] };
    const dev = await pageJsCssInput(`${SITE}/`, [{ coverage, resources: [res("http://localhost:5173/@vite/client")] }], noMap, budgeted);
    const prod = await pageJsCssInput(`${SITE}/`, [{ coverage, resources: [res(APP)] }], noMap, budgeted);
    expect(dev?.devServer).toBe(true);
    expect(prod?.devServer).toBe(false);
  });
});

describe("runJsCssFindings", () => {
  const module = (total: number, unused: number) => ({ module: "pkg:chart.js", package: "chart.js", version: "4.4.0", totalBytes: total, unusedBytes: unused });
  const input = (pageUrl: string, unused: number): PageJsCssInput => ({
    pageUrl,
    afterScroll: true,
    chunks: [{ url: APP, kind: "js", totalBytes: 1000, usedBytes: 1000 - unused, transferBytes: 400, modules: [module(500, unused)], hasMap: true }],
  });

  it("reports a module that every page of its route type never runs, keyed by page URL", async () => {
    const result = await runJsCssFindings(
      [input(`${SITE}/p/1`, 500), input(`${SITE}/p/2`, 500), { ...input(`${SITE}/`, 0), chunks: [{ ...input(`${SITE}/`, 0).chunks[0], modules: [{ ...module(500, 0), module: "pkg:other", package: "other" }] }] }],
      (url) => (url.includes("/p/") ? "product" : "home"),
    );
    expect([...result.keys()].sort()).toEqual([`${SITE}/`, `${SITE}/p/1`, `${SITE}/p/2`].sort());
    expect(result.get(`${SITE}/p/1`)!.findings.some((f) => f.id.includes(":never:"))).toBe(true);
    expect(result.get(`${SITE}/`)!.findings.some((f) => f.id.includes(":never:"))).toBe(false);
    // The route with one page is not judged: a note of its page, not a finding.
    expect(result.get(`${SITE}/`)!.notes).toEqual(["not judged: \"did not run during load\" check for home has 1 scanned page of its route type (needs 2)"]);
    expect(result.get(`${SITE}/`)!.findings.some((f) => f.title.startsWith("not judged"))).toBe(false);
  });

  it("does not report a module a page of the same route type runs", async () => {
    const result = await runJsCssFindings([input(`${SITE}/p/1`, 500), input(`${SITE}/p/2`, 0)], () => "product");
    expect(result.get(`${SITE}/p/1`)!.findings.some((f) => f.id.includes(":never:"))).toBe(false);
  });

  it("calls the locator with the findings of the run, when one is given", async () => {
    let seen = 0;
    await runJsCssFindings([input(`${SITE}/p/1`, 500)], () => "product", async (findings) => {
      seen = findings.length;
    });
    expect(seen).toBeGreaterThan(0);
  });
});

describe("jsCssLinesOf", () => {
  const rows = (n: number): ResourceFinding[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `js:${i}`,
      kind: "js" as const,
      url: APP,
      bytes: 1000,
      savedBytes: 1000 * (i + 1),
      estimate: true,
      title: `row ${i}`,
      fix: [`fix ${i}`],
    }));

  it("is empty without JavaScript or CSS findings", () => {
    expect(jsCssLinesOf([], (t) => t)).toEqual([]);
  });

  it("prints the heading and the heaviest ten, then how many more are in the JSON", () => {
    const lines = jsCssLinesOf(rows(12), (t) => t);
    expect(lines[0]).toBe("  JavaScript and CSS");
    expect(lines.filter((l) => l.startsWith("    js: ")).length).toBe(10);
    expect(lines[lines.length - 1]).toBe("    ... 2 more in the JSON (resources)");
  });
});

describe("an embed-no-embed claim is counted once", () => {
  const finding = (over: Partial<ResourceFinding>): ResourceFinding => ({
    id: "x",
    kind: "js",
    url: "https://app.example/app.js",
    bytes: 1000,
    savedBytes: 1000,
    estimate: false,
    title: "t",
    fix: ["f"],
    ...over,
  });

  it("zeroes the JS lines on the loader's host and keeps the others", () => {
    const embed = finding({
      id: "loading:embed:x:1",
      kind: "loading",
      url: "https://platform.twitter.com/widgets.js",
      bytes: 1500,
      savedBytes: 1500,
      details: { check: "embed-no-embed", vendor: "x" },
    });
    const merged = mergeResources(
      [embed],
      [
        finding({ id: "js:vendor:1", url: "https://platform.twitter.com/widgets.js", bytes: 1000, savedBytes: 800 }),
        finding({ id: "js:2", url: "https://platform.twitter.com/widget_iframe.html", bytes: 500, savedBytes: 400 }),
        finding({ id: "js:3", url: "https://app.example/app.js", bytes: 1000, savedBytes: 300 }),
      ],
    );
    const byId = new Map(merged.map((f) => [f.id, f]));
    // The vendor row is claimed by the embed loader, so its saving is 0 and it is no finding.
    expect(byId.has("js:vendor:1")).toBe(false);
    expect(byId.get("js:2")?.savedBytes).toBe(0);
    expect(byId.get("js:3")?.savedBytes).toBe(300);
    expect(byId.get("loading:embed:x:1")?.savedBytes).toBe(1500);
  });
});

describe("one claim per byte: inline blocks, variants of one file, and preloads", () => {
  const page = `${SITE}/`;
  const document = (transferBytes: number, bytes: number) => ({
    url: page,
    pageUrl: page,
    viewport: "d",
    resourceType: "document",
    contentType: "text/html",
    bytes,
    transferBytes,
    status: 200,
    thirdParty: false,
  });

  it("gives each inline block of the page a share of the document's transfer bytes, not the whole document", async () => {
    const coverage: CoverageRead = {
      js: [
        { url: page, text: "x".repeat(4000), functions: [fn(1, 1000)] },
        { url: page, text: "y".repeat(1000), functions: [fn(1, 100)] },
      ],
      css: [],
    };
    const input = await pageJsCssInput(page, [{ coverage, resources: [document(2500, 10000)] }], noMap, budgeted);
    const transfers = input!.chunks.map((c) => c.transferBytes);
    expect(transfers.reduce((total, t) => total + t, 0)).toBeLessThanOrEqual(2500);
    for (const t of transfers) expect(t).toBeLessThan(2500);
  });

  it("keeps one chunk for a stylesheet served in two variants, so its transfer bytes are claimed once", async () => {
    const css = (length: number) => ({ url: `${SITE}/css2`, text: "c".repeat(length), ranges: [{ start: 0, end: length }] });
    const coverage: CoverageRead = { js: [], css: [css(600), css(500)] };
    const input = await pageJsCssInput(page, [{ coverage, resources: [{ ...document(900, 900), url: `${SITE}/css2`, resourceType: "stylesheet" }] }], noMap, budgeted);
    expect(input!.chunks.filter((c) => c.url === `${SITE}/css2`)).toHaveLength(1);
  });

  it("zeroes the JavaScript line of a script whose unused preload already claims its whole file", () => {
    const preload: ResourceFinding = {
      id: "loading:preload:script:1",
      kind: "loading",
      url: `${SITE}/ui.js`,
      bytes: 1000,
      savedBytes: 1000,
      estimate: false,
      title: "unused preload ui.js",
      fix: ["move the preload"],
      details: { check: "unused-preload", as: "script" },
    };
    const js: ResourceFinding = { id: "js:1", kind: "js", url: `${SITE}/ui.js`, bytes: 1000, savedBytes: 800, estimate: true, title: "ui.js", fix: ["split"] };
    const merged = mergeResources([preload], [js]);
    expect(merged.find((f) => f.id === "js:1")?.savedBytes).toBe(0);
    expect(merged.find((f) => f.id === "loading:preload:script:1")?.savedBytes).toBe(1000);
  });
});

describe("an inline block's tiny saving is not a finding", () => {
  const page = `${SITE}/`;
  const document = (transferBytes: number, bytes: number) => ({
    url: page,
    pageUrl: page,
    viewport: "d",
    resourceType: "document",
    contentType: "text/html",
    bytes,
    transferBytes,
    status: 200,
    thirdParty: false,
  });
  const inlineOf = async (documentTransfer: number, text: number) => {
    // Random text, so the block does not gzip to a few bytes: its transfer is its share of the document or its gzip size, the smaller.
    const coverage: CoverageRead = { js: [{ url: page, text: randomBytes(text).toString("base64").slice(0, text), functions: [fn(0, text)] }], css: [] };
    const input = await pageJsCssInput(page, [{ coverage, resources: [document(documentTransfer, 10000)] }], noMap, budgeted);
    const out = await runJsCssFindings([input!], () => "all");
    return out.get(page)?.findings ?? [];
  };

  it("emits no inline js row whose saving is under the floor, and emits one above it", async () => {
    // A 1 KB document of 10 KB: the block's share of the transfer is 400 B, all unused, under the floor.
    expect((await inlineOf(1000, 4000)).filter((f) => f.details?.inline === true)).toEqual([]);
    // A 20 KB document: the block's share is 8 KB, its gzip size about 3 KB, all unused: above the floor, so the row stays.
    const big = (await inlineOf(20000, 4000)).filter((f) => f.details?.inline === true);
    expect(big).toHaveLength(1);
    expect(big[0]!.savedBytes).toBeGreaterThan(1024);
  });
});

describe("the unused share is applied to the compressed size", () => {
  it("sizes a file served uncompressed at its compressed size, so its unused line and the compression line add up to the served bytes", async () => {
    const text = "function a(){return 1}\n".repeat(400);
    const coverage: CoverageRead = { js: [{ url: APP, text, functions: [fn(1, 100)] }], css: [] };
    const served = text.length;
    const input = await pageJsCssInput(`${SITE}/`, [{ coverage, resources: [{ url: APP, pageUrl: `${SITE}/`, viewport: "d", resourceType: "script", contentType: "text/javascript", bytes: served, transferBytes: served, status: 200, thirdParty: false }] }], noMap, budgeted);
    const chunk = input!.chunks[0];
    expect(chunk.transferBytes).toBeLessThan(served / 5);
  });
});

describe("a file's claims across kinds never exceed its bytes", () => {
  it("caps the lower-priority claims on a file at what the file has left", () => {
    const file = `${SITE}/badge.svg`;
    const preload: ResourceFinding = { id: "loading:preload:image:1", kind: "loading", url: file, bytes: 10804, savedBytes: 10804, estimate: false, title: "preload", fix: ["move"], details: { check: "media-preload" } };
    const svg: ResourceFinding = { id: "svg:1", kind: "svg", url: file, bytes: 10804, savedBytes: 1673, estimate: false, title: "svgo", fix: ["minify"] };
    const merged = mergeResources([preload], [svg]);
    const total = merged.filter((f) => f.url === file).reduce((sum, f) => sum + f.savedBytes, 0);
    expect(total).toBeLessThanOrEqual(10804);
    expect(merged.find((f) => f.id === "loading:preload:image:1")?.savedBytes).toBe(10804);
    expect(merged.find((f) => f.id === "svg:1")?.savedBytes).toBe(0);
  });
});

describe("an executed script is not an unused preload, and claims stay within a file", () => {
  it("zeroes the unused-preload claim on a script whose coverage shows it ran", () => {
    const preload: ResourceFinding = { id: "loading:preload:script:2", kind: "loading", url: `${SITE}/ui.js`, bytes: 1000, savedBytes: 1000, estimate: false, title: "unused preload ui.js", fix: ["move"], details: { check: "unused-preload", as: "script" } };
    const js: ResourceFinding = { id: "js:2", kind: "js", url: `${SITE}/ui.js`, bytes: 1000, savedBytes: 780, estimate: true, title: "ui.js", fix: ["split"], details: { unusedShare: 0.78, totalBytes: 9000, usedBytes: 1000 } };
    const merged = mergeResources([preload], [js]);
    expect(merged.find((f) => f.id === "loading:preload:script:2")?.savedBytes).toBe(0);
    expect(merged.find((f) => f.id === "js:2")?.savedBytes).toBe(780);
  });

  it("does not cap two claims of one kind on the same URL (inline blocks of the page share its URL)", () => {
    const a: ResourceFinding = { id: "js:a", kind: "js", url: `${SITE}/`, bytes: 1000, savedBytes: 900, estimate: true, title: "a", fix: ["x"] };
    const b: ResourceFinding = { id: "js:b", kind: "js", url: `${SITE}/`, bytes: 250, savedBytes: 200, estimate: true, title: "b", fix: ["x"] };
    const merged = mergeResources([], [a, b]);
    expect(merged.find((f) => f.id === "js:b")?.savedBytes).toBe(200);
  });
});

describe("a page's JavaScript notes", () => {
  it("prints a not-judged note as a note of the page, and adds no JavaScript section for it", () => {
    const note = "not judged: \"did not run during load\" check for product has 1 scanned page of its route type (needs 2)";
    const text = renderPage({ ...okPage(`${SITE}/p/1`, 25, 10), jsNotes: [note] }, false).join("\n");
    expect(text).toContain(`JavaScript: ${note}`);
    expect(text).not.toContain("JavaScript and CSS");
  });
});

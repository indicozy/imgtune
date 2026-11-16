import { describe, expect, it } from "vitest";
import { jsCssFindings, devServerFindings, type PageJsCss, type ChunkInput } from "../src/js/findings.js";
import { mergeResources } from "../src/js/run-level.js";
import { oneSavingPerFile } from "../src/resources/phase.js";
import type { ResourceFinding } from "../src/resources/types.js";

// Real ids and call paths: a line's id is what the analyzers and the JS pass produce (`<kind>:minify:<hash>`, `js:<...>`,
// `compression:<...>`, `svg:<...>`); the call paths are oneSavingPerFile (resource phase), devServerFindings (both paths) and
// mergeResources (the JS merge in remote.ts).
const SITE = "https://example.test";
const f = (over: Partial<ResourceFinding>): ResourceFinding =>
  ({ id: "js:unused:0a1b2c3d4e5f", kind: "js", url: `${SITE}/app.js`, bytes: 4808, savedBytes: 1000, title: "app.js: 40% unused", fix: [], estimate: true, ...over }) as unknown as ResourceFinding;

describe("oneSavingPerFile: the SVG's compression line goes, the SVGO line stays (val3 radix-website 7)", () => {
  it("drops the compression line of an SVG that has an SVGO line, and keeps other files' compression lines", () => {
    const svg = f({ id: "svg:9f8e7d6c5b4a", kind: "svg", url: `${SITE}/dropdown-menu.svg`, bytes: 54407, savedBytes: 10308, title: "svg: SVGO" });
    const comp = f({ id: "compression:1122334455aa", kind: "compression", url: `${SITE}/dropdown-menu.svg`, bytes: 54407, savedBytes: 39326, title: "sent uncompressed" });
    const other = f({ id: "compression:1122334455aa", kind: "compression", url: `${SITE}/other.txt`, bytes: 9000, savedBytes: 5000, title: "sent uncompressed" });
    expect(oneSavingPerFile([svg, comp, other])).toEqual([svg, other]);
  });

  it("keeps the compression line of an SVG that has no SVGO line", () => {
    const comp = f({ id: "compression:1122334455aa", kind: "compression", url: `${SITE}/logo.svg`, bytes: 9000, savedBytes: 5000, title: "sent uncompressed" });
    expect(oneSavingPerFile([comp])).toEqual([comp]);
  });

  it("keeps both third-party script lines (the vendor remainder is not hidden by a larger file line)", () => {
    const file = f({ id: "js:unused:aaaaaaaaaaaa", url: "https://cdn.vendor.example/latest.js", title: "third-party (ask the vendor): latest.js: 41% unused", savedBytes: 1973 });
    const vendor = f({ id: "js:vendor:bbbbbbbbbbbb", url: "https://cdn.vendor.example/latest.js", title: "third-party (ask the vendor): vendor: 5.8 KB per view", savedBytes: 1086 });
    expect(oneSavingPerFile([file, vendor])).toEqual([file, vendor]);
  });
});

describe("devServerFindings: a dev page keeps no build-only saving (val3 review 2, astro-bloomfolio 3)", () => {
  const minify = f({ id: "js:minify:7a6b5c4d3e2f", title: "client is not minified", savedBytes: 50 * 1024 });
  const compression = f({ id: "compression:1122334455aa", kind: "compression", url: `${SITE}/b.js`, title: "sent uncompressed", savedBytes: 3000 });
  const unused = f({ id: "js:unused:0a1b2c3d4e5f", title: "app.js: 40% unused", savedBytes: 900 });

  it("drops the minify and compression lines, keeps the unused line", () => {
    expect(devServerFindings([minify, compression, unused])).toEqual([unused]);
  });

  it("keys a Vite ?v= duplicate by the URL without the query, and keeps the larger saving", () => {
    const a = f({ id: "js:unused:111111111111", url: `${SITE}/x.js?v=3f9cc1f4`, savedBytes: 1200 });
    const b = f({ id: "js:unused:222222222222", url: `${SITE}/x.js?v=f77d669b`, savedBytes: 900 });
    expect(devServerFindings([a, b])).toEqual([a]);
  });
});

describe("mergeResources: the JS lines follow the page's dev-server flag (the path that makes them)", () => {
  const jsMinify = f({ id: "js:minify:7a6b5c4d3e2f", title: "client is not minified", savedBytes: 50 * 1024, details: {} });
  const compression = f({ id: "compression:1122334455aa", kind: "compression", url: `${SITE}/b.js`, title: "sent uncompressed", savedBytes: 3000 });

  it("on a dev page, a JS minify line from the JS pass is not reported", () => {
    const merged = mergeResources([compression], [jsMinify], true);
    expect(merged.map((x) => x.id)).toEqual([]);
  });

  it("on a production page, the same lines are kept", () => {
    const merged = mergeResources([compression], [jsMinify], false);
    expect(merged.map((x) => x.id).sort()).toEqual(["compression:1122334455aa", "js:minify:7a6b5c4d3e2f"].sort());
  });
});

describe("jsCssFindings: one byte base per script (val3 excalidraw 1)", () => {
  it("a file line uses the script response's wire bytes, the figure the vendor table reads", async () => {
    const chunk: ChunkInput = { url: `${SITE}/latest.js`, kind: "js", totalBytes: 10000, usedBytes: 5000, transferBytes: 4808, modules: [], hasMap: false };
    const page: PageJsCss = { pageUrl: `${SITE}/`, routeType: "home", afterScroll: true, chunks: [chunk], scripts: [{ url: `${SITE}/latest.js`, transferBytes: 5894 }] };
    const [out] = await jsCssFindings([page]);
    const line = out.findings.find((x) => x.url === `${SITE}/latest.js` && x.kind === "js");
    expect(line?.bytes).toBe(5894);
  });
});

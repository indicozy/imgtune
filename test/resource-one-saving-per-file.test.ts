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

describe("oneSavingPerFile: the SVG's share leaves its compression group; the other files stay (val3 radix-website 7)", () => {
  // The group as compression.ts builds it: one finding per host and type, summed over its files, with each file's figures in perFile.
  const group = (files: { url: string; bytes: number; brotli: number; saved: number }[]): ResourceFinding => {
    const bytes = files.reduce((sum, x) => sum + x.bytes, 0);
    const saved = files.reduce((sum, x) => sum + x.saved, 0);
    const brotli = files.reduce((sum, x) => sum + x.brotli, 0);
    return f({
      id: "compression:1122334455aa", kind: "compression", url: files[0].url, bytes, savedBytes: saved,
      title: `${files.length} text/plain file(s) from example.test sent uncompressed: x, brotli would send y (saves ~z)`,
      details: { host: "example.test", contentType: "text/plain", files: files.length, bytes, brotliBytes: brotli, urls: files.map((x) => x.url), perFile: files },
    });
  };
  const svgFile = { url: `${SITE}/dropdown-menu.svg`, bytes: 54407, brotli: 15000, saved: 39326 };
  const txtFile = { url: `${SITE}/data.txt`, bytes: 9000, brotli: 2000, saved: 7000 };

  it("subtracts the SVG's bytes and saving from its group, and keeps the other file's saving", () => {
    const svg = f({ id: "svg:9f8e7d6c5b4a", kind: "svg", url: svgFile.url, bytes: 54407, savedBytes: 10308, title: "svg: SVGO" });
    const [kept, svgLine] = oneSavingPerFile([group([svgFile, txtFile]), svg]);
    expect(svgLine).toEqual(svg);
    expect(kept.savedBytes).toBe(7000);
    expect(kept.bytes).toBe(9000);
    expect(kept.details?.urls).toEqual([txtFile.url]);
    expect(kept.url).toBe(txtFile.url);
    expect(kept.title).toMatch(/^1 text\/plain file\(s\) from example\.test sent uncompressed: /);
    expect(kept.title).toMatch(/\(saves ~7 KB\)$/);
  });

  it("says in the compression row that the SVG is the optimised file, with the expected line from its own size (radix-website-rc8 2)", () => {
    // The radix case: 54,407 B raw, 19,734 B raw and 4,773 B brotli after the SVGO change. The svg line saves 34,673 raw.
    const radix = { url: svgFile.url, bytes: 54407, brotli: 15081, saved: 39326 };
    const svg = f({ id: "svg:1acd7f773c", kind: "svg", url: svgFile.url, bytes: 54407, savedBytes: 34673, title: "svg dropdown-menu.svg: SVGO", details: { basis: "raw", rawBefore: 54407, rawAfter: 19734, brotliBefore: 15081, brotliAfter: 4773 } });
    const compression = f({
      id: "compression:c43b8e2be8dd7c58", kind: "compression", url: svgFile.url, bytes: 54407, savedBytes: 39326,
      title: "1 image/svg+xml file(s) from example.test sent uncompressed: 53 KB, brotli would send 15 KB (saves ~38 KB)",
      fix: ["enable brotli (or gzip) for image/svg+xml responses from example.test", "expected: 15 KB per view for these files (brotli 11), from 53 KB"],
      details: { host: "example.test", contentType: "image/svg+xml", files: 1, bytes: 54407, brotliBytes: 15081, perFile: [radix] },
    });
    const [kept, svgLine] = oneSavingPerFile([compression, svg]);
    expect(svgLine).toEqual(svg);
    expect(kept.bytes).toBe(19734);
    expect(kept.savedBytes).toBe(19734 - 4773);
    // The two rows add up to the raw file minus its optimised brotli: 34,673 + 14,961 = 49,634 = 54,407 - 4,773.
    expect(svgLine.savedBytes + kept.savedBytes).toBe(54407 - 4773);
    expect(kept.title).toContain("the optimised SVG at its optimised size, after the svg line");
    expect(kept.fix.join("\n")).toContain("expected: 5 KB per view for these files (brotli 11), from 19 KB (the optimised SVG at its optimised size, after the svg line)");
    expect(kept.fix.join("\n")).not.toContain("from 53 KB");
    expect(kept.details?.optimisedUrls).toEqual([svgFile.url]);
  });

  it("keeps an uncompressed SVG in its group at the optimised size, so the two savings add up without overlap (val6 review 5)", () => {
    // The file is sent raw: 54,407 B raw before, 20,000 B raw and 4,000 B brotli after the optimisation.
    const svg = f({ id: "svg:9f8e7d6c5b4a", kind: "svg", url: svgFile.url, bytes: 54407, savedBytes: 34407, title: "svg: SVGO", details: { basis: "raw", rawBefore: 54407, rawAfter: 20000, brotliBefore: 15000, brotliAfter: 4000 } });
    const [kept, svgLine] = oneSavingPerFile([group([svgFile, txtFile]), svg]);
    expect(svgLine).toEqual(svg);
    // The compression line now holds the optimised SVG (raw after minus brotli after) and the text file.
    expect(kept.savedBytes).toBe(16000 + 7000);
    expect(kept.details?.urls).toEqual([svgFile.url, txtFile.url]);
    // SVG line plus compression share of the SVG = raw before minus brotli after: no byte is claimed twice.
    expect(svgLine.savedBytes + 16000).toBe(54407 - 4000);
  });

  it("drops a group that is only the SVG", () => {
    const svg = f({ id: "svg:9f8e7d6c5b4a", kind: "svg", url: svgFile.url, bytes: 54407, savedBytes: 10308, title: "svg: SVGO" });
    expect(oneSavingPerFile([group([svgFile]), svg])).toEqual([svg]);
  });

  it("keeps a group whose files have no SVG line", () => {
    const g = group([txtFile]);
    expect(oneSavingPerFile([g])).toEqual([g]);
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

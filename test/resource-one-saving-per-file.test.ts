import { describe, expect, it } from "vitest";
import { oneSavingPerFile } from "../src/resources/phase.js";
import type { ResourceFinding } from "../src/resources/types.js";

const f = (over: Partial<ResourceFinding>): ResourceFinding =>
  ({ id: "x", kind: "js", url: "https://scripts.example/latest.js", bytes: 4808, savedBytes: 1000, title: "x", fix: [], estimate: true, ...over }) as unknown as ResourceFinding;

describe("oneSavingPerFile: one saving per file (val3 excalidraw 1, radix-website 7)", () => {
  it("keeps the larger of a third-party script's two lines (vendor line and file line on the same URL)", () => {
    const unused = f({ id: "js:unused:a", title: "third-party (ask the vendor): latest.js: 41% unused", savedBytes: 1973 });
    const vendor = f({ id: "js:vendor:b", title: "third-party (ask the vendor): simpleanalyticscdn.com: 5.8 KB per view", bytes: 5894, savedBytes: 1086 });
    const kept = oneSavingPerFile([unused, vendor]);
    expect(kept).toEqual([unused]);
  });

  it("leaves a first-party file's lines alone (its unused and minify lines are separate claims)", () => {
    const a = f({ id: "js:unused:c", url: "https://example.test/app.js", title: "app.js: 30% unused", savedBytes: 900 });
    const b = f({ id: "js:minify:d", url: "https://example.test/app.js", title: "app.js is not minified", savedBytes: 2000 });
    expect(oneSavingPerFile([a, b])).toHaveLength(2);
  });

  it("drops the compression line on an SVG that has an SVGO line (the same bytes on another basis)", () => {
    const svg = f({ id: "svg:1", kind: "svg", url: "https://example.test/dropdown-menu.svg", bytes: 54407, savedBytes: 10308, title: "svg: SVGO" });
    const comp = f({ id: "compression:1", kind: "compression", url: "https://example.test/dropdown-menu.svg", bytes: 54407, savedBytes: 39326, title: "sent uncompressed" });
    expect(oneSavingPerFile([svg, comp])).toEqual([svg]);
  });

  it("keeps the compression line of an SVG that has no SVGO line", () => {
    const comp = f({ id: "compression:2", kind: "compression", url: "https://example.test/logo.svg", bytes: 9000, savedBytes: 5000, title: "sent uncompressed" });
    expect(oneSavingPerFile([comp])).toEqual([comp]);
  });

  it("on a dev server, drops the minify and compression savings (the dev server serves unminified, uncompressed modules)", () => {
    const minify = f({ id: "js:minify:e", url: "https://example.test/a.js", title: "a.js is not minified", savedBytes: 5000 });
    const comp = f({ id: "compression:3", kind: "compression", url: "https://example.test/b.js", title: "sent uncompressed", savedBytes: 3000 });
    const unused = f({ id: "js:unused:f", url: "https://example.test/c.js", title: "c.js: 30% unused", savedBytes: 900 });
    expect(oneSavingPerFile([minify, comp, unused], true)).toEqual([unused]);
    expect(oneSavingPerFile([minify, comp, unused], false)).toHaveLength(3);
  });

  it("on a dev server, one module the server names twice (?v= hashes) keeps one line", () => {
    const a = f({ id: "js:unused:g", url: "https://example.test/x.js?v=3f9cc1f4", title: "x.js: 40% unused", savedBytes: 1200 });
    const b = f({ id: "js:unused:h", url: "https://example.test/x.js?v=f77d669b", title: "x.js: 40% unused", savedBytes: 900 });
    const kept = oneSavingPerFile([a, b], true);
    expect(kept).toEqual([a]);
  });
});

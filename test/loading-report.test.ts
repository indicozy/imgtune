// The Loading group of the text report: loading findings under their own heading, LCP-path first, then by bytes, with the
// see-also line for the no-srcset hints when there are some.
import { describe, expect, it } from "vitest";
import { compareByRank, resourceLinesOf } from "../src/resources/report.js";
import type { ResourceFinding } from "../src/resources/types.js";

const page = "https://site.example/";

function loading(over: Partial<ResourceFinding>): ResourceFinding {
  return {
    id: "loading:x",
    kind: "loading",
    url: page,
    bytes: 0,
    savedBytes: 0,
    estimate: false,
    title: "LCP image: components/hero.tsx:42 is lazy",
    fix: ["remove loading=\"lazy\" and add fetchpriority=\"high\" on the LCP image components/hero.tsx:42"],
    details: { lcpPath: true, viewports: ["iphone-15"] },
    ...over,
  };
}

const compression: ResourceFinding = {
  id: "compression:a",
  kind: "compression",
  url: `${page}app.js`,
  bytes: 60_000,
  savedBytes: 49 * 1024,
  estimate: false,
  title: "text/javascript 60 KB, uncompressed",
  fix: ["enable brotli"],
};

describe("the Loading group in the text report", () => {
  it("puts loading findings under a Loading heading, after the other rows", () => {
    const lines = resourceLinesOf([compression, loading({})], (text) => text);
    const heading = lines.indexOf("  Loading");
    expect(heading).toBeGreaterThan(0);
    expect(lines[1]).toMatch(/^ {4}compression: /);
    expect(lines.slice(heading + 1)[0]).toMatch(/^ {4}LCP image: components\/hero\.tsx:42 is lazy$/);
    expect(lines.slice(heading + 1)[1]).toMatch(/^ {6}fix: remove loading="lazy"/);
  });

  it("sorts the LCP-path findings first, then by bytes", () => {
    const small = loading({ id: "loading:small", title: "video a.mp4: preload=auto", savedBytes: 600 * 1024, details: { viewports: ["desktop"] } });
    const lcp = loading({ id: "loading:lcp", title: "LCP image: hero is lazy", savedBytes: 0 });
    const big = loading({ id: "loading:big", title: "video b.mp4: preload=auto", savedBytes: 2400 * 1024, details: { viewports: ["desktop"] } });
    const titles = resourceLinesOf([small, lcp, big], (text) => text)
      .filter((line) => /^ {4}\S/.test(line) && !line.includes("resources:"))
      .map((line) => line.trim());
    expect(titles.map((t) => t.split(/\s{2}saves|$/)[0])).toEqual(["LCP image: hero is lazy", "video b.mp4: preload=auto", "video a.mp4: preload=auto"]);
  });

  it("links the no-srcset hints from the Loading group with one line, when such hints exist", () => {
    const with_ = resourceLinesOf([loading({})], (text) => text, { srcsetHints: true });
    expect(with_[with_.length - 1]).toBe("    see also: missing srcset on small slots");
    const without = resourceLinesOf([loading({})], (text) => text);
    expect(without.some((line) => line.includes("see also"))).toBe(false);
  });

  it("does not show the see-also line without a Loading group", () => {
    expect(resourceLinesOf([compression], (text) => text, { srcsetHints: true }).some((line) => line.includes("see also"))).toBe(false);
  });

  it("keeps the eight-row limit for the other kinds and counts loading rows apart", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...compression, id: `compression:${i}`, savedBytes: 10 * 1024 }));
    const lines = resourceLinesOf([...many, loading({})], (text) => text);
    expect(lines).toContain("    ... 1 more in the JSON (resources)");
    expect(lines).toContain("  Loading");
  });
});

describe("compareByRank: the LCP-path findings survive a cut list", () => {
  it("puts an LCP-path finding that saves nothing before the largest savings", () => {
    const lcp = loading({ id: "loading:lcp", savedBytes: 0 });
    const ranked = [compression, lcp].sort(compareByRank);
    expect(ranked[0]).toBe(lcp);
  });

  it("keeps the LCP-path finding in the first rows when the list is cut to a few", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...compression, id: `compression:${i}`, savedBytes: (20 + i) * 1024 }));
    const lcp = loading({ id: "loading:lcp", savedBytes: 0 });
    expect([...many, lcp].sort(compareByRank).slice(0, 8)).toContain(lcp);
  });
});

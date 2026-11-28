// The diff result and its views (result.ts): the headline and summary numbers, the gate, the terminal and Markdown lines (touched
// collapsed in the comment), the JSON object (no rendered lines), and the hints --diff lines.
import { describe, expect, it } from "vitest";
import type { Classified } from "../../src/diff/classify.js";
import { commentText, diffHintLines, diffJson, diffLines, headlineOf, overAddedLimit, summaryOf, type DiffRun } from "../../src/diff/result.js";

const item = (key: string, page: string, extra: Record<string, unknown> = {}) => ({ key, page, bytesPerView: 0, saving: 0, ...extra });
const row = (cls: Classified["class"], delta: number, extra: Record<string, unknown> = {}, key = `k-${cls}-${Math.abs(delta)}`): Classified => ({
  class: cls,
  delta,
  item: item(key, "https://s.example/a", extra) as Classified["item"],
});

const run = (findings: Classified[], over: Partial<DiffRun> = {}): DiffRun => ({
  base: "base-scan .imgtune/check/base",
  head: "https://s.example",
  since: "origin/main",
  pages: [
    { url: "https://s.example/a", reasons: ["route file app/a/page.tsx"] },
    { url: "https://s.example/b", reasons: ["agent"] },
  ],
  findings,
  unmapped: [{ file: "lib/x.ts", why: "not a page file" }],
  capped: [{ url: "https://s.example/c", reasons: ["route file app/c/page.tsx"] }],
  siteWide: [],
  noBase: false,
  ...over,
});

const KB = 1024;

describe("the summary and the headline", () => {
  const r = run([
    row("added", 4 * KB),
    row("grew", 2 * KB),
    row("fixed", -3 * KB),
    row("touched", 0),
    row("untouched", 0),
    row("failed", -9 * KB),
  ]);

  it("counts each class, sums added and grew, and sums fixed without failed", () => {
    expect(summaryOf(r)).toMatchObject({ pages: 2, added: 1, grew: 1, fixed: 1, touched: 1, untouched: 1, failed: 1, addedKB: 6, fixedKB: 3 });
  });

  it("writes the first line in the agreed form", () => {
    expect(headlineOf(summaryOf(r))).toBe("This change: +6.0 KB per view on 2 pages (added 1, grew 1), fixed 3.0 KB");
  });

  it("gates on the added and grew KB only, and not with no limit", () => {
    expect(overAddedLimit(summaryOf(r), 5)).toBe(true);
    expect(overAddedLimit(summaryOf(r), 6)).toBe(false);
    expect(overAddedLimit(summaryOf(r), undefined)).toBe(false);
  });
});

describe("the text and Markdown lines", () => {
  const withDetail = row("added", 4 * KB, { detail: ["1. <img> hero.jpg at src/Hero.tsx:12", "   saves 4.0 KB"] }, "img-hero");
  const r = run([withDetail, row("touched", 0, {}, "img-touched"), row("untouched", 0, {}, "img-quiet")], { siteWide: [{ file: "package.json", reason: "package.json" }] });

  it("says the site-wide pages are a sample of N of M URLs when the sample is diffed", () => {
    const sampled = run([], { siteWide: [{ file: "package.json", reason: "package.json" }], sample: { sampled: 3, listed: 40 } });
    expect(diffLines(sampled, "text")).toContain("Site-wide (the pages are a sample: 3 of 40 URL(s)):");
    expect(diffJson(sampled).sample).toEqual({ sampled: 3, listed: 40 });
    expect(diffJson(r).sample).toBeUndefined();
  });

  it("leads with the headline, then the added findings with their hint lines", () => {
    const lines = diffLines(r, "text");
    expect(lines[0]).toBe("This change: +4.0 KB per view on 2 pages (added 1, grew 0), fixed 0.0 KB");
    expect(lines).toContain("Added (1):");
    expect(lines).toContain("  1. <img> hero.jpg at src/Hero.tsx:12");
    expect(lines.join("\n")).toContain("1 untouched finding(s), not listed.");
    expect(lines.join("\n")).toContain("Site-wide");
    expect(lines.join("\n")).toContain("Changed, not mapped to a page:");
    expect(lines.join("\n")).toContain("Over --max-pages (not scanned): 1");
  });

  it("puts touched findings in a collapsed block in the Markdown comment", () => {
    const md = diffLines(r, "markdown").join("\n");
    expect(md.startsWith("## This change:")).toBe(true);
    expect(md).toContain("<details>");
    expect(md).toContain("<summary>In code you touched (fix while you're here): 1</summary>");
    expect(md.indexOf("<details>")).toBeLessThan(md.indexOf("</details>"));
  });

  it("says so when there is no base", () => {
    const lines = diffLines(run([row("touched", 0)], { noBase: true, base: "none" }), "text");
    expect(lines[1]).toBe("base: none (touched and untouched only: no base to compare with)");
  });

  it("keeps a page-derived key inside a code span, so it cannot format or link the Markdown", () => {
    const md = diffLines(run([row("added", KB, {}, "*bold* [x](y)")]), "markdown").join("\n");
    expect(md).toContain("`*bold* [x](y)`");
  });
});

describe("the PR comment text", () => {
  it("keeps a short comment as it is, and cuts a long one at a line, with a note", () => {
    expect(commentText("short")).toBe("short");
    const long = Array.from({ length: 5000 }, (_, i) => `line ${i} ${"x".repeat(20)}`).join("\n");
    const cut = commentText(long, 2000);
    expect(cut.length).toBeLessThanOrEqual(2000);
    expect(cut).toContain("The rest is in the run folder");
    expect(cut.split("\n\n")[0].split("\n").every((line) => line.startsWith("line "))).toBe(true);
  });
});

describe("the JSON and hints --diff", () => {
  it("writes the agreed object, and leaves the rendered lines out of each item", () => {
    const r = run([row("added", KB, { detail: ["lines"] }, "img-x")]);
    const json = diffJson(r);
    expect(Object.keys(json).sort()).toEqual(["base", "capped", "findings", "head", "pages", "since", "siteWide", "unmapped"]);
    expect(json.findings[0]).toEqual({ class: "added", delta: KB, item: { key: "img-x", page: "https://s.example/a", bytesPerView: 0, saving: 0 } });
    expect(json.since).toBe("origin/main");
  });

  it("prints only the added, grew and touched findings for hints --diff", () => {
    const lines = diffHintLines(run([row("untouched", 0, {}, "u"), row("added", KB, {}, "a"), row("fixed", -KB, {}, "f"), row("touched", 0, {}, "t")]));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["added:", "touched:"]);
  });
});

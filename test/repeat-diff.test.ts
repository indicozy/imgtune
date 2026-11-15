// The repeat comparison (repeat-diff.ts): two scan folders of the same URLs, compared page by page. The folders are
// fixtures in test/fixtures/repeat-diff, page JSONs as scan --out writes them, read with readPages.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareRuns, summarizePage, type PageSummary } from "../src/repeat-diff.js";
import { readPages } from "../src/summary.js";
import type { PageResult } from "../src/remote.js";

const FIXTURES = join(import.meta.dirname, "fixtures", "repeat-diff");

async function summariesOf(run: "run-a" | "run-b"): Promise<PageSummary[]> {
  return (await readPages(join(FIXTURES, run))).map(summarizePage);
}

describe("summarizePage", () => {
  it("splits the wasted total into image (exact + est.), video (saveable) and resources, with the image URLs", async () => {
    // same.json: image 1000 bytes x 30 % = 300; video saveable 400 (the resolution step 400 of 800 bytes per view); resources 250.
    const same = (await summariesOf("run-a")).find((p) => p.url === "http://h/same/")!;
    expect(same.image).toBeCloseTo(300, 6);
    expect(same.video).toBeCloseTo(400, 6);
    expect(same.resources).toBe(250);
    expect(same.total).toBeCloseTo(950, 6);
    expect(same.imageUrls).toEqual(["/hero.jpg"]);
  });

  it("gives zero parts for a page without a measurement", () => {
    const page = { url: "http://h/broken/", status: "broken", images: [], videos: [], resources: [] } as unknown as PageResult;
    expect(summarizePage(page)).toMatchObject({ image: 0, video: 0, resources: 0, total: 0, imageUrls: [] });
  });
});

describe("compareRuns over two fixture folders", () => {
  it("matches pages by URL and lists the pages present in one run only", async () => {
    const report = compareRuns(await summariesOf("run-a"), await summariesOf("run-b"));
    expect(report.pages.map((p) => p.url).sort()).toEqual(["http://h/drift/", "http://h/same/", "http://h/variant/"]);
    expect(report.onlyInA).toEqual(["http://h/only-a/"]);
    expect(report.onlyInB).toEqual(["http://h/only-b/"]);
  });

  it("gives each page its totals, its parts, the absolute and relative difference", async () => {
    const report = compareRuns(await summariesOf("run-a"), await summariesOf("run-b"));
    const drift = report.pages.find((p) => p.url === "http://h/drift/")!;
    expect(drift.total.a).toBeCloseTo(200, 6);
    expect(drift.total.b).toBeCloseTo(250, 6);
    expect(drift.total.diff).toBeCloseTo(50, 6);
    // Relative to the larger of the two totals: 50 of 250 is 20 %.
    expect(drift.relDiff).toBeCloseTo(20, 6);
    expect(drift.image.a).toBeCloseTo(200, 6);
    expect(drift.image.b).toBeCloseTo(250, 6);
    expect(drift.video.diff).toBe(0);
    expect(drift.resources.diff).toBe(0);
    expect(drift.variant).toBe(false);
  });

  it("flags a page whose image URL set differs as page-variant, and leaves it out of the 90th percentile", async () => {
    const report = compareRuns(await summariesOf("run-a"), await summariesOf("run-b"));
    const variant = report.pages.find((p) => p.url === "http://h/variant/")!;
    expect(variant.variant).toBe(true);
    expect(report.summary.variants).toBe(1);
    // Non-variant pages: "same" (0 %) and "drift" (20 %). The 90th percentile interpolates between them: 0 + 0.9 x 20.
    expect(report.summary.pages).toBe(3);
    expect(report.summary.exactRepeats).toBe(1);
    expect(report.summary.p90RelativeDiff).toBeCloseTo(18, 6);
  });
});

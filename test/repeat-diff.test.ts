// The repeat comparison (repeat-diff.ts): two scan folders of the same URLs, compared page by page. The folders are
// fixtures in test/fixtures/repeat-diff, page JSONs as scan --out writes them, read with readPages.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareRuns, summarizePage, type PageSummary } from "../src/repeat-diff.js";
import { readPages, readRunPages } from "../src/summary.js";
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

  it("leaves a favicon out of the per-view resource sum: it is fetched once per site", () => {
    const icon = { id: "favicon:a", kind: "favicon", url: "http://h/favicon.ico", bytes: 15000, savedBytes: 14000, estimate: false, title: "favicon", fix: [] };
    const css = { id: "compression:b", kind: "compression", url: "http://h/a.css", bytes: 9000, savedBytes: 4000, estimate: false, title: "css", fix: [] };
    const page = { url: "http://h/p/", status: "ok", images: [], videos: [], resources: [icon, css] } as unknown as PageResult;
    expect(summarizePage(page).resources).toBe(4000);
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

describe("page-variant from the image URL set hash", () => {
  /** A page summary with no parts: only the URL set and its hash matter here. */
  const summary = (url: string, imageUrls: string[], imageUrlSetHash?: string): PageSummary => ({
    url,
    total: 0,
    image: 0,
    video: 0,
    resources: 0,
    imageUrls,
    ...(imageUrlSetHash !== undefined ? { imageUrlSetHash } : {}),
  });

  it("uses the hashes when both pages have one: different hashes is a variant, equal hashes is not", () => {
    const report = compareRuns(
      [summary("http://h/x/", ["/a.jpg"], "h1"), summary("http://h/y/", ["/a.jpg"], "h2")],
      [summary("http://h/x/", ["/b.jpg"], "h9"), summary("http://h/y/", ["/a.jpg", "/z.jpg"], "h2")],
    );
    expect(report.pages.find((p) => p.url === "http://h/x/")!.variant).toBe(true);
    expect(report.pages.find((p) => p.url === "http://h/y/")!.variant).toBe(false);
    expect(report.summary.variants).toBe(1);
  });

  it("falls back to comparing the URL sets when either page has no hash", () => {
    const report = compareRuns(
      [summary("http://h/x/", ["/a.jpg"], "h1"), summary("http://h/y/", ["/a.jpg"])],
      [summary("http://h/x/", ["/a.jpg"]), summary("http://h/y/", ["/b.jpg"])],
    );
    // x: one side has no hash, so the URL sets decide (equal, not a variant); y: the URL sets differ.
    expect(report.pages.find((p) => p.url === "http://h/x/")!.variant).toBe(false);
    expect(report.pages.find((p) => p.url === "http://h/y/")!.variant).toBe(true);
  });

  it("carries the hash from the page JSON into the summary", () => {
    const page = { url: "http://h/x/", status: "ok", images: [], videos: [], resources: [], imageUrlSetHash: "abc" } as unknown as PageResult;
    expect(summarizePage(page).imageUrlSetHash).toBe("abc");
  });
});

describe("the fallback URL set has the hash's scope", () => {
  it("keeps the hidden <img> records and leaves out the CSS background layers", () => {
    const rec = (src: string, kind?: "css-background") => ({ ...(kind ? { kind } : {}), current: { src, srcsetCandidates: [] } });
    const page = {
      url: "http://h/x/",
      status: "ok",
      images: [rec("/shown.jpg"), rec("/hidden.jpg"), rec("/bg.png", "css-background")],
      videos: [],
      resources: [],
    } as unknown as PageResult;
    expect(summarizePage(page).imageUrls).toEqual(["/hidden.jpg", "/shown.jpg"]);
  });
});

describe("readRunPages: failed pages in a scan folder", () => {
  it("lists a failed or blocked page with its status and reads the ok page, without an error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "imgtune-repeat-"));
    const ok = JSON.parse(readFileSync(join(FIXTURES, "run-a", (await readdir(join(FIXTURES, "run-a"))).find((n) => n.endsWith(".json"))!), "utf8"));
    writeFileSync(join(dir, "ok.json"), JSON.stringify(ok));
    const failed = { url: "https://example.com/failed/", status: "failed", complete: true, error: "page.goto: net::ERR_FAILED\nCall log:\n  - navigating" };
    writeFileSync(join(dir, "failed.json"), JSON.stringify(failed));
    const blocked = { url: "https://example.com/blocked/", status: "blocked", complete: true, error: "challenge at iphone-15 (HTTP 202)" };
    writeFileSync(join(dir, "blocked.json"), JSON.stringify(blocked));

    const run = await readRunPages(dir);
    expect(run.pages.map((p) => p.url)).toEqual([ok.url]);
    // In file-name order (blocked.json, then failed.json).
    expect(run.failed).toEqual([
      { url: "https://example.com/blocked/", status: "blocked", error: "challenge at iphone-15 (HTTP 202)" },
      { url: "https://example.com/failed/", status: "failed", error: "page.goto: net::ERR_FAILED" },
    ]);
  });
});

describe("time-limited assets: the cut in compareRuns", () => {
  /** A hand-made page summary: its video parts per file (video = their sum), and its time-limited assets. */
  const page = (url: string, views: Record<string, number>, extra: Partial<PageSummary> = {}): PageSummary => {
    const video = Object.values(views).reduce((total, v) => total + v, 0);
    return { url, total: video, image: 0, video, resources: 0, imageUrls: [], videoFileViews: views, timeLimited: [], ...extra };
  };

  it("leaves a time-limited video's saving out of both totals, so a time limit in run A reads as an exact repeat", () => {
    // Run A's encode of /clip.mp4 hit the time limit (no saving); run B's finished with 400 bytes saved per view.
    const a = [page("http://h/v/", { "/clip.mp4": 0, "/other.mp4": 100 }, { timeLimited: [{ kind: "video", url: "/clip.mp4" }] })];
    const b = [page("http://h/v/", { "/clip.mp4": 400, "/other.mp4": 100 })];
    const report = compareRuns(a, b);
    const [p] = report.pages;
    expect(p.total).toEqual({ a: 100, b: 100, diff: 0 });
    // The cut file is left out of both: run A keeps /other.mp4 (100), run B keeps /other.mp4 too (100).
    expect(p.video).toEqual({ a: 100, b: 100, diff: 0 });
    expect(p.timeLimited).toEqual([{ kind: "video", url: "/clip.mp4" }]);
    expect(p.timeLimitedCut).toBe(1);
    expect(report.summary.exactRepeats).toBe(1);
    expect(report.summary.timeLimited).toBe(1);
    expect(report.summary.timeLimitedAssets).toBe(1);
    expect(report.summary.timeLimitedCut).toBe(1);
    expect(report.summary.timeLimitedList).toEqual([{ url: "http://h/v/", assets: [{ kind: "video", url: "/clip.mp4" }] }]);
  });

  it("cuts from both runs when the time limit is in run B, not in run A", () => {
    const a = [page("http://h/v/", { "/clip.mp4": 400, "/other.mp4": 100 })];
    const b = [page("http://h/v/", { "/clip.mp4": 0, "/other.mp4": 100 }, { timeLimited: [{ kind: "video", url: "/clip.mp4" }] })];
    const report = compareRuns(a, b);
    expect(report.pages[0].total).toEqual({ a: 100, b: 100, diff: 0 });
    expect(report.pages[0].timeLimitedCut).toBe(1);
  });

  it("keeps a difference that no time limit explains, and lists no time-limited page", () => {
    const a = [page("http://h/v/", { "/clip.mp4": 0, "/other.mp4": 100 })];
    const b = [page("http://h/v/", { "/clip.mp4": 400, "/other.mp4": 100 })];
    const report = compareRuns(a, b);
    expect(report.pages[0].total.diff).toBe(400);
    expect(report.summary.exactRepeats).toBe(0);
    expect(report.summary.timeLimited).toBe(0);
    expect(report.summary.timeLimitedAssets).toBe(0);
    expect(report.summary.timeLimitedCut).toBe(0);
    expect(report.summary.timeLimitedList).toEqual([]);
  });

  it("lists a time-limited animated image with its URL and cuts nothing for it, its encode being outside the totals", () => {
    const image = { kind: "image" as const, url: "/anim.gif" };
    const report = compareRuns([page("http://h/i/", {}, { timeLimited: [image] })], [page("http://h/i/", {})]);
    expect(report.pages[0].total.diff).toBe(0);
    expect(report.pages[0].timeLimited).toEqual([image]);
    expect(report.pages[0].timeLimitedCut).toBe(0);
    expect(report.summary.timeLimited).toBe(1);
    expect(report.summary.timeLimitedAssets).toBe(1);
    expect(report.summary.timeLimitedCut).toBe(0);
    expect(report.summary.exactRepeats).toBe(1);
  });
});

describe("summarizePage: the time-limited assets", () => {
  it("flags a video file when any of its records is time-limited (before the per-file dedup) and an image whose animated encode is", () => {
    const videos = [
      { page: "http://h/x/", src: "/clip.mp4", bytes: { perView: 900, perPlay: 900 }, notEncoded: "time-limit" },
      { page: "http://h/x/", src: "/clip.mp4", bytes: { perView: 100, perPlay: 100 } },
      { page: "http://h/x/", src: "/ok.mp4", bytes: { perView: 50, perPlay: 50 } },
    ];
    const images = [
      { current: { src: "/anim.gif", srcsetCandidates: [] }, fix: { animated: { notEncoded: "time-limit" } } },
      { current: { src: "/still.jpg", srcsetCandidates: [] }, fix: {} },
    ];
    const summary = summarizePage({ url: "http://h/x/", status: "ok", videos, images, resources: [] } as unknown as PageResult);
    expect(summary.timeLimited).toEqual([
      { kind: "image", url: "/anim.gif" },
      { kind: "video", url: "/clip.mp4" },
    ]);
    expect(Object.keys(summary.videoFileViews ?? {}).sort()).toEqual(["/clip.mp4", "/ok.mp4"]);
  });

  it("lists nothing for a page with no time limit", () => {
    const summary = summarizePage({ url: "http://h/x/", status: "ok", videos: [], images: [], resources: [] } as unknown as PageResult);
    expect(summary.timeLimited).toEqual([]);
  });
});

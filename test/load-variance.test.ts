// `imgtune run` re-checks the outlier pages once, and marks the pages whose image bytes change between the two loads (see
// load-variance.ts). These are the pure rules: the outlier pick, the 20% comparison, the cap and the mark.
import { describe, expect, it } from "vitest";
import { markVaries, medianOf, RECHECK_CAP, recheckUrls, variesBetweenLoads } from "../src/load-variance.js";
import type { PageResult } from "../src/remote.js";

const SITE = "https://shop.example";
const KB = 1024;
const typeOf = (url: string) => (url.includes("/p/") ? "product" : "other");

/** A measured page: its image bytes per view, and one image per entry of `images` (url and bytes), in one viewport. */
function page(url: string, bytes: number, images: { url: string; bytes: number }[] = [{ url: `${url}/hero.jpg`, bytes }]): PageResult {
  return {
    url,
    status: "ok",
    page: { meanImageBytes: bytes, exactPct: 0, exactEstPct: 0, fixablePct: 0, sharpnessKB: 0 },
    perViewport: { desktop: { imageBytes: bytes, images: images.map((i) => ({ ...i, kind: "plain" })) } },
  } as unknown as PageResult;
}

/** A small product page with `count` pages of the same weight, so the type's median is that weight. */
function products(count: number, bytes: number, prefix = "p"): PageResult[] {
  return Array.from({ length: count }, (_, i) => page(`${SITE}/p/${prefix}${i}`, bytes, [{ url: `${SITE}/p/${prefix}${i}/a.jpg`, bytes: Math.floor(bytes / 2) }, { url: `${SITE}/p/${prefix}${i}/b.jpg`, bytes: Math.ceil(bytes / 2) }]));
}

describe("medianOf", () => {
  it("is the middle value, or the mean of the two middle values", () => {
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("recheckUrls", () => {
  it("picks a page above twice its route type's median, from a type with at least three measured pages", () => {
    const results = [...products(3, 100 * KB), page(`${SITE}/p/big`, 300 * KB, [{ url: "a", bytes: 150 * KB }, { url: "b", bytes: 150 * KB }])];
    expect(recheckUrls(results, typeOf)).toEqual([`${SITE}/p/big`]);
  });

  it("does not judge a type with fewer than three measured pages by its median", () => {
    const results = [page(`${SITE}/p/a`, 100 * KB), page(`${SITE}/p/big`, 900 * KB, [{ url: "x", bytes: 300 * KB }, { url: "y", bytes: 600 * KB }])];
    // The big page's single image is 2/3 of its bytes and over 500 KB, so it is picked by the single-image rule, not the median.
    expect(recheckUrls(results, typeOf)).toEqual([`${SITE}/p/big`]);
    const small = [page(`${SITE}/p/a`, 100 * KB), page(`${SITE}/p/b`, 900 * KB, [{ url: "x", bytes: 450 * KB }, { url: "y", bytes: 450 * KB }])];
    expect(recheckUrls(small, typeOf)).toEqual([]);
  });

  it("picks a page where one image is at least half of the bytes and at least 500 KB, in any route type", () => {
    const banner = page(`${SITE}/home`, 2.9 * 1024 * KB, [{ url: `${SITE}/banner.gif`, bytes: 2.86 * 1024 * KB }, { url: `${SITE}/logo.png`, bytes: 40 * KB }]);
    const small = page(`${SITE}/c/small`, 200 * KB, [{ url: `${SITE}/c/a.jpg`, bytes: 100 * KB }, { url: `${SITE}/c/b.jpg`, bytes: 100 * KB }]);
    expect(recheckUrls([banner, small], typeOf)).toEqual([`${SITE}/home`]);
  });

  it("does not pick a single image under 500 KB, even when it is most of the bytes", () => {
    const light = page(`${SITE}/c/light`, 300 * KB, [{ url: `${SITE}/c/x.jpg`, bytes: 290 * KB }, { url: `${SITE}/c/y.jpg`, bytes: 10 * KB }]);
    expect(recheckUrls([light], typeOf)).toEqual([]);
  });

  it("skips pages that did not measure, and returns nothing when there are no outliers", () => {
    const broken = { url: `${SITE}/p/broken`, status: "broken" } as unknown as PageResult;
    expect(recheckUrls([broken, ...products(3, 100 * KB)], typeOf)).toEqual([]);
  });

  it("caps the re-checks at twenty pages, largest first", () => {
    const heavy = Array.from({ length: 25 }, (_, i) => page(`${SITE}/c/h${i}`, (600 + i) * KB, [{ url: `${SITE}/c/h${i}.gif`, bytes: (600 + i) * KB }]));
    const picked = recheckUrls(heavy, typeOf);
    expect(RECHECK_CAP).toBe(20);
    expect(picked).toHaveLength(20);
    expect(picked[0]).toBe(`${SITE}/c/h24`);
    expect(picked[19]).toBe(`${SITE}/c/h5`);
  });
});

describe("variesBetweenLoads", () => {
  const banner = `${SITE}/banner.gif`;

  it("marks a page whose image bytes differ by more than 20% of the larger load, with the images of one load only", () => {
    const first = page(`${SITE}/p/x`, 3 * 1024 * KB, [{ url: banner, bytes: 2.86 * 1024 * KB }, { url: `${SITE}/a.jpg`, bytes: 100 * KB }]);
    const second = page(`${SITE}/p/x`, 200 * KB, [{ url: `${SITE}/a.jpg`, bytes: 100 * KB }]);
    const mark = variesBetweenLoads(first, second);
    expect(mark).toEqual({ loads: [3 * 1024 * KB, 200 * KB], images: [banner] });
  });

  it("does not mark two loads that differ by 20% or less of the larger one", () => {
    const first = page(`${SITE}/p/x`, 100 * KB);
    expect(variesBetweenLoads(first, page(`${SITE}/p/x`, 80 * KB))).toBeNull();
    expect(variesBetweenLoads(first, page(`${SITE}/p/x`, 79 * KB))).not.toBeNull();
  });

  it("names at most five images, the largest first", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ url: `${SITE}/i${i}.jpg`, bytes: (i + 1) * KB }));
    const first = page(`${SITE}/p/x`, 100 * KB, many);
    const second = page(`${SITE}/p/x`, 1 * KB);
    const mark = variesBetweenLoads(first, second);
    expect(mark?.images).toEqual([`${SITE}/i6.jpg`, `${SITE}/i5.jpg`, `${SITE}/i4.jpg`, `${SITE}/i3.jpg`, `${SITE}/i2.jpg`]);
  });

  it("marks nothing when the second load did not measure", () => {
    const first = page(`${SITE}/p/x`, 3 * 1024 * KB);
    const broken = { url: `${SITE}/p/x`, status: "failed" } as unknown as PageResult;
    expect(variesBetweenLoads(first, broken)).toBeNull();
  });

  it("keeps the first load's numbers when it marks the page", () => {
    const first = page(`${SITE}/p/x`, 3 * 1024 * KB);
    const marked = markVaries(first, { loads: [3 * 1024 * KB, 0], images: [] });
    expect(marked.page?.meanImageBytes).toBe(3 * 1024 * KB);
    expect(marked.variesBetweenLoads).toEqual({ loads: [3 * 1024 * KB, 0], images: [] });
  });
});

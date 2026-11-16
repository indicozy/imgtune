// The diff items of a page (items.ts): images keyed by the locate join key with their per-view bytes and saving, videos by
// URL, resources by kind and URL with the id suffix, public/ assets named, failed pages without items.
import { describe, expect, it } from "vitest";
import type { PageResult } from "../../src/remote.js";
import { diffItemsOf } from "../../src/diff/items.js";

const PAGE = "https://shop.example/blog/a";
const REPO = new Set(["public/hero.jpg", "public/font.woff2"]);

const imageRecord = (over: Record<string, unknown> = {}) => ({
  id: "img-1",
  page: PAGE,
  locator: { component: ["Hero"], file: "src/Hero.tsx", line: 12, selector: "img.hero", urlPattern: "/hero.jpg" },
  tunable: { width: true, quality: true },
  current: { src: "https://shop.example/hero.jpg", srcsetCandidates: [] },
  perViewport: [
    { viewport: "mobile", dpr: 2, renderedCssPx: 300, neededPx: 600, servedBytes: 100_000 },
    { viewport: "desktop", dpr: 1, renderedCssPx: 800, neededPx: 800, servedBytes: 300_000 },
    { viewport: "tablet", dpr: 1, renderedCssPx: 0, neededPx: 0, servedBytes: 0, skipped: "hidden" },
  ],
  fix: { bytes: { saved: 40_000, addedForSharpness: 0 } },
  evidence: { rung: "measured-harness", notes: [] },
  ...over,
});

const pageOf = (over: Partial<PageResult> = {}): PageResult =>
  ({ url: PAGE, status: "ok", images: [], videos: [], resources: [], ...over }) as unknown as PageResult;

describe("diffItemsOf: images with no URL", () => {
  // An image with no src, srcset or URL pattern has the empty join key: it must not join every other such image.
  const noUrl = (line: number, file = "src/Card.tsx") =>
    imageRecord({ id: `n-${line}`, locator: { component: ["Card"], file, line }, current: { src: "", srcsetCandidates: [] } });

  it("keys an image with no URL by its file and line, so two such images get two keys", () => {
    const items = diffItemsOf(pageOf({ images: [noUrl(75) as never, noUrl(84) as never] }), { page: PAGE, repoFiles: REPO });
    expect(items.map((i) => i.key)).toEqual(["at:src/Card.tsx:75", "at:src/Card.tsx:84"]);
    expect(items.every((i) => i.unjoinable !== true)).toBe(true);
  });

  it("marks an image with no URL and no file as unjoinable, with the empty key", () => {
    const [item] = diffItemsOf(pageOf({ images: [imageRecord({ current: { src: "", srcsetCandidates: [] }, locator: { component: [] } }) as never] }), {
      page: PAGE,
      repoFiles: REPO,
    });
    expect(item).toMatchObject({ key: "", unjoinable: true });
  });

  it("marks a video with no source as unjoinable, and keys a video with a source by its URL", () => {
    const video = (src: string) => ({
      id: `v-${src || "none"}`,
      page: PAGE,
      locator: { component: [], file: "src/Clip.tsx", line: 3 },
      src,
      bytes: { perView: 10, perPlay: 10, perViewBasis: "observed", browserDependent: false, fullBytesKnown: true },
      perViewport: [],
      levers: { info: [] },
    });
    const items = diffItemsOf(pageOf({ videos: [video("") as never, video("https://shop.example/a.mp4") as never] }), { page: PAGE, repoFiles: REPO });
    expect(items[0]).toMatchObject({ key: "", unjoinable: true });
    expect(items[1]).toMatchObject({ key: "video:https://shop.example/a.mp4" });
    expect(items[1].unjoinable).toBeUndefined();
  });
});

describe("diffItemsOf: images", () => {
  it("keys an image by its join key, with the mean bytes per view and the saving, and its file and line", () => {
    const [item] = diffItemsOf(pageOf({ images: [imageRecord() as never] }), { page: PAGE, repoFiles: REPO });
    expect(item).toMatchObject({
      page: PAGE,
      bytesPerView: 200_000,
      saving: 40_000,
      file: "src/Hero.tsx",
      line: 12,
      assetPath: "public/hero.jpg",
    });
    expect(item.key).toContain("hero.jpg");
  });

  it("names no asset when the repo has no public file for the URL, and skips a video poster", () => {
    const items = diffItemsOf(
      pageOf({ images: [imageRecord({ current: { src: "https://cdn.example/x.jpg", srcsetCandidates: [] } }) as never, imageRecord({ id: "p", poster: true }) as never] }),
      { page: PAGE, repoFiles: REPO },
    );
    expect(items).toHaveLength(1);
    expect(items[0].assetPath).toBeUndefined();
  });
});

describe("diffItemsOf: videos and resources", () => {
  it("keys a video by its URL", () => {
    const video = {
      id: "v1",
      page: PAGE,
      locator: { component: [], file: "src/Clip.tsx", line: 3 },
      src: "https://shop.example/clip.mp4",
      bytes: { perView: 5_000_000, perPlay: 5_000_000, perViewBasis: "observed", browserDependent: false, fullBytesKnown: true },
      perViewport: [],
      levers: { info: [] },
    };
    const [item] = diffItemsOf(pageOf({ videos: [video as never] }), { page: PAGE, repoFiles: REPO });
    expect(item).toMatchObject({ key: "video:https://shop.example/clip.mp4", bytesPerView: 5_000_000, file: "src/Clip.tsx", line: 3 });
  });

  it("keys a resource by its kind and URL, with the id suffix when a URL has several findings", () => {
    const finding = (id: string, kind: string) => ({
      id,
      kind,
      url: "https://shop.example/app.js",
      bytes: 90_000,
      savedBytes: 30_000,
      estimate: true,
      title: "js app.js: unused code",
      fix: ["split the route"],
      locator: { file: "src/app.js", line: 1 },
    });
    const items = diffItemsOf(pageOf({ resources: [finding("js:abc", "js") as never, finding("js:abc:2", "js") as never, finding("loading:zzz", "loading") as never] }), {
      page: PAGE,
      repoFiles: REPO,
    });
    expect(items.map((i) => i.key)).toEqual([
      "js:https://shop.example/app.js",
      "js:https://shop.example/app.js:2",
      "loading:https://shop.example/app.js",
    ]);
    expect(items[0]).toMatchObject({ bytesPerView: 90_000, saving: 30_000, file: "src/app.js", line: 1, detail: ["js app.js: unused code", "split the route"] });
  });

  it("keys a font family by its id, so it never shares a key with the face file that is its first URL", () => {
    const base = { id: "font:2cb33a87cc03", kind: "font", url: "https://shop.example/a.woff2", bytes: 50_000, savedBytes: 0, estimate: false, title: "face", fix: [] };
    const family = { id: "font:e7b07b8463ce-family", kind: "font", url: "https://shop.example/a.woff2", bytes: 292_396, savedBytes: 0, estimate: false, title: "family", fix: [] };
    const items = diffItemsOf(pageOf({ resources: [base as never, family as never] }), { page: PAGE, repoFiles: REPO });
    expect(items.map((i) => i.key)).toEqual(["font:https://shop.example/a.woff2", "font:font:e7b07b8463ce-family"]);
    expect(new Set(items.map((i) => i.key)).size).toBe(2);
  });

  it("names a font under public/ as the asset its resource is", () => {
    const font = { id: "font:f1", kind: "font", url: "https://shop.example/font.woff2", bytes: 1, savedBytes: 0, estimate: false, title: "font", fix: [] };
    const [item] = diffItemsOf(pageOf({ resources: [font as never] }), { page: PAGE, repoFiles: REPO });
    expect(item.assetPath).toBe("public/font.woff2");
  });
});

describe("diffItemsOf: pages that did not measure", () => {
  it("gives a failed or broken page no items", () => {
    expect(diffItemsOf(pageOf({ status: "failed", images: [imageRecord() as never] }), { page: PAGE, repoFiles: REPO })).toEqual([]);
    expect(diffItemsOf(pageOf({ status: "broken", resources: [] }), { page: PAGE, repoFiles: REPO })).toEqual([]);
  });

  it("reports under the context's page URL, so a base page pairs with its head URL", () => {
    const base = diffItemsOf(pageOf({ url: "https://base.example/blog/a", images: [imageRecord() as never] }), { page: PAGE, repoFiles: REPO });
    expect(base[0].page).toBe(PAGE);
  });
});

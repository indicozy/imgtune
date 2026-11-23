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

  it("keys a run-level never-runs finding by its module and route type, not by the chunk it was loaded from", () => {
    const never = (url: string, id: string, routeType: string) => ({
      id: `js:never:${id}`,
      kind: "js",
      url,
      bytes: 2_000,
      savedBytes: 2_000,
      estimate: true,
      title: "src/components/a.tsx is loaded on /blog/* and did not run during load",
      fix: [],
      details: { module: "src/components/a.tsx", routeType, routePages: 2, lead: true },
    });
    const [a, b, c] = diffItemsOf(
      pageOf({ resources: [never("https://shop.example/chunks/src_aaa._.js", "0229e68cbf9a", "/blog/*") as never, never("https://shop.example/chunks/src_bbb._.js", "0229e68cbf9a", "/blog/*") as never, never("https://shop.example/chunks/src_aaa._.js", "0229e68cbf9a", "/docs/*") as never] }),
      { page: PAGE, repoFiles: REPO },
    );
    expect(a.key).toBe(b.key);
    expect(a.key).not.toBe(c.key);
    expect(a).toMatchObject({ runLevel: true });
  });

  it("marks a loaded-on-all-pages finding run-level, and leaves a per-page coverage finding alone", () => {
    const everywhere = { id: "js:unused:abc123", kind: "js", url: "https://shop.example/a.js", bytes: 9_000, savedBytes: 9_000, estimate: false, title: "x is loaded on all 3 pages and 40% used", fix: [], details: { pages: 3, usedShare: 0.4 } };
    const coverage = { id: "js:abc123", kind: "js", url: "https://shop.example/a.js", bytes: 9_000, savedBytes: 4_000, estimate: true, title: "a.js: 33% unused on this page", fix: [], details: { unusedShare: 0.33 } };
    const [e, c] = diffItemsOf(pageOf({ resources: [everywhere as never, coverage as never] }), { page: PAGE, repoFiles: REPO });
    expect(e).toMatchObject({ runLevel: true, key: "js:js:unused:abc123|" });
    expect(c.runLevel).toBeUndefined();
  });

  it("gives a chunk finding the same content when only the chunk file name changed", () => {
    const chunk = (name: string) => ({ id: "js:minify:9f", kind: "js", url: `https://shop.example/chunks/${name}`, bytes: 7_000, savedBytes: 1_500, estimate: true, title: `${name} is not minified: 81 KB source`, fix: [] });
    const [a] = diffItemsOf(pageOf({ resources: [chunk("src_0il2s5b._.js") as never] }), { page: PAGE, repoFiles: REPO });
    const [b] = diffItemsOf(pageOf({ resources: [chunk("src_6bd6eb33._.js") as never] }), { page: PAGE, repoFiles: REPO });
    expect(a.alt).toBe("js:<chunk> is not minified: 81 KB source");
    expect(a.alt).toBe(b.alt);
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

describe("diffItemsOf: an app in a sub-folder of the repository", () => {
  // The locate step names a source relative to the app folder (src/Hero.tsx); the diff compares repo paths, so the item's file and
  // its public/ asset are named in the repo base (docs/src/Hero.tsx, docs/public/hero.jpg).
  it("names an item's source and its public/ asset in the repo base", () => {
    const [item] = diffItemsOf(pageOf({ images: [imageRecord() as never] }), {
      page: PAGE,
      repoFiles: new Set(["docs/public/hero.jpg", "docs/src/Hero.tsx"]),
      appDir: "docs",
    });
    expect(item).toMatchObject({ file: "docs/src/Hero.tsx", assetPath: "docs/public/hero.jpg" });
  });
});

describe("diffItemsOf: a source module a dev server serves", () => {
  const resourceAt = (url: string) =>
    ({
      id: "js:0",
      kind: "js",
      url,
      title: "a.svelte",
      bytes: 5000,
      savedBytes: 0,
      fix: [],
    }) as never;
  const sourceOf = (url: string, repoFiles: string[], appDir?: string) =>
    diffItemsOf(pageOf({ resources: [resourceAt(url)] }), { page: PAGE, repoFiles: new Set(repoFiles), ...(appDir ? { appDir } : {}) })[0]
      .assetPath;

  it("names the repo source file of a same-host module, query dropped", () => {
    expect(sourceOf("https://shop.example/src/lib/a.svelte?flattened=x", ["src/lib/a.svelte"])).toBe("src/lib/a.svelte");
  });

  it("names it under the app folder when the page is in a sub-folder", () => {
    expect(sourceOf("https://shop.example/src/lib/a.svelte?flattened=x", ["apps/web/src/lib/a.svelte"], "apps/web")).toBe(
      "apps/web/src/lib/a.svelte",
    );
  });

  it("names no file when the repo does not have it, or the URL is on another host", () => {
    expect(sourceOf("https://shop.example/src/lib/a.svelte?flattened=x", [])).toBeUndefined();
    expect(sourceOf("https://cdn.other.net/src/lib/a.svelte", ["src/lib/a.svelte"])).toBeUndefined();
  });
});

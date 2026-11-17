// The loading checks (src/loading.ts): the helpers first, then each check built from synthetic records.
import { describe, expect, it } from "vitest";
import { notInDocument } from "../src/loading.js";

describe("notInDocument", () => {
  const html = `<img src="/hero.png"><div data-x="/_next/image">`;

  it("is true for an image whose path the response HTML does not name", () => {
    expect(notInDocument("https://shop.example/promo/banner.jpg?w=800", html)).toBe(true);
  });

  it("is false for an image the HTML names, whatever its query", () => {
    expect(notInDocument("https://shop.example/hero.png?v=2", html)).toBe(false);
  });

  it("is false for data:, blob: and unparsable URLs and for the root path", () => {
    expect(notInDocument("data:image/png;base64,AAAA", html)).toBe(false);
    expect(notInDocument("blob:https://shop.example/1234", html)).toBe(false);
    expect(notInDocument("", html)).toBe(false);
    expect(notInDocument("https://shop.example/", html)).toBe(false);
  });
});

// ---- the LCP checks (loading.ts lcpFindings), built from synthetic records and views ----

import type { ImageRecord, ImagePerViewport } from "../src/images.js";
import type { ObservedImage } from "../src/remote.js";
import type { PageContextData } from "../src/resources/capture.js";
import { lcpFindings, startsLate, withoutDoubleClaims, type LoadingInput, type LoadingView } from "../src/loading.js";
import type { ResourceFinding } from "../src/resources/types.js";

const page = "https://shop.example/";

function observed(index: number, currentSrc: string, over: Partial<ObservedImage> = {}): ObservedImage {
  return { index, currentSrc, renderedWidth: 300, renderedHeight: 300, srcset: "", classes: "", nextImage: false, inFirstViewport: true, ...over };
}

function row(viewport: string, over: Partial<ImagePerViewport> = {}): ImagePerViewport {
  return { viewport, dpr: 2, renderedCssPx: 300, neededPx: 600, servedBytes: 400 * 1024, undersized: false, loaded: true, ...over };
}

/** An <img> record whose LCP viewports are given; its domIndex per viewport is `domIndex`. */
function imageRecord(id: string, lcpAt: string[], over: { lazy?: boolean; fetchpriority?: string; notInHtml?: true; component?: string; file?: string; line?: number; src?: string; domIndex?: number } = {}): ImageRecord {
  const src = over.src ?? `${page}hero.jpg`;
  return {
    id,
    page,
    locator: { component: over.component !== undefined ? [over.component] : ["Hero"], file: over.file, line: over.line, selector: "body > img", classes: "", loader: "plain-img" },
    tunable: { width: true, quality: true },
    current: { src, srcsetCandidates: [] },
    ...(over.lazy !== undefined ? { lazy: over.lazy } : {}),
    ...(over.fetchpriority !== undefined ? { fetchpriority: over.fetchpriority } : {}),
    ...(over.notInHtml !== undefined ? { notInHtml: over.notInHtml } : {}),
    lcpViewports: lcpAt,
    perViewport: [row("iphone-15", { lcp: lcpAt.includes("iphone-15"), domIndex: over.domIndex ?? 0 }), row("desktop", { lcp: lcpAt.includes("desktop"), domIndex: over.domIndex ?? 0 })],
    fix: { bytes: { saved: 0, addedForSharpness: 0, sizes: 0, quality: 0 } },
    evidence: { rung: "measured-page", notes: [] },
  };
}

function view(viewport: string, over: Partial<LoadingView> = {}): LoadingView {
  return { viewport, width: viewport === "desktop" ? 1280 : 390, images: [], backgrounds: [], ...over };
}

function input(images: ImageRecord[], views: LoadingView[]): LoadingInput {
  return { pageUrl: page, images, videos: [], views };
}

/** Timing of a page: two stylesheets that end at 300 and 400 ms, and an image that starts at `start`. */
function timingWith(start: number, url = `${page}hero.jpg`): PageContextData {
  return {
    text: "",
    usedFonts: [],
    fontFaces: [],
    icons: [],
    audio: [],
    lottie: [],
    models: [],
    requested: { scripts: [], stylesheets: [`${page}a.css`, `${page}b.css`] },
    timing: [
      { url: `${page}a.css`, initiator: "link", start: 10, end: 300 },
      { url: `${page}b.css`, initiator: "link", start: 12, end: 400 },
      { url, initiator: "img", start, end: start + 50 },
    ],
  };
}

describe("lcpFindings: the LCP image is lazy", () => {
  it("names the element, the viewports, and the fix, with no bytes saved and the LCP path marked", () => {
    const record = imageRecord("hero", ["iphone-15"], { lazy: true, file: "components/hero.tsx", line: 42 });
    const views = [view("iphone-15", { lcp: { kind: "image", index: 0 }, images: [observed(0, `${page}hero.jpg`)] })];
    const found = lcpFindings(input([record], views));
    expect(found).toHaveLength(1);
    const f = found[0] as ResourceFinding;
    expect(f.kind).toBe("loading");
    expect(f.savedBytes).toBe(0);
    expect(f.details).toMatchObject({ check: "lcp-lazy", viewports: ["iphone-15"], lcpPath: true });
    expect(f.locator).toEqual({ selector: "body > img", file: "components/hero.tsx", line: 42 });
    expect(f.fix).toEqual(['remove loading="lazy" and add fetchpriority="high" on the LCP image body > img (hero.jpg) at components/hero.tsx:42']);
  });

  it("adds the first-viewport count when the element is one of a repeated list", () => {
    const items = [0, 1, 2, 3].map((i) => imageRecord(`card-${i}`, i === 0 ? ["iphone-15"] : [], { lazy: true, component: "ProductCard", domIndex: i }));
    const images = items.map((r, i) => ({ ...r, perViewport: [row("iphone-15", { lcp: i === 0, domIndex: i })] }));
    const views = [
      view("iphone-15", {
        lcp: { kind: "image", index: 0 },
        images: [0, 1, 2, 3].map((i) => observed(i, `${page}card-${i}.jpg`, { inFirstViewport: i < 2 })),
      }),
    ];
    const [f] = lcpFindings(input(images, views));
    expect(f.fix[0]).toBe('remove loading="lazy" and add fetchpriority="high" on the LCP image body > img (card-0.jpg) (for the first 2 items of the list)');
  });
  it("counts the items of a plain HTML list by their DOM group, when the items have no component", () => {
    // A list of five items with no component or file: the LCP is item 1, and the page's DOM group says three items are in view.
    const items = [0, 1, 2, 3, 4].map((i) => imageRecord(`li-${i}`, i === 1 ? ["iphone-15"] : [], { lazy: true, domIndex: i }));
    const images = items.map((r, i) => ({ ...r, perViewport: [row("iphone-15", { lcp: i === 1, domIndex: i })] }));
    const group = { items: 5, inFirstViewport: 3 };
    const views = [
      view("iphone-15", {
        lcp: { kind: "image", index: 1 },
        images: [0, 1, 2, 3, 4].map((i) => observed(i, `${page}card-${i}.jpg`, { inFirstViewport: i < 3, listGroup: group })),
      }),
    ];
    const [f] = lcpFindings(input(images, views));
    expect(f.fix[0]).toBe('remove loading="lazy" and add fetchpriority="high" on the LCP image body > img (card-1.jpg) (for the first 3 items of the list)');
  });

  it("says the first item, not the first 1 items, when one list item is in the first viewport", () => {
    const items = [0, 1, 2, 3].map((i) => imageRecord(`card-${i}`, i === 0 ? ["iphone-15"] : [], { lazy: true, component: "ProductCard", domIndex: i }));
    const images = items.map((r, i) => ({ ...r, perViewport: [row("iphone-15", { lcp: i === 0, domIndex: i })] }));
    const views = [
      view("iphone-15", {
        lcp: { kind: "image", index: 0 },
        images: [0, 1, 2, 3].map((i) => observed(i, `${page}card-${i}.jpg`, { inFirstViewport: i < 1 })),
      }),
    ];
    const [f] = lcpFindings(input(images, views));
    expect(f.fix[0]).toBe('remove loading="lazy" and add fetchpriority="high" on the LCP image body > img (card-0.jpg) (for the first item of the list)');
  });

  it("is not reported as priority too: the lazy finding replaces the priority one", () => {
    const record = imageRecord("hero", ["iphone-15"], { lazy: true, notInHtml: true });
    const views = [view("iphone-15", { lcp: { kind: "image", index: 0 }, images: [observed(0, `${page}hero.jpg`)] })];
    const found = lcpFindings(input([record], views));
    expect(found.map((f) => f.details?.check)).toEqual(["lcp-lazy"]);
  });
});

describe("lcpFindings: the LCP image has no priority", () => {
  const lcpView = (start?: number): LoadingView =>
    view("iphone-15", { lcp: { kind: "image", index: 0 }, images: [observed(0, `${page}hero.jpg`)], ...(start !== undefined ? { pageContext: timingWith(start) } : {}) });

  it("asks for fetchpriority when the image is requested after the first two stylesheets have finished", () => {
    const [f] = lcpFindings(input([imageRecord("hero", ["iphone-15"])], [lcpView(900)]));
    expect(f.details).toMatchObject({ check: "lcp-priority", reason: "late", lcpPath: true });
    expect(f.fix).toEqual(['add fetchpriority="high" to the LCP image body > img (hero.jpg)']);
  });

  it("says nothing when the image is requested before the first two stylesheets have finished", () => {
    expect(lcpFindings(input([imageRecord("hero", ["iphone-15"])], [lcpView(200)]))).toEqual([]);
  });

  it("says nothing when the element already has fetchpriority=high, or the URL is preloaded", () => {
    expect(lcpFindings(input([imageRecord("hero", ["iphone-15"], { fetchpriority: "high" })], [lcpView(900)]))).toEqual([]);
    const preloaded = view("iphone-15", {
      lcp: { kind: "image", index: 0 },
      images: [observed(0, `${page}hero.jpg`)],
      pageContext: { ...timingWith(900), preloads: [{ rel: "preload", href: `${page}hero.jpg`, as: "image" }] },
    });
    expect(lcpFindings(input([imageRecord("hero", ["iphone-15"])], [preloaded]))).toEqual([]);
  });

  it("says nothing when the served page declares the image as a preload, even if the live DOM read does not hold the link", () => {
    // The served HTML declares the image (servedImages); the DOM read after the scroll has no preload for it.
    const declaredByServedPage = view("iphone-15", {
      lcp: { kind: "image", index: 0 },
      images: [observed(0, `${page}hero.jpg`)],
      pageContext: { ...timingWith(900), servedImages: [`${page}hero.jpg`] },
    });
    expect(lcpFindings(input([imageRecord("hero", ["iphone-15"])], [declaredByServedPage]))).toEqual([]);
    // Control: the same page with nothing declared by the served HTML still asks for fetchpriority.
    const [f] = lcpFindings(input([imageRecord("hero", ["iphone-15"])], [lcpView(900)]));
    expect(f.details).toMatchObject({ check: "lcp-priority", reason: "late" });
  });

  it("asks for a preload when the markup does not name the image (inserted by script)", () => {
    const [f] = lcpFindings(input([imageRecord("hero", ["iphone-15"], { notInHtml: true })], [lcpView()]));
    expect(f.details).toMatchObject({ reason: "js-inserted" });
    expect(f.fix).toEqual([`preload it: <link rel=preload as=image href=${page}hero.jpg fetchpriority=high> (the LCP image body > img (hero.jpg) is inserted by script)`]);
  });

  it("reports a preload whose response fails as a removal, never as an unused preload with a saving", () => {
    const dead = `${page}dead.woff2`;
    const failed = { url: dead, pageUrl: page, viewport: "desktop", resourceType: "font", contentType: "text/html", bytes: 512, transferBytes: 300, status: 404, thirdParty: false };
    const views = [
      viewWith("desktop", 1280, { preloads: [{ rel: "preload", href: dead, as: "font" }] }, { resources: [failed] }),
    ];
    const found = preloadFindings(input([], views));
    const dead404 = found.filter((f) => f.url === dead);
    expect(dead404).toHaveLength(1);
    expect(dead404[0].title).toBe(`preload of dead.woff2 fails (404): remove it`);
    expect(dead404[0].savedBytes).toBe(0);
    expect(dead404[0].bytes).toBe(300);
    expect(found.some((f) => f.id.startsWith("loading:preload:") && f.url === dead)).toBe(false);
  });

  it("skips a preload that is not in the served HTML or its Link header, and counts the runtime ones once", () => {
    const served = { rel: "preload", href: `${page}served.woff2`, as: "font" };
    const runtime = { rel: "preload", href: `${page}runtime.png`, as: "image", runtime: true as const };
    const runtimeTwo = { rel: "preload", href: `${page}runtime-2.png`, as: "image", runtime: true as const };
    const views = [
      viewWith("desktop", 1280, { preloads: [served, runtime, runtimeTwo] }, { responses: new Map(), resources: [] }),
    ];
    const found = preloadFindings(input([], views));
    expect(found.some((f) => f.url === `${page}runtime.png`)).toBe(false);
    expect(found.some((f) => f.url === `${page}runtime-2.png`)).toBe(false);
    const count = found.filter((f) => f.id === "loading:runtime-preloads");
    expect(count).toHaveLength(1);
    expect(count[0].title).toBe("2 runtime preloads not judged");
  });

  it("does not mark a CSS background late when its URL is in the served HTML (an inline style)", () => {
    const bg: ImageRecord = {
      ...imageRecord("bg", []),
      kind: "css-background",
      current: { src: `${page}bg.png`, srcsetCandidates: [] },
      lcpViewports: undefined,
    };
    const views = [view("desktop", { lcp: { kind: "other", url: `${page}bg.png`, inHtml: true } })];
    expect(lcpFindings(input([bg], views))).toEqual([]);
  });

  it("asks for a preload of a CSS background that is the LCP, unless it is preloaded", () => {
    const bg: ImageRecord = {
      ...imageRecord("bg", []),
      kind: "css-background",
      current: { src: `${page}bg.png`, srcsetCandidates: [] },
      lcpViewports: undefined,
    };
    const views = [view("desktop", { lcp: { kind: "other", url: `${page}bg.png` } })];
    const [f] = lcpFindings(input([bg], views));
    expect(f.details).toMatchObject({ check: "lcp-priority", reason: "css-background", viewports: ["desktop"], lcpPath: true });
    expect(f.fix).toEqual([`preload it: <link rel=preload as=image href=${page}bg.png fetchpriority=high>`]);
    const preloaded = view("desktop", {
      lcp: { kind: "other", url: `${page}bg.png` },
      pageContext: { ...timingWith(0), preloads: [{ rel: "preload", href: `${page}bg.png`, as: "image" }] },
    });
    expect(lcpFindings(input([bg], [preloaded]))).toEqual([]);
  });

  it("says nothing for a text LCP (no URL)", () => {
    expect(lcpFindings(input([], [view("desktop", { lcp: { kind: "other" } })]))).toEqual([]);
  });
});

describe("startsLate", () => {
  it("is late only after the second stylesheet or script has finished, and not for a URL the timing does not show", () => {
    expect(startsLate(timingWith(500), `${page}hero.jpg`)).toBe(true);
    expect(startsLate(timingWith(350), `${page}hero.jpg`)).toBe(false);
    expect(startsLate(timingWith(900), `${page}other.jpg`)).toBe(false);
    expect(startsLate(undefined, `${page}hero.jpg`)).toBe(false);
  });
});

// ---- the video preload check (loading.ts videoFindings) ----

import type { VideoRecord } from "../src/video-analysis.js";
import { videoFindings } from "../src/loading.js";

function videoRecord(over: { autoplay?: boolean; preload?: string; poster?: string; bytes?: number[]; file?: string; line?: number } = {}): VideoRecord {
  const bytes = over.bytes ?? [2_400 * 1024, 2_400 * 1024];
  return {
    id: "video:abc123",
    page,
    locator: { component: ["AboutVideo"], file: over.file ?? "components/about.tsx", line: over.line ?? 7, selector: "main > video", classes: "", loader: "plain-img" },
    src: `${page}intro.mp4`,
    sources: [{ src: `${page}intro.mp4` }],
    attributes: { autoplay: over.autoplay ?? false, muted: true, loop: false, playsinline: true, preload: over.preload ?? "auto", ...(over.poster !== undefined ? { poster: over.poster } : {}) },
    bytes: { perView: bytes[0], perPlay: bytes[0], perViewBasis: "observed", browserDependent: (over.preload ?? "auto") === "auto", fullBytesKnown: true },
    perViewport: [
      { viewport: "mobile", boxWidth: 390, dpr: 2, inFirstViewport: false, bytes: bytes[0] },
      { viewport: "desktop", boxWidth: 1280, dpr: 1, inFirstViewport: false, bytes: bytes[1] },
    ],
    levers: { info: [] },
  };
}

describe("videoFindings: a video that loads a large file before play", () => {
  it("flags a preload=auto video of 500 KB or more, at each viewport, with its file:line and the bytes it loads", () => {
    const [f] = videoFindings({ ...input([], []), videos: [videoRecord()] });
    expect(f.kind).toBe("loading");
    expect(f.savedBytes).toBe(2_400 * 1024);
    expect(f.details).toMatchObject({ check: "video-preload", viewports: ["mobile", "desktop"], preload: "auto", poster: false });
    expect(f.locator).toEqual({ selector: "main > video", file: "components/about.tsx", line: 7 });
    expect(f.fix).toEqual(['set preload="none" and give the <video> a poster image (a still frame at its rendered width) components/about.tsx:7']);
  });

  it("labels a replay's video bytes as not measured, instead of claiming the file", () => {
    const [f] = videoFindings({ ...input([], []), videos: [videoRecord()], replay: true });
    expect(f.savedBytes).toBe(0);
    expect(f.bytes).toBe(0);
    expect(f.title).toContain("not measured on replay");
  });

  it("keeps detecting a replay's metadata video with no poster, though its bytes are not measured", () => {
    // A metadata preload reads a header on a live page: a replay records no bytes for it, so only the poster decides.
    const [f] = videoFindings({ ...input([], []), videos: [videoRecord({ preload: "metadata", bytes: [0, 0] })], replay: true });
    expect(f.title).toContain("not measured on replay");
    expect(f.details).toMatchObject({ viewports: ["mobile", "desktop"], measured: false });
  });

  it("does not flag a small video that has a poster", () => {
    expect(videoFindings({ ...input([], []), videos: [videoRecord({ poster: "/still.webp", bytes: [300 * 1024, 300 * 1024] })] })).toEqual([]);
  });

  it("flags a small video with no poster, and one with an empty poster", () => {
    expect(videoFindings({ ...input([], []), videos: [videoRecord({ bytes: [300 * 1024, 300 * 1024] })] })).toHaveLength(1);
    expect(videoFindings({ ...input([], []), videos: [videoRecord({ poster: "", bytes: [300 * 1024, 300 * 1024] })] })).toHaveLength(1);
  });

  it("never flags an autoplay video, nor a video that fetches nothing on load (preload none)", () => {
    expect(videoFindings({ ...input([], []), videos: [videoRecord({ autoplay: true })] })).toEqual([]);
    expect(videoFindings({ ...input([], []), videos: [videoRecord({ preload: "none" })] })).toEqual([]);
  });

  it("names only the viewports where the video loads the large file", () => {
    const v = { ...videoRecord({ preload: "metadata", poster: "/still.webp", bytes: [900 * 1024, 40 * 1024] }), bytes: { perView: 0, perPlay: 71 * 1024 * 1024, perViewBasis: "observed" as const, browserDependent: false, fullBytesKnown: true } };
    const [f] = videoFindings({ ...input([], []), videos: [v] });
    expect(f.details?.viewports).toEqual(["mobile"]);
    // The saving is the mean over the two measured viewports (900 KB at mobile, 40 KB at desktop), the video claim's basis.
    expect(f.savedBytes).toBe(((900 + 40) / 2) * 1024);
    expect(f.title).toContain("loads 470 KB/view before play");
  });
});

describe("videoFindings: bytes loaded on page load, one claim per file", () => {
  /** A record whose claim is 0 (preload metadata claims no bytes) and whose loaded bytes are the scan's. */
  function metadataVideo(loaded: number[], over: Partial<VideoRecord> = {}): VideoRecord {
    const v = videoRecord({ preload: "metadata", poster: "/still.webp" });
    return {
      ...v,
      bytes: { ...v.bytes, perPlay: 71 * 1024 * 1024 },
      ...over,
      perViewport: [
        { viewport: "mobile", boxWidth: 390, dpr: 2, inFirstViewport: false, bytes: 0, loadBytes: loaded[0] },
        { viewport: "desktop", boxWidth: 1280, dpr: 1, inFirstViewport: false, bytes: 0, loadBytes: loaded[1] },
      ],
    };
  }

  it("judges a metadata video by the bytes it loads on page load, not by its per-view claim", () => {
    const [f] = videoFindings({ ...input([], []), videos: [metadataVideo([2_400 * 1024, 2_400 * 1024])] });
    expect(f?.savedBytes).toBe(2_400 * 1024);
    expect(f?.details?.viewports).toEqual(["mobile", "desktop"]);
  });

  it("does not claim a metadata preload whose read spans the whole file: its bytes on load are not measured", () => {
    const whole = 71 * 1024 * 1024;
    // With a poster the video cannot be judged (its bytes are unknown and the poster is there): no claim at all.
    expect(videoFindings({ ...input([], []), videos: [metadataVideo([whole, whole])] })).toEqual([]);
    // With no poster it is still a preload to fix, reported with no saving and the bytes marked as not measured.
    const noPoster = { ...metadataVideo([whole, whole]), attributes: { autoplay: false, muted: true, loop: false, playsinline: true, preload: "metadata", poster: "" } };
    const [f] = videoFindings({ ...input([], []), videos: [noPoster] });
    expect(f?.savedBytes).toBe(0);
    expect(f?.estimate).toBe(true);
    expect(f?.title).toContain("not measured");
    expect(f?.details).toMatchObject({ measured: false });
  });

  it("counts a file once when two elements play it, and once for a mobile and desktop twin pair", () => {
    const first = metadataVideo([2_400 * 1024, 2_400 * 1024]);
    const second = { ...metadataVideo([2_400 * 1024, 2_400 * 1024]), id: "video:def456", locator: { ...first.locator, selector: "aside > video" } };
    const found = videoFindings({ ...input([], []), videos: [first, second] });
    expect(found).toHaveLength(1);
    expect(found[0]?.savedBytes).toBe(2_400 * 1024);
  });
});

// ---- the unused preload check (loading.ts preloadFindings) ----

import { preloadFindings, mediaMatchesWidth } from "../src/loading.js";
import type { ObservedBackground } from "../src/backgrounds.js";

const FONT = `${page}f/inter.woff2`;
const HERO = `${page}hero.jpg`;

/** A view with the page context of a preload: its links, faces, used fonts, requested files and timing. */
function viewWith(viewport: string, width: number, ctx: Partial<PageContextData>, over: Partial<LoadingView> = {}): LoadingView {
  const pageContext: PageContextData = { text: "", usedFonts: [], fontFaces: [], icons: [], audio: [], lottie: [], models: [], ...ctx };
  return { viewport, width, images: [], backgrounds: [], resources: [], responses: new Map(), pageContext, ...over };
}

function fontResource(url: string, bytes = 64 * 1024) {
  return { url, pageUrl: page, viewport: "x", resourceType: "font", contentType: "font/woff2", bytes, status: 200, thirdParty: false };
}

const interFace = { family: "inter", weight: "400", style: "normal", status: "loaded", url: FONT };

describe("preloadFindings: a preload that nothing uses", () => {
  it("reports a font preload whose face no rendered text uses, at each view, with the preloaded bytes", () => {
    const links = [{ rel: "preload", href: FONT, as: "font", type: "font/woff2" }];
    // The face is unloaded: a preload nothing renders leaves its face unloaded (a loaded face is used, see usedAt).
    const unloaded = { ...interFace, status: "unloaded" };
    const views = [
      viewWith("mobile", 390, { preloads: links, fontFaces: [unloaded], usedFonts: [{ family: "georgia", weight: 400, style: "normal" }] }, { resources: [fontResource(FONT)] }),
      viewWith("desktop", 1280, { preloads: links, fontFaces: [unloaded], usedFonts: [{ family: "georgia", weight: 400, style: "normal" }] }, { resources: [fontResource(FONT)] }),
    ];
    const [f] = preloadFindings(input([], views));
    expect(f.kind).toBe("loading");
    expect(f.details).toMatchObject({ check: "unused-preload", viewports: ["mobile", "desktop"], as: "font" });
    expect(f.savedBytes).toBe(64 * 1024);
    expect(f.fix).toEqual([`move the preload of inter.woff2 into the views that use it, or remove it`]);
  });

  it("a face the browser loaded at a view uses the file there, so no media condition is named (val5 excalidraw 1)", () => {
    const links = [{ rel: "preload", href: FONT, as: "font" }];
    const phone = viewWith("mobile", 390, { preloads: links, fontFaces: [interFace], usedFonts: [] }, { resources: [fontResource(FONT)] });
    const desktop = viewWith("desktop", 1280, { preloads: links, fontFaces: [interFace], usedFonts: [{ family: "inter", weight: 400, style: "normal" }] }, { resources: [fontResource(FONT)] });
    expect(preloadFindings(input([], [phone, desktop]))).toEqual([]);
  });

  it("says nothing for a font preload whose face is used", () => {
    const views = [viewWith("desktop", 1280, { preloads: [{ rel: "preload", href: FONT, as: "font" }], fontFaces: [{ ...interFace, weight: "100 900" }], usedFonts: [{ family: "inter", weight: 600, style: "normal" }] }, { resources: [fontResource(FONT)] })];
    expect(preloadFindings(input([], views))).toEqual([]);
  });

  it("reports an image preload that no painted image or background uses", () => {
    const hidden: ObservedImage = { index: 0, currentSrc: HERO, renderedWidth: 0, renderedHeight: 0, srcset: "", classes: "", nextImage: false, inFirstViewport: false, hidden: "display" };
    const views = [viewWith("desktop", 1280, { preloads: [{ rel: "preload", href: HERO, as: "image" }] }, { images: [hidden], responses: new Map([[HERO, { bytes: 200 * 1024 }]]) })];
    const [f] = preloadFindings(input([], views));
    expect(f.details).toMatchObject({ check: "unused-preload", as: "image" });
    expect(f.savedBytes).toBe(200 * 1024);
  });

  it("says nothing for an image preload that a painted image uses at its view", () => {
    const shown: ObservedImage = { index: 0, currentSrc: HERO, renderedWidth: 300, renderedHeight: 300, srcset: "", classes: "", nextImage: false, inFirstViewport: true };
    const views = [viewWith("desktop", 1280, { preloads: [{ rel: "preload", href: HERO, as: "image" }] }, { images: [shown], responses: new Map([[HERO, { bytes: 200 * 1024 }]]) })];
    expect(preloadFindings(input([], views))).toEqual([]);
  });

  it("reports a preload of a script the page never requests as a script", () => {
    const mod = `${page}mod.js`;
    const views = [viewWith("desktop", 1280, { preloads: [{ rel: "preload", href: mod, as: "script" }], requested: { scripts: [`${page}app.js`], stylesheets: [] } }, { resources: [{ url: mod, pageUrl: page, viewport: "desktop", resourceType: "script", contentType: "text/javascript", bytes: 30 * 1024, status: 200, thirdParty: false }] })];
    const [f] = preloadFindings(input([], views));
    expect(f.details).toMatchObject({ check: "unused-preload", as: "script" });
  });

  it("does not judge a modulepreload: the browser does not say which module graph ran", () => {
    const mod = `${page}dep.js`;
    const views = [viewWith("desktop", 1280, { preloads: [{ rel: "modulepreload", href: mod, as: "" }], requested: { scripts: [`${page}main.js`], stylesheets: [] } }, { resources: [{ url: mod, pageUrl: page, viewport: "desktop", resourceType: "script", contentType: "text/javascript", bytes: 30 * 1024, status: 200, thirdParty: false }] })];
    expect(preloadFindings(input([], views))).toEqual([]);
  });

  it("names the media condition when the preload is used only at some views (not the current one)", () => {
    const links = [{ rel: "preload", href: FONT, as: "font" }];
    const used = viewWith("desktop", 1280, { preloads: links, fontFaces: [interFace], usedFonts: [{ family: "inter", weight: 400, style: "normal" }] }, { resources: [fontResource(FONT)] });
    const unloaded = { ...interFace, status: "unloaded" };
    const unused = viewWith("mobile", 390, { preloads: links, fontFaces: [unloaded], usedFonts: [{ family: "georgia", weight: 400, style: "normal" }] }, { resources: [fontResource(FONT)] });
    const [f] = preloadFindings(input([], [unused, used]));
    expect(f.details).toMatchObject({ check: "media-preload", viewports: ["mobile"] });
    expect(f.fix[0]).toBe('preload only at (min-width: 1280px): add media="(min-width: 1280px)" to the link');
    // Used at 1 of 2 views: the preload costs its bytes everywhere and saves them at the one unused view, so the saving is half per view.
    expect(f.savedBytes).toBe(f.bytes / 2);
    // The title states the averaged saving, not the full size (val3 review 10).
    expect(f.title).toMatch(/\(font, [\d.]+ KB\/view saved on average over 2 views \([\d.]+ KB loaded\), mobile\)/);
  });

  it("does not judge a view where the link's media does not match, nor a view with no fetch or no page context", () => {
    const links = [{ rel: "preload", href: FONT, as: "font", media: "(min-width: 1000px)" }];
    const mobile = viewWith("mobile", 390, { preloads: links, fontFaces: [interFace], usedFonts: [] }, { resources: [fontResource(FONT)] });
    expect(preloadFindings(input([], [mobile]))).toEqual([]);
    const noContext = { ...viewWith("desktop", 1280, {}, { resources: [] }), pageContext: undefined };
    expect(preloadFindings(input([], [noContext]))).toEqual([]);
  });
});

describe("mediaMatchesWidth", () => {
  it("evaluates min-width and max-width in px, and takes an absent or unknown condition as a match", () => {
    expect(mediaMatchesWidth("(min-width: 1000px)", 1280)).toBe(true);
    expect(mediaMatchesWidth("(min-width: 1000px)", 390)).toBe(false);
    expect(mediaMatchesWidth("(max-width: 600px) and (min-width: 300px)", 390)).toBe(true);
    expect(mediaMatchesWidth(undefined, 390)).toBe(true);
    expect(mediaMatchesWidth("print", 390)).toBe(true);
  });
});

// ---- the embed check (loading.ts embedFindings) ----

import { embedFindings } from "../src/loading.js";
import { EMBED_VENDORS as VENDORS } from "../src/embeds.js";

const WIDGETS = "https://platform.twitter.com/widgets.js";

function scriptResource(url: string, bytes: number) {
  return { url, pageUrl: page, viewport: "x", resourceType: "script", contentType: "text/javascript", bytes, status: 200, thirdParty: true };
}

function embedsView(viewport: string, markup: number, iframes: number, resources = [scriptResource(WIDGETS, 90 * 1024)]): LoadingView {
  return viewWith(viewport, viewport === "desktop" ? 1280 : 390, { embeds: [{ vendor: "x", markup, iframes }] }, { resources });
}

describe("embedFindings: an embed loader on a page with no embed", () => {
  it("flags the loader at each view with no embed markup and no visible vendor iframe, labelled third-party", () => {
    const found = embedFindings(input([], [embedsView("mobile", 0, 0), embedsView("desktop", 0, 0)]));
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f.url).toBe(WIDGETS);
    expect(f.savedBytes).toBe(90 * 1024);
    expect(f.details).toMatchObject({ check: "embed-no-embed", viewports: ["mobile", "desktop"], vendor: "x", thirdParty: true });
    expect(f.title.startsWith("third-party (ask the vendor): ")).toBe(true);
    expect(f.fix).toEqual([`load the embed script only on pages that contain an embed: remove ${WIDGETS} from this page (no X/Twitter embed is on it)`]);
  });

  it("adds the bytes of the vendor's iframes to the loader's", () => {
    const frame = { url: "https://platform.twitter.com/embed/Tweet.html", pageUrl: page, viewport: "x", resourceType: "document", contentType: "text/html", bytes: 40 * 1024, status: 200, thirdParty: true };
    const [f] = embedFindings(input([], [embedsView("desktop", 0, 0, [scriptResource(WIDGETS, 90 * 1024), frame])]));
    expect(f.savedBytes).toBe(130 * 1024);
  });

  it("claims the transfer bytes of the loader and its frames, not their decoded sizes", () => {
    // The X loader: 90 KB decoded is 28 KB on the wire; a frame of 320 KB decoded is 105 KB on the wire.
    const loader = { ...scriptResource(WIDGETS, 90 * 1024), transferBytes: 28 * 1024 };
    const frame = { url: "https://platform.twitter.com/embed/Tweet.html", pageUrl: page, viewport: "x", resourceType: "document", contentType: "text/html", bytes: 320 * 1024, transferBytes: 105 * 1024, status: 200, thirdParty: true };
    const [f] = embedFindings(input([], [embedsView("desktop", 0, 0, [loader, frame])]));
    expect(f.savedBytes).toBe(133 * 1024);
  });

  it("says nothing on a page with the vendor's embed markup, or with a visible vendor iframe", () => {
    expect(embedFindings(input([], [embedsView("desktop", 1, 0)]))).toEqual([]);
    expect(embedFindings(input([], [embedsView("desktop", 0, 1)]))).toEqual([]);
  });

  it("says nothing on a page without the loader, or on a view without a page context", () => {
    expect(embedFindings(input([], [embedsView("desktop", 0, 0, [])]))).toEqual([]);
    const noContext = viewWith("desktop", 1280, {}, { resources: [scriptResource(WIDGETS, 90 * 1024)] });
    expect(embedFindings(input([], [{ ...noContext, pageContext: undefined }]))).toEqual([]);
  });

  it("takes an injected vendor list, so a test can name a loader served locally", () => {
    const local = [{ ...VENDORS[0], loaderHost: "127.0.0.1" }];
    const url = "http://127.0.0.1:9000/widgets.js";
    const view = embedsView("desktop", 0, 0, [scriptResource(url, 12 * 1024)]);
    expect(embedFindings(input([], [view]), local)).toHaveLength(1);
    expect(embedFindings(input([], [view]))).toEqual([]);
  });
});

// ---- the review fixes: the inserted-image test, the background rule, the double claims ----

describe("notInDocument: a file is named by its path, its decoded path or its file name", () => {
  it("is false for a relative src on a deeper page, whose file name the HTML names", () => {
    expect(notInDocument("https://shop.example/blog/hero.png", `<img src="hero.png">`)).toBe(false);
  });

  it("is false for a percent-encoded path whose decoded form the HTML names", () => {
    expect(notInDocument("https://shop.example/img/my%20photo.jpg", `<img alt="my photo.jpg">`)).toBe(false);
  });
});

describe("lcpFindings: only a URL some CSS background names is a background LCP", () => {
  it("says nothing for a video poster that is the LCP (its URL names no background record)", () => {
    const views = [view("desktop", { lcp: { kind: "other", url: `${page}poster.jpg` } })];
    expect(lcpFindings(input([], views))).toEqual([]);
  });
});

describe("withoutDoubleClaims", () => {
  const unused = (url: string, as: string, savedBytes: number): ResourceFinding => ({
    id: `loading:preload:${as}:x`,
    kind: "loading",
    url,
    bytes: savedBytes,
    savedBytes,
    estimate: false,
    title: "unused preload",
    fix: [],
    details: { check: "unused-preload", viewports: ["desktop"], as },
  });

  it("keeps a font preload's bytes with the font finding, and a hidden image's with the hidden check", () => {
    const font = unused(FONT, "font", 64 * 1024);
    const image = unused(HERO, "image", 200 * 1024);
    const fontFinding: ResourceFinding = { id: "font:1", kind: "font", url: FONT, bytes: 64 * 1024, savedBytes: 64 * 1024, estimate: false, title: "", fix: [] };
    const [f, i] = withoutDoubleClaims([font, image], [fontFinding], new Set([HERO]));
    expect(f).toMatchObject({ savedBytes: 0, details: { claimedBy: "font" } });
    expect(i).toMatchObject({ savedBytes: 0, details: { claimedBy: "hidden" } });
  });

  it("leaves an unclaimed preload's bytes as they are", () => {
    const [f] = withoutDoubleClaims([unused(FONT, "font", 64 * 1024)], [], new Set());
    expect(f.savedBytes).toBe(64 * 1024);
  });
});

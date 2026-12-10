// The keep-as-is gate at record level: a resize-only plain image and a CSS background keep their "-> avif" advice, because
// the gate's case 2 needs a measured AVIF ratio, no resize saving, and a file that is not a background (keep-well-compressed.test.ts).
import { describe, expect, it } from "vitest";
import { buildImageRecords } from "../src/images.js";
import { buildBackgroundRecords, type BackgroundInstance, type ObservedBackground } from "../src/backgrounds.js";
import type { Instance, ObservedImage } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const PAGE = "https://example.test/";
const PHONE_A: Viewport = { name: "phone-a", width: 375, height: 667, dpr: 2, mobile: true };
const PHONE_B: Viewport = { name: "phone-b", width: 390, height: 844, dpr: 3, mobile: true };
const DESK_1X: Viewport = { name: "desk-1x", width: 1280, height: 800, dpr: 1, mobile: false };
const DESK: Viewport = { name: "desk", width: 1440, height: 900, dpr: 2, mobile: false };

/** A plain <img> with no srcset, as in plain-srcset-records.test.ts. `ratio` is the measured AVIF ratio, if any. */
function plain(viewport: Viewport, renderedWidth: number, src: string, est: number, ratio?: number): Instance {
  const img = {
    index: 0,
    currentSrc: src,
    renderedWidth,
    renderedHeight: 60,
    srcset: "",
    classes: "",
    nextImage: false,
    inFirstViewport: false,
    locator: { selector: "img#hero", owners: [] },
  } as unknown as ObservedImage;
  return {
    viewport,
    element: 0,
    img,
    url: src,
    bytes: 90_000,
    pixelWidth: 1200,
    renderedWidth,
    needed: Math.ceil(renderedWidth * viewport.dpr),
    kind: "plain",
    exact: 0,
    est,
    estAggressive: est,
    growth: 0,
    group: "hero",
    loader: "generic",
    qualityParam: "none",
    format: "jpeg",
    ...(ratio !== undefined ? { qualityRatio: { 2: ratio } } : {}),
  } as unknown as Instance;
}

describe("keep-as-is at record level: a resize-only plain image keeps its AVIF advice", () => {
  const SRC = "https://example.test/hero.jpg";
  const instances = [plain(PHONE_A, 88, SRC, 300, 1), plain(PHONE_B, 88, SRC, 300, 1), plain(DESK_1X, 190, SRC, 300, 1), plain(DESK, 190, SRC, 300, 1)];
  const observations = [PHONE_A, PHONE_B, DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
  const [record] = buildImageRecords({
    pageUrl: PAGE,
    observations: observations as never[],
    instances,
    refName: "phone-a",
    resolved: new Map(),
    currentQuality: () => ({ quality: 75, assumed: true }),
    nextjs: false,
  });

  it("books the saving as resize, keeps the AVIF format, and does not mark the file kept", () => {
    expect(record.fix.bytes.resize).toBeGreaterThan(0);
    expect(record.fix.format).toBe("avif");
    expect(record.fix.keep).toBeUndefined();
  });
});

describe("keep-as-is at record level: a CSS background keeps its AVIF advice", () => {
  const SRC = "https://example.test/bg.jpg";
  const bg = { index: 0, selector: "#hero", classes: "", owners: [], width: 400, height: 200, hidden: false, backgroundImage: "", backgroundSize: "" } as unknown as ObservedBackground;
  const layerAt = (viewport: Viewport, needed: number): BackgroundInstance => ({
    viewport,
    bg,
    layer: 0,
    url: SRC,
    bytes: 90_000,
    pixelWidth: needed * 2,
    format: "jpeg",
    displayedCss: needed / viewport.dpr,
    needed,
    undersized: false,
    est: 4000,
    estAggressive: 4000,
    size: "cover",
  });
  const viewports = [PHONE_A, DESK];
  const [record] = buildBackgroundRecords({
    pageUrl: PAGE,
    viewports,
    instances: [layerAt(PHONE_A, 390), layerAt(DESK, 1280)],
    refName: "desktop",
    sources: new Map(),
  });

  it("keeps the AVIF advice and marks no keep", () => {
    expect(record.fix.format).toBe("avif");
    expect(record.fix.keep).toBeUndefined();
  });
});

describe("avifRatio: only a member whose ratio came from the AVIF branch counts", () => {
  // A JPEG-served member sampled through the WebP/AVIF re-quality branch: its ratio is a JPEG re-encode ratio, and it has no avifTarget.
  const SRC = "https://example.test/grid.webp";
  const member = (viewport: Viewport, withAvifTarget: boolean): Instance => {
    const inst = plain(viewport, 190, SRC, 300, 0.97) as unknown as Instance & { qualityInfo?: unknown };
    inst.qualityInfo = { current: 80, qualityAssumed: false, sampled: true, ...(withAvifTarget ? { avifTarget: 60 } : {}) };
    return inst;
  };
  const build = (withAvifTarget: boolean) => {
    const instances = [DESK_1X, DESK].map((viewport) => member(viewport, withAvifTarget));
    const observations = [DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances,
      refName: "desk-1x",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    return record;
  };

  it("sets no avifRatio and no keep for a JPEG member with a ratio but no avifTarget", () => {
    const record = build(false);
    expect(record.fix.avifRatio).toBeUndefined();
    expect(record.fix.keep).toBeUndefined();
  });

  it("sets avifRatio from the same member when it carries an avifTarget (control)", () => {
    const record = build(true);
    expect(record.fix.avifRatio).toBeCloseTo(0.97, 5);
  });
});

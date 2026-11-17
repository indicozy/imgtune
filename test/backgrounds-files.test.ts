// Background layers that draw more than one file (a media swap, an image-set by DPR): the saving is counted per file and the
// views that show it, and a file's saving is never applied to another element's viewports (val4 review 2).
import { describe, expect, it } from "vitest";
import { buildBackgroundRecords, type BackgroundInstance, type ObservedBackground } from "../src/backgrounds.js";
import type { Viewport } from "../src/types.js";

const PAGE = "https://example.test/";
const PHONE: Viewport = { name: "phone", width: 390, height: 844, dpr: 1, mobile: true };
const DESK: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };
const RETINA: Viewport = { name: "retina", width: 1280, height: 800, dpr: 2, mobile: false };

function bg(index: number, selector: string): ObservedBackground {
  return { index, selector, classes: "", owners: [], width: 400, height: 200, hidden: false, backgroundImage: "", backgroundSize: "" } as unknown as ObservedBackground;
}

/** One shown layer of an element at a viewport, drawing `url`, needing `needed` device px, with a resize estimate `est`. */
function layer(viewport: Viewport, index: number, selector: string, url: string, needed: number, est: number, bytes: number): BackgroundInstance {
  return {
    viewport,
    bg: bg(index, selector),
    layer: 0,
    url,
    bytes,
    pixelWidth: needed * 2,
    format: "webp",
    displayedCss: needed / viewport.dpr,
    needed,
    undersized: false,
    est,
    estAggressive: est,
    size: "cover",
  };
}

const build = (instances: BackgroundInstance[], viewports: Viewport[], refName: string) =>
  buildBackgroundRecords({ pageUrl: PAGE, viewports, instances, refName, sources: new Map() });

describe("a media swap: one element, a different file per viewport", () => {
  const MOBILE = "https://example.test/hero-m.webp";
  const WIDE = "https://example.test/hero-d.webp";
  const instances = [layer(PHONE, 0, "#hero", MOBILE, 390, 1000, 20_000), layer(DESK, 0, "#hero", WIDE, 1280, 9000, 90_000)];
  const [record] = build(instances, [PHONE, DESK], "desktop");

  it("counts each file's saving for the views that show it, not the widest file's for every view", () => {
    // Mobile: 1000 B at one of two views; desktop: 9000 B at one of two views. (1000 + 9000) / 2 = 5000, not 9000.
    expect(record.fix.bytes.saved).toBe(5000);
  });

  it("names the reference copy's file in current.src, and its width in fix.width", () => {
    expect(record.current.src).toBe(WIDE);
    expect(record.fix.width).toBe(1280);
    expect(record.evidence.notes.join("\n")).toMatch(/2 files for this element/);
  });

  it("keeps each viewport's own file in its row", () => {
    const phone = record.perViewport.find((p) => p.viewport === "phone");
    expect(phone?.servedBytes).toBe(20_000);
  });
});

describe("an image-set: one element, a different candidate per DPR", () => {
  const ONE_X = "https://example.test/badge-1x.webp";
  const TWO_X = "https://example.test/badge-2x.webp";
  const instances = [layer(DESK, 0, "#badge", ONE_X, 300, 500, 10_000), layer(RETINA, 0, "#badge", TWO_X, 600, 2000, 40_000)];
  const [record] = build(instances, [DESK, RETINA], "retina");

  it("counts the 1x and 2x candidates' savings for their own views: (500 + 2000) / 2", () => {
    expect(record.fix.bytes.saved).toBe(1250);
  });

  it("names the 2x file the reference (retina) copy draws, with its width", () => {
    expect(record.current.src).toBe(TWO_X);
    expect(record.fix.width).toBe(600);
  });
});

describe("element groups merge only when they draw the same set of files", () => {
  const SHARED = "https://example.test/shared.webp";
  const SIDE = "https://example.test/side.webp";
  it("an element that also draws another file (a media swap) is not merged with one that draws only the shared file", () => {
    const instances = [
      layer(PHONE, 0, "#swap", SHARED, 390, 800, 20_000),
      layer(DESK, 0, "#swap", SIDE, 1280, 4000, 60_000),
      layer(PHONE, 1, "#plain", SHARED, 390, 800, 20_000),
    ];
    const records = build(instances, [PHONE, DESK], "phone");
    expect(records).toHaveLength(2);
  });

  it("elements that draw exactly the same files still merge into one finding", () => {
    const instances = [layer(PHONE, 0, "#a", SHARED, 390, 800, 20_000), layer(PHONE, 1, "#b", SHARED, 390, 800, 20_000)];
    expect(build(instances, [PHONE], "phone")).toHaveLength(1);
  });
});

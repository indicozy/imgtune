// Fable review 3 (on f6c1929): the URL carries only part of a proposal. The resize part is zeroed when the URL's w is the largest need; the
// format part is kept as advice (formatPending) when the URL's format is not the best one; and the srcset advice follows the saving that remains.
import { describe, expect, it } from "vitest";
import { buildImageRecords, hasFix, withCarriedResize, type ImageRecord } from "../src/images.js";
import { hintsOf } from "../src/hints.js";
import type { Instance, ObservedImage } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const DESK: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };
const MOB: Viewport = { name: "mobile", width: 390, height: 844, dpr: 2, mobile: true };

/** A plain (no srcset) image shown at both viewports, served as `src` in `format`, needing `needs[viewport]` device px. */
function plainInstance(viewport: Viewport, src: string, format: string, need: number, bytes: number, est: number): Instance {
  const img = {
    index: 1,
    currentSrc: src,
    renderedWidth: need / viewport.dpr,
    renderedHeight: need / viewport.dpr,
    srcset: "",
    classes: "",
    nextImage: false,
    inFirstViewport: true,
    locator: { selector: "img#e1", owners: [] },
  } as unknown as ObservedImage;
  return {
    viewport, element: 1, img, url: src, bytes, format, pixelWidth: need, renderedWidth: img.renderedWidth,
    needed: need, wanted: need, kind: "plain", exact: 0, est, estAggressive: est, growth: 0, group: "g", loader: "cdn:images.unsplash.com", qualityParam: "no",
  } as unknown as Instance;
}

function buildRecord(src: string, format: string, needs: { desk: number; mob: number }, bytes = 20_000, est = 6_000): ImageRecord {
  const instances = [plainInstance(DESK, src, format, needs.desk, bytes, est), plainInstance(MOB, src, format, needs.mob, bytes, est)];
  const observations = [DESK, MOB].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
  const [record] = buildImageRecords({
    pageUrl: "https://example.test/",
    observations: observations as never[],
    instances,
    refName: "desktop",
    resolved: new Map(),
    currentQuality: () => ({ quality: 70, assumed: true }),
  });
  return record;
}

describe("a URL that carries only part of a proposal (Fable review 3 on f6c1929)", () => {
  it("format not yet applied: the resize part is zeroed, the format advice stays (not dropped with its saving)", () => {
    // The URL asks the largest need (w=75) but still serves jpeg; the best format is avif. The format change is still to make.
    const record = buildRecord("https://images.unsplash.com/photo-1.jpg?w=75&q=70", "jpeg", { desk: 75, mob: 75 });
    expect(record.fix.bytes.resize ?? 0).toBe(0);
    expect(record.fix.formatPending).toBe(true);
    expect(record.fix.format).toBe("avif");
    expect(hasFix(record)).toBe(true);
    const hint = hintsOf({ url: "https://example.test/", status: "ok", images: [record] } as never)[0];
    expect(hint.format).toEqual({ current: "jpeg", best: "avif" });
  });

  it("the radix case (w and fm both applied): nothing is left to save, and the record is not listed", () => {
    const record = buildRecord("https://images.unsplash.com/photo-1.avif?w=75&fm=avif&q=70", "avif", { desk: 75, mob: 75 });
    expect(record.fix.bytes.saved).toBe(0);
    expect(record.fix.formatPending).toBeUndefined();
    expect(hasFix(record)).toBe(false);
  });

  it("a single w that is the largest need over-fetches on mobile: the resize part is zeroed, the note says a srcset would serve the mobile, and no srcset advice is given for a zero saving", () => {
    // The desktop needs 1200 px; the mobile needs 390 px. A single w=1200 is applied for the desktop; the mobile over-fetch is not counted.
    const record = buildRecord("https://images.unsplash.com/photo-1.jpg?w=1200&fm=avif&q=70", "avif", { desk: 1200, mob: 390 });
    expect(record.fix.bytes.resize ?? 0).toBe(0);
    expect(record.fix.bytes.saved).toBe(0);
    expect(record.fix.srcset).toBeUndefined();
    expect(record.evidence.notes.join("\n")).toContain("the URL's w is the largest need: smaller files for the smaller viewports need a srcset, and are not counted");
  });

  it("a w below the largest need keeps its saving (it is undersized, not carried)", () => {
    const record = buildRecord("https://images.unsplash.com/photo-1.jpg?w=75&fm=avif&q=70", "avif", { desk: 120, mob: 75 });
    expect(record.fix.bytes.saved).toBeGreaterThan(0);
    expect(record.evidence.notes.join("\n")).not.toContain("the URL's w is the largest need");
  });
});

describe("withCarriedResize: only the resize part is zeroed (Fable review 3 on f6c1929)", () => {
  it("keeps the quality and the sizes savings when the resize part is carried", () => {
    // A resize of 4 KB, a quality saving of 6 KB and a sizes saving of 2 KB (saved is their sum).
    const carried = withCarriedResize({ saved: 12_000, addedForSharpness: 500, sizes: 2_000, quality: 6_000, resize: 4_000 });
    expect(carried.resize).toBe(0);
    expect(carried.saved).toBe(8_000);
    expect(carried.quality).toBe(6_000);
    expect(carried.sizes).toBe(2_000);
    expect(carried.addedForSharpness).toBe(500);
  });

  it("leaves a fix with no resize part as it is", () => {
    const bytes = { saved: 3_000, addedForSharpness: 0, sizes: 0, quality: 3_000 };
    expect(withCarriedResize(bytes)).toBe(bytes);
  });
});

import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { upscaledBytesOf, UPSCALE_BYTES_EXPONENT } from "../src/candidates.js";
import { analysePage, pixelSize, type AnalysisContext, type ObservedImage, type PageResult, type ViewportObservation } from "../src/remote.js";
import { withEstimates } from "../src/estimate-jobs.js";
import { ssim } from "../src/ssim.js";
import type { Viewport } from "../src/types.js";
import { buildImageRecords } from "../src/images.js";
import type { Instance } from "../src/remote.js";
import { gradientNoise } from "./image-fixtures.js";

// Bug 1 (validation rc5): a fix that raises a width adds bytes, and its prediction must say so. These cases are the starlight
// avatars (a plain <img> served at 96 px, a variant needed at 168 px on the phones and a 64 px slot on the desktop) and a below-need
// srcset (the largest file the page offers is 96 px, the display needs 168 px).

const ORIGIN = "https://example.test";
// A derivative name (Astro's two-hash transform), so the source width is unknown and the variant is not capped at the served file.
const AVATAR = `${ORIGIN}/_astro/beaussan.CJ0HtLuu_Z1v2tjo.webp`;
const LARGE = `${ORIGIN}/hero.webp`;

const PHONE: Viewport = { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true };
const DESK: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

/** A `width` px WebP with enough detail to be over the estimate's 2 KB floor (as the rc5 avatars, 2.9 KB at 96 px). */
async function encoded(width: number): Promise<Buffer> {
  const pixels = gradientNoise(width, width, 60, 11, false);
  return sharp(Buffer.from(pixels.data.buffer), { raw: { width, height: width, channels: 4 } }).webp({ quality: 75 }).toBuffer();
}

function response(url: string, buffer: Buffer, pixels: Awaited<ReturnType<typeof pixelSize>>) {
  return { url, contentType: "image/webp", bytes: buffer.length, buffer, pixels };
}

async function analyse(image: ObservedImage, viewport: Viewport, served: Buffer, url: string): Promise<PageResult> {
  const observation: ViewportObservation = {
    viewport,
    load: "fresh",
    status: 200,
    blocked: false,
    blockedRequests: 0,
    nextjs: false,
    images: [image],
    responses: new Map([[url, response(url, served, await pixelSize(served))]]),
  };
  const fetcher = { get: async () => undefined, hostIsBlocked: async () => false };
  const base: PageResult = {
    url: `${ORIGIN}/`,
    host: "example.test",
    scannedAt: new Date(0).toISOString(),
    imgtuneVersion: "test",
    metric: "ssimulacra2",
    delta: 2,
    viewports: [viewport.name],
    status: "ok",
    nextjs: false,
    perViewport: {},
    groups: [],
    counts: { images: 0, qualityNA: 0, skipped: 0, blockedRequests: 0, byLoader: {} },
  };
  const ctx: Omit<AnalysisContext, "store"> = {
    pageUrl: `${ORIGIN}/`,
    fetcher: fetcher as unknown as AnalysisContext["fetcher"],
    allowPrivate: false,
    deps: { score: (ref, test) => ssim(ref, test) * 100 },
    quality: true,
    aggressive: false,
  };
  const { value } = await withEstimates((store) => analysePage({ ...ctx, store }, [observation], base), 2);
  return value;
}

describe("upscaledBytesOf", () => {
  it("grows the bytes by the width ratio raised to the upscale exponent", () => {
    expect(UPSCALE_BYTES_EXPONENT).toBe(1.5);
    expect(upscaledBytesOf(2904, 96, 150)).toBe(Math.round(2904 * Math.pow(150 / 96, 1.5)));
    // Calibration on the rc5 avatars: the measured 150w file was 6,366 B; the estimate is within about 20% of it.
    expect(Math.abs(upscaledBytesOf(2904, 96, 150) - 6366) / 6366).toBeLessThan(0.2);
    expect(Math.abs(upscaledBytesOf(2904, 96, 170) - 7626) / 7626).toBeLessThan(0.2);
  });

  it("returns the bytes unchanged when the target is not wider, or an input is not positive", () => {
    expect(upscaledBytesOf(2904, 96, 96)).toBe(2904);
    expect(upscaledBytesOf(2904, 96, 60)).toBe(2904);
    expect(upscaledBytesOf(0, 96, 150)).toBe(0);
    expect(upscaledBytesOf(2904, 0, 150)).toBe(2904);
  });
});

describe("a plain image whose variant is wider than the file served (fake fetcher, no network)", () => {
  it("books the phone's wider variant as sharpness growth and the desktop's smaller variant as a resize saving", async () => {
    const served = await encoded(96);
    const phone: ObservedImage = {
      index: 0,
      currentSrc: AVATAR,
      renderedWidth: 56,
      renderedHeight: 56,
      srcset: "",
      sizes: undefined,
      classes: "avatar",
      nextImage: false,
      inFirstViewport: false,
    } as unknown as ObservedImage;
    const page = await analyse(phone, PHONE, served, AVATAR);
    const [report] = page.perViewport["iphone-15"].images;
    expect(report.kind).toBe("plain");
    // Needs 168 device px: the variant is 170 px, wider than the 96 px file. Its bytes are added, not saved.
    expect(report.sharpnessGrowth).toBeGreaterThan(0);
    expect(report.sharpnessGrowth).toBeCloseTo(upscaledBytesOf(report.bytes, 96, 170) - report.bytes, -1);
    expect(report.estSaved).toBe(0);
  }, 120_000);

  it("a desktop with a 64 px slot takes the resize saving and no growth", async () => {
    const served = await encoded(96);
    const desktop: ObservedImage = {
      index: 0,
      currentSrc: AVATAR,
      renderedWidth: 64,
      renderedHeight: 64,
      srcset: "",
      sizes: undefined,
      classes: "avatar",
      nextImage: false,
      inFirstViewport: false,
    } as unknown as ObservedImage;
    const page = await analyse(desktop, DESK, served, AVATAR);
    const [report] = page.perViewport["desktop"].images;
    expect(report.sharpnessGrowth).toBe(0);
    expect(report.estSaved).toBeGreaterThan(0);
  }, 120_000);
});

describe("a below-need srcset (the largest file served is below the wanted width)", () => {
  it("predicts the growth of the larger file the display needs, and no saving", async () => {
    const served = await encoded(96);
    const image = {
      index: 0,
      currentSrc: LARGE,
      renderedWidth: 56,
      renderedHeight: 56,
      srcset: `${LARGE} 96w`,
      sizes: "56px",
      classes: "avatar",
      nextImage: false,
      inFirstViewport: false,
    } as unknown as ObservedImage;
    const page = await analyse(image, PHONE, served, LARGE);
    const [report] = page.perViewport["iphone-15"].images;
    expect(report.kind).toBe("srcset");
    // Undersized keeps its batch-2 meaning: no larger candidate exists here (the served file is the largest), so the flag is off.
    expect(report.undersized).toBeUndefined();
    // Below need is its own signal (belowNeed): the growth is predicted from it, to the wanted 168 px (within the 3x cap).
    // No wider real candidate exists (the largest file is the served one): nothing measured is added. The larger variant's bytes are
    // an estimate for the hint only (bakerydemo-rc6 1: counting it overstated the growth twelvefold).
    expect(report.sharpnessGrowth).toBe(0);
    expect(report.exactSaved).toBe(0);
    expect(report.estSaved).toBe(0);
  }, 120_000);
});

// The group rule (images.ts): six viewports of one avatar, as starlight-rc5 1 measured them. The proposal serves widths 70, 150 and
// 170 px; the served file is 96 px and 2,904 B. Undersized viewports (served below 0.9 x wanted) add bytes; the 64 px desktop saves.
describe("buildImageRecords: a plain avatar whose proposed variants are wider than served (bug 1, starlight-rc5 1)", () => {
  const SRC = `${ORIGIN}/_astro/beaussan.CJ0HtLuu_Z1v2tjo.webp`;
  const views: { viewport: Viewport; rendered: number }[] = [
    { viewport: { name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true }, rendered: 56 },
    { viewport: PHONE, rendered: 56 },
    { viewport: { name: "pixel-7", width: 390, height: 844, dpr: 2.625, mobile: true }, rendered: 56 },
    { viewport: { name: "iphone-15-pro-max", width: 430, height: 932, dpr: 3, mobile: true }, rendered: 56 },
    { viewport: { name: "desktop-1440", width: 1440, height: 900, dpr: 2, mobile: false }, rendered: 64 },
    { viewport: DESK, rendered: 64 },
  ];
  const instanceOf = ({ viewport, rendered }: (typeof views)[number], est: number): Instance =>
    ({
      viewport,
      element: 0,
      img: {
        index: 0,
        currentSrc: SRC,
        renderedWidth: rendered,
        renderedHeight: rendered,
        srcset: "",
        classes: "avatar",
        nextImage: false,
        inFirstViewport: false,
        locator: { selector: "img.avatar", owners: [] },
      },
      url: SRC,
      bytes: 2904,
      pixelWidth: 96,
      renderedWidth: rendered,
      needed: Math.ceil(rendered * viewport.dpr),
      kind: "plain",
      exact: 0,
      est,
      estAggressive: est,
      growth: 0,
      group: "avatar",
      loader: "generic",
      qualityParam: "none",
      format: "webp",
    }) as unknown as Instance;

  it("books the undersized viewports as growth, the desktop as its saving, and marks the growth approximate", () => {
    // The 1280 px desktop (64 CSS px at DPR 1, served 70 px) takes a resize saving of 1,000 B (its est.); the others grow.
    const instances = views.map((v) => instanceOf(v, v.viewport.width === 1280 ? 1000 : 0));
    const observations = views.map((v) => ({ viewport: v.viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: `${ORIGIN}/`,
      observations: observations as never[],
      instances,
      refName: "iphone-se",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    expect(record.fix.srcset?.widths).toEqual([70, 150, 170]);
    // The picks: 150 px for the 112, 147 and 128 px needs (iphone-se, pixel-7, desktop-1440), 170 px for the 168 px needs (phones).
    const grow150 = upscaledBytesOf(2904, 96, 150) - 2904;
    const grow170 = upscaledBytesOf(2904, 96, 170) - 2904;
    const expectedGrowth = (grow150 * 3 + grow170 * 2) / views.length;
    expect(record.fix.bytes.addedForSharpness).toBeGreaterThan(0);
    expect(record.fix.bytes.addedForSharpness).toBeCloseTo(expectedGrowth, -1);
    // The saving is the desktop's, averaged over six viewports: not a saving on the undersized ones.
    expect(record.fix.bytes.saved).toBeCloseTo(1000 / views.length, -1);
    expect(record.fix.sharpnessApprox).toBe(true);
  });
});

// Fable review 3: the growth target is capped at the source width when known, else at 3x the served width; every growth is an estimate.
describe("upscale cap and the per-image rows (review 3)", () => {
  it("caps the target at the known source width", () => {
    // Served 96 px, source 120 px: the 170 px pick is capped at 120.
    expect(upscaledBytesOf(2904, 96, 170, 120)).toBe(Math.round(2904 * Math.pow(120 / 96, 1.5)));
    // A source no wider than the served file adds nothing.
    expect(upscaledBytesOf(2904, 96, 170, 96)).toBe(2904);
  });

  it("caps the target at 3x the served width when the source is unknown", () => {
    expect(upscaledBytesOf(2904, 96, 1000)).toBe(Math.round(2904 * Math.pow(3, 1.5)));
  });

  it("gives each plain copy the growth the record sums: the copies average to the record's added bytes", () => {
    const SRC = `${ORIGIN}/_astro/beaussan.CJ0HtLuu_Z1v2tjo.webp`;
    const views: { viewport: Viewport; rendered: number }[] = [
      { viewport: { name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true }, rendered: 56 },
      { viewport: PHONE, rendered: 56 },
      { viewport: { name: "desktop-1280", width: 1280, height: 800, dpr: 1, mobile: false }, rendered: 64 },
    ];
    const instances = views.map(
      ({ viewport, rendered }) =>
        ({
          viewport,
          element: 0,
          img: { index: 0, currentSrc: SRC, renderedWidth: rendered, renderedHeight: rendered, srcset: "", classes: "avatar", nextImage: false, inFirstViewport: false, locator: { selector: "img", owners: [] } },
          url: SRC,
          bytes: 2904,
          pixelWidth: 96,
          renderedWidth: rendered,
          needed: Math.ceil(rendered * viewport.dpr),
          kind: "plain",
          exact: 0,
          est: 0,
          estAggressive: 0,
          growth: 0,
          group: "avatar",
          loader: "generic",
          qualityParam: "none",
          format: "webp",
        }) as unknown as Instance,
    );
    const observations = views.map((v) => ({ viewport: v.viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: `${ORIGIN}/`,
      observations: observations as never[],
      instances,
      refName: "iphone-se",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    // Each row carries the growth the record averages: the sum over the rows, divided by the viewports, is the record's figure.
    const rows = instances.map((i) => i.growth);
    expect(instances.every((i) => i.growthApprox === true)).toBe(true);
    expect(rows.reduce((a, b) => a + b, 0) / views.length).toBeCloseTo(record.fix.bytes.addedForSharpness, 5);
    expect(record.fix.sharpnessApprox).toBe(true);
  });
});

// bakerydemo-rc6 1: the record shape of 11639b49bfd8 as the scan measured it. iphone-se serves the 250 px file (10,143 B) for a 433 px need;
// the 433 px candidate (19,496 B, the file the other viewports serve) covers it. rc5 counted that real file's growth: (19,496 - 10,143)
// over six viewports = 1,558.8 B per view (rc5 predicted 1,559 and measured 1,559). The below-need viewports have no wider real file, so
// their larger-variant estimate is shown for the hint and not counted.
describe("bakerydemo's record shape: the rc5 figure is the real covering candidate, the below-need estimate is not counted (rc6 1)", () => {
  const SRC433 = `${ORIGIN}/media/images/Olandshvedebrod.fill-433x487-c100.jpg`;
  const SRC250 = `${ORIGIN}/media/images/Olandshvedebrod.fill-250x320-c100.jpg`;
  const VIEWS: Viewport[] = [
    { name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true },
    { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true },
    { name: "pixel-7", width: 412, height: 915, dpr: 2.625, mobile: true },
    { name: "iphone-15-pro-max", width: 430, height: 932, dpr: 3, mobile: true },
    { name: "desktop", width: 1440, height: 900, dpr: 2, mobile: false },
    { name: "desktop-1280", width: 1280, height: 800, dpr: 1, mobile: false },
  ];
  const rendered = [325, 340, 362, 380, 443.3, 403.3];
  const bytes = { iphone250: 10143, n433: 19496 };
  const instanceOf = (v: Viewport, i: number): Instance => {
    const onSmall = v.name === "iphone-se";
    const served = onSmall ? 250 : 433;
    const url = onSmall ? SRC250 : SRC433;
    return {
      viewport: v,
      element: 0,
      img: { index: 0, currentSrc: url, renderedWidth: rendered[i], renderedHeight: 200, srcset: `${SRC250} 250w, ${SRC433} 433w`, classes: "picture-card", nextImage: false, inFirstViewport: false, locator: { selector: "img", owners: [] } },
      url,
      bytes: onSmall ? bytes.iphone250 : bytes.n433,
      pixelWidth: served,
      renderedWidth: rendered[i],
      needed: Math.ceil(rendered[i] * v.dpr),
      kind: "srcset",
      exact: 0,
      est: 0,
      estAggressive: 0,
      growth: 0,
      group: "card",
      loader: "generic",
      qualityParam: "none",
      format: "jpeg",
    } as unknown as Instance;
  };

  it("counts the 433 px candidate's growth on iphone-se only, which is rc5's 1,558.8 B; below-need viewports add nothing counted", () => {
    const instances = VIEWS.map((v, i) => instanceOf(v, i));
    // The growth the baseline measures: the covering candidate's bytes minus the served bytes, on the viewport that serves 250 px.
    instances[0].growth = bytes.n433 - bytes.iphone250;
    const observations = VIEWS.map((v) => ({ viewport: v, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: `${ORIGIN}/`,
      observations: observations as never[],
      instances,
      refName: "iphone-se",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    expect(record.fix.bytes.addedForSharpness).toBeCloseTo((bytes.n433 - bytes.iphone250) / 6, 5);
    expect(record.fix.bytes.addedForSharpness).toBeCloseTo(1558.8, 1);
    // The below-need estimate on the other viewports is never counted: it is the hint's figure only.
    expect(record.fix.belowNeedAdds).toBeUndefined();
    expect(record.fix.bytes.saved).toBe(0);
  });

  it("with no wider real candidate on a below-need viewport, the estimate is shown and the growth stays zero", () => {
    const instances = VIEWS.map((v, i) => instanceOf(v, i));
    const observations = VIEWS.map((v) => ({ viewport: v, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: `${ORIGIN}/`,
      observations: observations as never[],
      instances: instances.slice(1),
      refName: "iphone-15",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    expect(record.fix.bytes.addedForSharpness).toBe(0);
    // The estimate is an instance-level figure here (the baseline sets it); with none set, the record carries none.
    expect(record.fix.belowNeedAdds).toBeUndefined();
  });
});

describe("the baseline on bakerydemo's two files: growth is the covering candidate's measured bytes (rc6 1)", () => {
  it("iphone-se gets the 433 px candidate's real growth; desktop, with no wider file, gets none counted", async () => {
    const pixels = gradientNoise(433, 487, 40, 7, false);
    const big = await sharp(Buffer.from(pixels.data.buffer), { raw: { width: 433, height: 487, channels: 4 } }).jpeg({ quality: 80 }).toBuffer();
    const small = await sharp(big).resize(250, 320).jpeg({ quality: 80 }).toBuffer();
    const SMALL = `${ORIGIN}/media/images/card.fill-250x320-c100.jpg`;
    const BIG = `${ORIGIN}/media/images/card.fill-433x487-c100.jpg`;
    const srcset = `${SMALL} 250w, ${BIG} 433w`;
    const observationOf = (viewport: Viewport, currentSrc: string, served: Buffer, rendered: number): ViewportObservation => ({
      viewport,
      load: "fresh",
      status: 200,
      blocked: false,
      blockedRequests: 0,
      nextjs: false,
      images: [{ index: 0, currentSrc, renderedWidth: rendered, renderedHeight: 200, srcset, sizes: undefined, classes: "card", nextImage: false, inFirstViewport: false } as unknown as ObservedImage],
      responses: new Map([
        [SMALL, { url: SMALL, contentType: "image/jpeg", bytes: small.length, buffer: small, pixels: undefined } as never],
        [BIG, { url: BIG, contentType: "image/jpeg", bytes: big.length, buffer: big, pixels: undefined } as never],
      ]),
    });
    // Fill the pixel sizes the scan reads from each served file.
    const fill = async (o: ViewportObservation): Promise<ViewportObservation> => {
      for (const [url, r] of o.responses) {
        const rec = r as unknown as { buffer: Buffer; pixels?: unknown };
        rec.pixels = await pixelSize(rec.buffer);
        o.responses.set(url, rec as never);
      }
      return o;
    };
    const se = await fill(observationOf({ name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true }, SMALL, small, 325));
    const desk = await fill(observationOf({ name: "desktop", width: 1440, height: 900, dpr: 2, mobile: false }, BIG, big, 443.3));
    const fetcher = { get: async () => undefined, hostIsBlocked: async () => false };
    const base: PageResult = {
      url: `${ORIGIN}/`, host: "example.test", scannedAt: new Date(0).toISOString(), imgtuneVersion: "test", metric: "ssimulacra2", delta: 2,
      viewports: ["iphone-se", "desktop"], status: "ok", nextjs: false, perViewport: {}, groups: [],
      counts: { images: 0, qualityNA: 0, skipped: 0, blockedRequests: 0, byLoader: {} },
    };
    const ctx: Omit<AnalysisContext, "store"> = {
      pageUrl: `${ORIGIN}/`,
      fetcher: fetcher as unknown as AnalysisContext["fetcher"],
      allowPrivate: false,
      deps: { score: (ref, test) => ssim(ref, test) * 100 },
      quality: false,
      aggressive: false,
    };
    const { value: page } = await withEstimates((store) => analysePage({ ...ctx, store }, [se, desk], base), 2);
    const [seReport] = page.perViewport["iphone-se"].images;
    const [deskReport] = page.perViewport["desktop"].images;
    // iphone-se: 250 px served (undersized for 325 css px at DPR 2); the 433 px file covers the need, so its real bytes less the served ones.
    expect(seReport.sharpnessGrowth).toBe(big.length - small.length);
    expect(seReport.sharpnessGrowthApprox).toBeUndefined();
    // desktop: 433 px served and no wider file: nothing counted (its below-need estimate is the hint's figure).
    expect(deskReport.sharpnessGrowth).toBe(0);
  }, 120_000);
});

// Review decision (bakerydemo / starlight / bloomfolio): a below-need estimate is COUNTED when the hint proposes a concrete larger file
// (the source is larger than the file served, or the source is unknown and the URL takes a width on request); it is hint-only, and the
// hint says the source is the limit, when the source is the limit (no larger file exists).
describe("a below-need estimate is counted when a larger file is proposed, and only then (review decision)", () => {
  const VIEWS6: Viewport[] = [
    { name: "iphone-se", width: 375, height: 667, dpr: 2, mobile: true },
    { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true },
    { name: "pixel-7", width: 412, height: 915, dpr: 2.625, mobile: true },
    { name: "iphone-15-pro-max", width: 430, height: 932, dpr: 3, mobile: true },
    { name: "desktop", width: 1440, height: 900, dpr: 2, mobile: false },
    { name: "desktop-1280", width: 1280, height: 800, dpr: 1, mobile: false },
  ];
  // The rendered width is 360 css px, so the wanted width is 720 at DPR 2 and 1080 at DPR 3; the served file is 600 px.
  const run = (src: string, sourcePx: number | undefined, adds: number) => {
    const instances = VIEWS6.map(
      (v) =>
        ({
          viewport: v,
          element: 0,
          img: { index: 0, currentSrc: src, renderedWidth: 360, renderedHeight: 200, srcset: `${src} 600w`, classes: "hero", nextImage: false, inFirstViewport: false, locator: { selector: "img", owners: [] } },
          url: src,
          bytes: 30_000,
          pixelWidth: 600,
          renderedWidth: 360,
          needed: Math.ceil(360 * v.dpr),
          kind: "srcset",
          exact: 0,
          est: 0,
          estAggressive: 0,
          growth: 0,
          belowNeedAdds: adds,
          ...(sourcePx === undefined ? {} : { sourcePx }),
          group: "hero",
          loader: "generic",
          qualityParam: "none",
          format: "jpeg",
        }) as unknown as Instance,
    );
    const observations = VIEWS6.map((v) => ({ viewport: v, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const [record] = buildImageRecords({
      pageUrl: `${ORIGIN}/`,
      observations: observations as never[],
      instances,
      refName: "iphone-se",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    });
    return record;
  };

  it("counts the estimate, labelled est., when the source is larger than the file served (astro-bloomfolio: 1,200 px source, 600 px served)", () => {
    const record = run(`${ORIGIN}/bloomfolio/hero.jpg`, 1200, 9000);
    expect(record.fix.bytes.addedForSharpness).toBeCloseTo(9000, 5);
    expect(record.fix.sharpnessApprox).toBe(true);
    expect(record.fix.belowNeedAdds).toBeUndefined();
  });

  it("does not count it when the source is the limit (bakerydemo: the source is no larger than the file served)", () => {
    const record = run(`${ORIGIN}/media/images/card.fill-645x480.avif`, 600, 9000);
    expect(record.fix.bytes.addedForSharpness).toBe(0);
    expect(record.fix.belowNeedAdds).toBe(9000);
    expect(record.fix.sharpnessApprox).toBeUndefined();
  });

  it("counts it when the source is unknown and the URL takes a width on request (a width parameter on a named host)", () => {
    const record = run(`https://images.unsplash.com/photo-1?w=600&q=80`, undefined, 9000);
    expect(record.fix.bytes.addedForSharpness).toBeCloseTo(9000, 5);
    expect(record.fix.sharpnessApprox).toBe(true);
  });

  it("does not count it when the source is unknown and the URL cannot take a width (a static rendition, re-made at the template)", () => {
    const record = run(`${ORIGIN}/media/images/card.fill-645x480.avif`, undefined, 9000);
    expect(record.fix.bytes.addedForSharpness).toBe(0);
    expect(record.fix.belowNeedAdds).toBe(9000);
  });
});

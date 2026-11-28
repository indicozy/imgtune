import { describe, expect, it } from "vitest";
import { buildImageRecords, inProposalScope } from "../src/images.js";
import { allSrcsetOf, servedCandidatesOf } from "../src/candidates.js";
import type { Instance, ObservedImage } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const PHONE_A: Viewport = { name: "phone-a", width: 375, height: 667, dpr: 2, mobile: true };
const PHONE_B: Viewport = { name: "phone-b", width: 390, height: 844, dpr: 3, mobile: true };
const DESK: Viewport = { name: "desk", width: 1440, height: 900, dpr: 2, mobile: false };
const DESK_1X: Viewport = { name: "desk-1x", width: 1280, height: 800, dpr: 1, mobile: false };
const PAGE = "https://example.test/";

/** A plain <img> with no srcset, 1200 px wide, rendered at `renderedWidth` CSS px at one viewport. */
function plain(viewport: Viewport, renderedWidth: number, src: string, est: number): Instance {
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
  } as unknown as Instance;
}

/** The phones at 88 CSS px and the desktop at 190 CSS px, as the scan of the real page measured them. */
function viewportsOf(src: string) {
  const instances = [plain(PHONE_A, 88, src, 300), plain(PHONE_B, 88, src, 300), plain(DESK_1X, 190, src, 300), plain(DESK, 190, src, 300)];
  const observations = [PHONE_A, PHONE_B, DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
  return { instances, observations };
}

const build = (src: string, nextjs = false) => {
  const { instances, observations } = viewportsOf(src);
  return buildImageRecords({
    pageUrl: PAGE,
    observations: observations.map((o) => ({ ...o, nextjs })) as never[],
    instances,
    refName: "phone-a",
    resolved: new Map(),
    currentQuality: () => ({ quality: 75, assumed: true }),
    nextjs,
  })[0];
};

describe("buildImageRecords: a plain image with no srcset", () => {
  it("gets the variant widths the viewports need, and books the whole saving as resize", () => {
    const record = build("https://example.test/hero.jpg");
    // Needs 176, 264, 190, 380 device px: rounded up to 10, then merged to three widths (190, 270, 380).
    expect(record.fix.srcset?.widths).toEqual([190, 270, 380]);
    expect(record.fix.srcset?.largest).toBe(380);
    expect(record.fix.bytes.saved).toBeGreaterThan(0);
    expect(record.fix.bytes.resize).toBe(record.fix.bytes.saved);
    expect(record.fix.bytes.sizes).toBe(0);
    expect(record.fix.bytes.quality).toBe(0);
    // Without a srcset, a sizes proposal does nothing, so the record carries none.
    expect(record.fix.sizes).toBeUndefined();
  });

  it("keeps the existing advice on a page with Next.js detected", () => {
    const record = build("https://example.test/hero.jpg", true);
    expect(record.fix.srcset).toBeUndefined();
    // The saving is a resize to the need (the framework builds the file); it is not a quality or format change (val3 bugs 6b, 7).
    expect(record.fix.bytes.resize).toBe(record.fix.bytes.saved);
    expect(record.fix.bytes.quality).toBe(0);
  });

  it("keeps a named adapter's advice: the loader there can resize by URL", () => {
    const record = build("https://res.cloudinary.com/demo/image/upload/v1/hero.jpg");
    expect(record.locator.loader).toBe("cloudinary");
    expect(record.fix.srcset).toBeUndefined();
    // A named adapter resizes by its own URL rule, so it is not the host's fix (the vendor rule covers unknown hosts only).
    expect(record.fix.vendor).toBeUndefined();
  });
});

describe("buildImageRecords: a plain file smaller than the layout needs (a 96 px avatar)", () => {
  // The file is 96 px. The desktop renders it at 64 CSS px (DPR 1); the phones render 56 CSS px at DPR 2 and DPR 3, so they want
  // 112 and 168 device px, more than the file has. The scan caps the need at the file's width (remote.ts baseline).
  const AVATAR = "https://example.test/avatar.jpg";
  // The served file is an original (no transform mark), so its width is the source's: 96 px (remote.ts plainSourceWidth).
  const avatar = (viewport: Viewport, renderedWidth: number, est: number): Instance => {
    const wanted = Math.ceil(renderedWidth * viewport.dpr);
    // The undersized rule of baseline(): the served file against the whole need.
    const undersized = 96 < 0.9 * wanted;
    return { ...plain(viewport, renderedWidth, AVATAR, est), pixelWidth: 96, sourcePx: 96, needed: Math.min(wanted, 96), wanted, undersized } as unknown as Instance;
  };
  const instances = [avatar(DESK_1X, 64, 200), avatar(PHONE_A, 56, 0), avatar(PHONE_B, 56, 0)];
  const observations = [DESK_1X, PHONE_A, PHONE_B].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
  const record = buildImageRecords({
    pageUrl: PAGE,
    observations: observations as never[],
    instances,
    refName: "phone-a",
    resolved: new Map(),
    currentQuality: () => ({ quality: 75, assumed: true }),
    nextjs: false,
  })[0];

  it("keeps the layout's need whole and judges the served file against it: undersized where it has under 90% of the need", () => {
    // neededPx is capped at the known source (96); wantedPx is the layout's whole need (64, 112, 168 device px).
    expect(record.perViewport.map((p) => p.neededPx)).toEqual([64, 96, 96]);
    expect(record.perViewport.map((p) => p.wantedPx)).toEqual([64, 112, 168]);
    expect(record.perViewport.map((p) => p.undersized)).toEqual([false, true, true]);
  });

  it("says the source is smaller than the display: the wanted width, the DPR, and the file's width", () => {
    expect(record.fix.srcset).toMatchObject({ widths: [70, 96], largest: 96, source: 96, served: 96, display: 168, displayDpr: 3 });
  });
});


describe("buildImageRecords: a single-src image never gets a sizes proposal alone (val3 bug 1)", () => {
  const svgRecord = (refKind: Instance["kind"]) => {
    const src = "https://cdn.example.net/icon.svg";
    const instances = [plain(PHONE_A, 29, src, 0), plain(PHONE_B, 29, src, 0), plain(DESK_1X, 29, src, 0), plain(DESK, 29, src, 0)].map(
      (inst) => ({ ...inst, format: "svg", kind: inst.viewport.name === "phone-a" ? refKind : inst.kind, exact: 0, est: 0, estAggressive: 0 }) as Instance,
    );
    const observations = [PHONE_A, PHONE_B, DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    return buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances,
      refName: "phone-a",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    })[0];
  };

  it("an SVG with one src gets neither a sizes proposal nor a srcset, even when the reference viewport is a skipped copy", () => {
    const record = svgRecord("skipped");
    expect(record.fix.sizes).toBeUndefined();
    expect(record.fix.srcset).toBeUndefined();
    expect(record.fix.bytes.sizes ?? 0).toBe(0);
  });

  it("a raster single-src image with no saving gets no sizes proposal either", () => {
    const src = "https://cdn.example.net/photo.jpg";
    const { instances, observations } = viewportsOf(src);
    const record = buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances: instances.map((i) => ({ ...i, est: 0, estAggressive: 0 }) as Instance),
      refName: "phone-a",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    })[0];
    expect(record.fix.sizes).toBeUndefined();
  });
});

describe("buildImageRecords: a third-party image with no width parameter is the host's fix (val3 bug 5)", () => {
  it("names the host and keeps the saving counted: no srcset, sizes, width or format is the repo's to apply", () => {
    const record = build("https://cdn.vendor.example/hero.jpg");
    expect(record.fix.vendor?.host).toBe("cdn.vendor.example");
    expect(record.fix.vendor?.saved ?? 0).toBeGreaterThan(0);
    expect(record.fix.srcset).toBeUndefined();
    expect(record.fix.sizes).toBeUndefined();
    expect(record.fix.width).toBeUndefined();
    expect(record.fix.format).toBeUndefined();
    expect(record.fix.quality).toBeUndefined();
    // The saving is counted as it was before the vendor rule (the bytes are real, the owner can fix them at the host).
    expect(record.fix.bytes.saved).toBe(record.fix.vendor?.saved);
    expect(record.fix.bytes.saved).toBeGreaterThan(0);
  });

  it("keeps the advice for a third-party host whose URL names a width (the loader can resize it)", () => {
    const record = build("https://cdn.vendor.example/hero.jpg?w=640");
    expect(record.fix.vendor).toBeUndefined();
    expect(record.fix.bytes.saved).toBeGreaterThan(0);
  });
});

describe("buildImageRecords: a <picture> whose sources carry candidates is not a no-srcset image (val3 shadcn-svelte 2)", () => {
  const SRC = (w: number) => `https://example.test/hero-${w}.avif`;
  const SOURCES = [{ type: "image/avif", srcset: `${SRC(1050)} 1050w, ${SRC(1280)} 1280w, ${SRC(2560)} 2560w` }];
  const pictureRecord = () => {
    const served = SRC(1280);
    const views: [Viewport, number][] = [[PHONE_A, 262], [PHONE_B, 602], [DESK_1X, 190], [DESK, 700]];
    const instances = views.map(([viewport, rendered]) => {
      const inst = plain(viewport, rendered, served, 0);
      return { ...inst, pixelWidth: 1280, exact: 0, est: 0, estAggressive: 0, img: { ...inst.img, sources: SOURCES, srcset: "" } } as unknown as Instance;
    });
    const observations = [PHONE_A, PHONE_B, DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    return buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances,
      refName: "phone-a",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    })[0];
  };

  it("gives no 'no srcset today' variant advice when the picture's source already holds a srcset", () => {
    const record = pictureRecord();
    expect(record.fix.srcset).toBeUndefined();
    expect(record.fix.vendor).toBeUndefined();
  });

  it("the candidates the browser chooses from include the 2560 source, so a proposal is checked against it", () => {
    expect(servedCandidatesOf({ currentSrc: SRC(1280), srcset: "", sources: SOURCES }, PAGE).map((c) => c.width)).toEqual([1050, 1280, 2560]);
    expect(allSrcsetOf({ srcset: "", sources: SOURCES })).toContain("2560w");
  });
});

describe("a third-party image with no saving gets no hint (val3 review 5)", () => {
  it("a vendor image whose saving is zero has no vendor marker and no hint (a badge, a pixel, a correctly sized avatar)", async () => {
    const { hasFix } = await import("../src/images.js");
    const src = "https://img.shields.example/badge.svg";
    const { instances, observations } = viewportsOf(src);
    const record = buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances: instances.map((i) => ({ ...i, est: 0, estAggressive: 0 }) as Instance),
      refName: "phone-a",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    })[0];
    expect(record.fix.vendor).toBeUndefined();
    expect(record.fix.srcset).toBeUndefined();
    expect(record.fix.sizes).toBeUndefined();
    expect(hasFix(record)).toBe(false);
  });
});


describe("buildImageRecords: an art-directed picture saves only where its proposal applies (val4 svelte-dev 4)", () => {
  const MOBILE = "https://example.test/m-960.avif";
  const DESKTOP = "https://example.test/d-3795.avif";
  // The plain sources (no media) carry the mobile picture; the media-scoped sources carry the desktop one.
  const sources = [
    { type: "image/avif", srcset: `${MOBILE} 960w`, media: "" },
    { type: "image/avif", srcset: `https://example.test/d-1200.avif 1200w, ${DESKTOP} 3795w`, media: "(min-width: 800px)" },
  ];
  /** One picture instance at a viewport, served `url`, with the given saving estimate. */
  function pictured(viewport: Viewport, url: string, renderedWidth: number, est: number): Instance {
    const base = plain(viewport, renderedWidth, url, est);
    return { ...base, url, img: { ...base.img, srcset: "", sources, currentSrc: url } as unknown as ObservedImage } as Instance;
  }

  it("counts only the viewports served from the proposal's plain sources toward the saving", () => {
    const instances = [
      pictured(PHONE_A, MOBILE, 88, 300),
      pictured(PHONE_B, MOBILE, 88, 300),
      pictured(DESK_1X, DESKTOP, 190, 9000),
      pictured(DESK, DESKTOP, 190, 9000),
    ];
    const observations = [PHONE_A, PHONE_B, DESK_1X, DESK].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const record = buildImageRecords({
      pageUrl: PAGE,
      observations: observations as never[],
      instances,
      refName: "phone-a",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
      nextjs: false,
    })[0];
    // (300 + 300 + 0 + 0) / 4 viewports: the desktop source's 9000 B resize is another picture's, not this proposal's.
    expect(record.fix.bytes.saved).toBe(150);
  });

  it("a media condition that holds at every scanned viewport is not art direction (review 4)", () => {
    const allMedia = [{ type: "image/avif", srcset: `${DESKTOP} 3795w`, media: "(min-width: 800px)" }];
    const inst = { ...pictured(DESK, DESKTOP, 190, 9000), img: { ...pictured(DESK, DESKTOP, 190, 9000).img, sources: allMedia } as unknown as ObservedImage };
    // Without the scanned widths, the media source is art direction: the desktop file is out of scope.
    expect(inProposalScope(inst, PAGE)).toBe(false);
    // With only widths the media source holds at, it covers every viewport: nothing is art direction.
    expect(inProposalScope(inst, PAGE, [1280, 1440])).toBe(true);
    // A media of `all`, `screen` or (min-width: 0px) covers every width.
    for (const media of ["all", "screen", "(min-width: 0px)"]) {
      const every = [{ type: "image/avif", srcset: `${DESKTOP} 3795w`, media }];
      const one = { ...pictured(DESK, DESKTOP, 190, 9000), img: { ...pictured(DESK, DESKTOP, 190, 9000).img, sources: every } as unknown as ObservedImage };
      expect(inProposalScope(one, PAGE, [375, 1280])).toBe(true);
    }
    expect(inProposalScope(pictured(PHONE_A, MOBILE, 88, 300), PAGE)).toBe(true);
  });

  it("an <img src> with no srcset beside a media source: the img's own file is in scope, the media file is not (svelte-dev 4 markup, review 4)", () => {
    const mediaOnly = [{ type: "image/avif", srcset: `${DESKTOP} 3795w`, media: "(min-width: 800px)" }];
    const withSrc = (viewport: Viewport, url: string) => ({ ...pictured(viewport, url, 190, 0), img: { ...pictured(viewport, url, 190, 0).img, sources: mediaOnly, srcset: "", currentSrc: url } as unknown as ObservedImage }) as Instance;
    const phoneSrc = withSrc(PHONE_A, "https://example.test/mobile.png");
    expect(inProposalScope(phoneSrc, PAGE, [375, 1280])).toBe(true);
    expect(inProposalScope(withSrc(DESK, DESKTOP), PAGE, [375, 1280])).toBe(false);
  });
});

describe("buildImageRecords: the batch-4 agreement rules (val4 astro-docs 2, 4; react-dev 4)", () => {
  it("a lazy image that was not fetched is recorded as lazy and not fetched, not as untunable (astro-docs 2)", () => {
    const base = plain(PHONE_A, 88, "https://example.test/avatar.jpg", 0);
    // Not fetched and no served src (the loader is unknown): the lazy image of the after scan.
    const lazy = { ...base, url: "", bytes: 0, pixelWidth: 0, img: { ...base.img, currentSrc: "", lazy: true } as unknown as ObservedImage } as Instance;
    const observations = [{ viewport: PHONE_A, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }];
    const record = buildImageRecords({ pageUrl: PAGE, observations: observations as never[], instances: [lazy], refName: "phone-a", resolved: new Map(), currentQuality: () => ({ quality: 75, assumed: true }), nextjs: false })[0];
    expect(record).toBeDefined();
    expect(record.tunable.reason).toMatch(/^lazy: not fetched/);
    expect(record.tunable.width).toBe(true);
    expect(record.lazy).toBe(true);
  });

  it("the per-viewport need keeps the batch-2 rule: neededPx capped at the source, wantedPx the layout's whole need (astro-docs 4)", () => {
    const base = plain(PHONE_A, 49, "https://example.test/avatar.jpg", 0);
    const inst = { ...base, needed: 84, wanted: 98, pixelWidth: 84, undersized: true } as Instance;
    const observations = [{ viewport: PHONE_A, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }];
    const record = buildImageRecords({ pageUrl: PAGE, observations: observations as never[], instances: [inst], refName: "phone-a", resolved: new Map(), currentQuality: () => ({ quality: 75, assumed: true }), nextjs: false })[0];
    expect(record.perViewport[0].neededPx).toBe(84);
    expect(record.perViewport[0].wantedPx).toBe(98);
    expect(record.perViewport[0].undersized).toBe(true);
  });

  // The react-dev 20629188550f shape (before scan): the reference viewport's copy is a skipped duplicate, and the measured copy at
  // iphone-se is a plain file (800 px served, 303 px needed). The saving is a resize, not a quality change (val4 review 1).
  it("a resize saving is kept when the reference copy is a skipped duplicate (react-dev 20629188550f)", () => {
    const measured = plain(PHONE_A, 151, "https://example.test/react_conf_hallway.webp", 16966);
    const plainCopy = { ...measured, viewport: PHONE_A, element: 28, pixelWidth: 800, needed: 303, wanted: 303, bytes: 41758, url: "https://example.test/react_conf_hallway.webp", img: { ...measured.img, srcset: "" } as unknown as ObservedImage } as Instance;
    const duplicate = { viewport: PHONE_B, element: 28, img: measured.img, url: "https://example.test/react_conf_hallway.webp", bytes: 0, pixelWidth: 0, renderedWidth: 159, needed: 477, kind: "skipped", skipped: "duplicate", duplicateOf: 28, exact: 0, est: 0, estAggressive: 0, growth: 0, group: "", loader: "plain-img", qualityParam: "none", format: "webp" } as unknown as Instance;
    const observations = [PHONE_A, PHONE_B].map((viewport) => ({ viewport, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }));
    const record = buildImageRecords({ pageUrl: PAGE, observations: observations as never[], instances: [duplicate, plainCopy], refName: "phone-b", resolved: new Map(), currentQuality: () => ({ quality: 75, assumed: true }), nextjs: false })[0];
    expect(record.fix.bytes.resize).toBeGreaterThan(0);
    expect(record.fix.bytes.quality).toBe(0);
    expect(record.fix.bytes.saved).toBe(record.fix.bytes.resize);
    expect(record.fix.width).toBe(303);
    expect(record.fix.quality).toBeUndefined();
  });

  it("a quality saving with no scored target is not claimed: the image keeps only its sizes saving (react-dev 4)", () => {
    const base = plain(PHONE_A, 88, "https://example.test/diagram.png", 5000);
    const srcset = { ...base, kind: "srcset", img: { ...base.img, srcset: "https://example.test/diagram.png 400w" } as unknown as ObservedImage } as Instance;
    const observations = [{ viewport: PHONE_A, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }];
    const record = buildImageRecords({ pageUrl: PAGE, observations: observations as never[], instances: [srcset], refName: "phone-a", resolved: new Map(), currentQuality: () => ({ quality: 75, assumed: true }), nextjs: false })[0];
    expect(record.fix.quality).toBeUndefined();
    expect(record.fix.bytes.quality).toBe(0);
    expect(record.fix.bytes.saved).toBe(record.fix.bytes.sizes ?? 0);
    expect(record.evidence.notes.join("\n")).toMatch(/quality saving is not claimed/);
  });

  it("a srcset member past the group's samples keeps its quality saving, with the group's target (val4 review 1)", () => {
    const base = plain(PHONE_A, 88, "https://example.test/diagram.png", 5000);
    // qualityInfo.target is the group's target (remote.ts estimateQualities gives it to members past the samples).
    const member = { ...base, kind: "srcset", qualityRatio: { 2: 0.7 }, qualityInfo: { current: 75, qualityAssumed: true, sampled: false, target: 82 }, img: { ...base.img, srcset: "https://example.test/diagram.png 400w" } as unknown as ObservedImage, format: "png" } as unknown as Instance;
    const observations = [{ viewport: PHONE_A, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false }];
    const record = buildImageRecords({ pageUrl: PAGE, observations: observations as never[], instances: [member], refName: "phone-a", resolved: new Map(), currentQuality: () => ({ quality: 75, assumed: true }), nextjs: false })[0];
    expect(record.fix.quality?.perFormat.png).toBe(82);
    expect(record.fix.bytes.quality).toBeGreaterThan(0);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { attributeHiddenBytes, buildImageRecords, hiddenFixCore, hiddenFixOf, hiddenTotalsOf, type HiddenFix, type ImageRecord } from "../src/images.js";
import { hiddenLines, hiddenPagesLine, hiddenSummaryLine, hintsOf } from "../src/hints.js";
import { runScan, type Instance, type ObservedImage } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const VIEWS = { desktop: { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false }, mobile: { name: "mobile", width: 390, height: 844, dpr: 2, mobile: true } } as const;

/** One instance of a fake element at one viewport: a shown one, or a hidden one with its file's bytes. */
function instanceOf(viewport: Viewport, element: number, hidden: boolean, bytes = 10_000): Instance {
  const img = {
    index: element,
    currentSrc: `https://example.test/${element}.png`,
    renderedWidth: hidden ? 0 : 300,
    renderedHeight: hidden ? 0 : 200,
    srcset: "",
    classes: "",
    nextImage: false,
    inFirstViewport: true,
    locator: { selector: `img#e${element}`, owners: [] },
    ...(hidden ? { hidden: "display" as const, inPanel: true as const } : {}),
  } as ObservedImage;
  return {
    viewport,
    element,
    img,
    url: img.currentSrc,
    bytes,
    format: "png",
    pixelWidth: 600,
    renderedWidth: img.renderedWidth,
    needed: hidden ? 0 : 300,
    kind: hidden ? "hidden" : "plain",
    exact: 0,
    est: 0,
    estAggressive: 0,
    growth: 0,
    group: "g",
    loader: "plain-img",
    qualityParam: "no",
  } as unknown as Instance;
}

describe("hiddenFixOf", () => {
  it("is undefined when the element is shown at every viewport", () => {
    expect(hiddenFixOf([instanceOf(VIEWS.desktop, 1, false), instanceOf(VIEWS.mobile, 1, false)], 2)).toBeUndefined();
  });

  it("is a responsive twin when it is shown at some viewports and hidden at others, and bytes are per view", () => {
    const fix = hiddenFixOf([instanceOf(VIEWS.desktop, 1, false, 8000), instanceOf(VIEWS.mobile, 1, true, 12_000)], 2);
    expect(fix?.action).toBe("responsive");
    expect(fix?.widths).toEqual({ desktop: 1280, mobile: 390 });
    expect(fix?.viewports).toEqual(["mobile"]);
    expect(fix?.shownIn).toEqual(["desktop"]);
    expect(fix?.of).toBe(2);
    expect(fix?.perViewBytes).toBe(6000);
  });

  it("is lazy when the copy is in a tab panel or clipped, and removable when it is never shown", () => {
    const panel = hiddenFixOf([instanceOf(VIEWS.desktop, 2, true), instanceOf(VIEWS.mobile, 2, true)], 2);
    expect(panel?.action).toBe("lazy");
    const clipped = hiddenFixOf(
      [{ ...instanceOf(VIEWS.desktop, 3, true), img: { ...instanceOf(VIEWS.desktop, 3, true).img, hidden: "clipped", inPanel: undefined } as ObservedImage }],
      1,
    );
    expect(clipped?.action).toBe("lazy");
    const never = hiddenFixOf(
      [{ ...instanceOf(VIEWS.desktop, 4, true), img: { ...instanceOf(VIEWS.desktop, 4, true).img, hidden: "opacity", inPanel: undefined } as ObservedImage }],
      1,
    );
    expect(never?.action).toBe("never-shown-on-load");
    expect(never?.perViewBytes).toBe(10_000);
  });
});

describe("hiddenTotalsOf", () => {
  const recordOf = (fix: HiddenFix): ImageRecord => ({ id: "x", page: "p", locator: { component: [], selector: "img", classes: "", loader: "plain-img" }, tunable: { width: true, quality: true }, current: { srcsetCandidates: [] }, perViewport: [], fix: { bytes: { saved: 0, addedForSharpness: 0 } }, evidence: { rung: "measured-page", notes: [] }, hidden: fix }) as unknown as ImageRecord;
  const fixOf = (action: HiddenFix["action"], perViewBytes: number): HiddenFix => ({ reasons: ["display"], inPanel: false, viewports: ["mobile"], of: 2, widths: {}, shownIn: [], action, perViewBytes });

  it("counts the hidden records, so the cases add up to the count, and sums their bytes per view", () => {
    const totals = hiddenTotalsOf([recordOf(fixOf("lazy", 1000)), recordOf(fixOf("never-shown-on-load", 500)), { ...recordOf(fixOf("lazy", 0)), hidden: undefined } as ImageRecord], 2);
    expect(totals).toEqual({ images: 2, bytesPerView: 1500, cases: { responsive: 0, lazy: 1, "render-on-demand": 0, "never-shown-on-load": 1 } });
    expect(hiddenTotalsOf([{ ...recordOf(fixOf("lazy", 1)), hidden: undefined } as ImageRecord], 2)).toBeUndefined();
  });

  it("counts a file several records share once per viewport: eight background layers of one image are one file's bytes (mantine-docs-rc5 1)", () => {
    const pv = (viewport: string, servedBytes: number) => ({ viewport, hidden: "clipped", servedBytes }) as unknown as ImageRecord["perViewport"][number];
    const layer = (id: string, bytes: number): ImageRecord => ({ ...recordOf(fixOf("lazy", 0)), id, current: { src: "https://cdn.example/bg.png", srcsetCandidates: [] }, perViewport: [pv("mobile", bytes), pv("desktop", bytes)] } as unknown as ImageRecord);
    const other = { ...recordOf(fixOf("lazy", 0)), id: "other", perViewport: [pv("mobile", 600)] } as unknown as ImageRecord;
    const records = [...Array.from({ length: 8 }, (_, i) => layer(`layer${i}`, 1000)), other];
    attributeHiddenBytes(records, 2);
    const totals = hiddenTotalsOf(records, 2);
    // The file is 1000 B at each of two viewports: 1000 B per view, counted once, on the first layer. The other image is 600 B at one viewport: 300 B.
    expect(totals).toEqual({ images: 9, bytesPerView: 1300, cases: { responsive: 0, lazy: 9, "render-on-demand": 0, "never-shown-on-load": 0 } });
    expect(records[0].hidden!.perViewBytes).toBe(1000);
    expect(records[0].hidden!.sharedWith).toBeUndefined();
    expect(records[1].hidden!.perViewBytes).toBe(0);
    expect(records[1].hidden!.sharedWith).toBe("layer0");
    // The hints' notShown values (the record shares) add up to the page total.
    expect(records.reduce((sum, r) => sum + r.hidden!.perViewBytes, 0)).toBe(totals!.bytesPerView);
  });

  it("prints the summary line with the cases, and the PR-comment line over the pages", () => {
    const hidden = { images: 3, bytesPerView: 2048, cases: { responsive: 1, lazy: 1, "render-on-demand": 0, "never-shown-on-load": 1 } };
    expect(hiddenSummaryLine(hidden)).toBe("loaded but not shown: 3 image(s), 2 KB/view (responsive 1, lazy 1, never shown on load 1); not in the savings");
    const page = (images: number) => ({ url: "https://example.test/", status: "ok", hidden: { images, bytesPerView: 1024, cases: { responsive: images, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 } } }) as never;
    expect(hiddenPagesLine([page(2), page(1)])).toMatch(/^loaded but not shown: 3 image\(s\), 2 KB\/view \(responsive 3/);
    expect(hiddenPagesLine([{ url: "u", status: "ok" } as never])).toBeUndefined();
  });
});

describe("buildImageRecords and the hints of a hidden image", () => {
  it("keeps a hidden element out of the sizes and the savings, and prints its bytes apart", () => {
    const desk = instanceOf(VIEWS.desktop, 1, false, 8000);
    const mob = instanceOf(VIEWS.mobile, 1, true, 12_000);
    const observations = [
      { viewport: VIEWS.desktop, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
      { viewport: VIEWS.mobile, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
    ] as never[];
    const [record] = buildImageRecords({
      pageUrl: "https://example.test/",
      observations,
      instances: [desk, mob],
      refName: "desktop",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
    });
    expect(record.hidden?.action).toBe("responsive");
    expect(record.perViewport.find((p) => p.viewport === "mobile")?.hidden).toBe("display");
    expect(record.perViewport.find((p) => p.viewport === "mobile")?.renderedCssPx).toBe(0);
    // The shown viewport still gets its own sizes; the hidden one adds nothing to the saving.
    expect(record.fix.bytes.saved).toBe(0);
  });

  it("does not count a responsive twin's hidden-viewport bytes in its saving", () => {
    const build = (mobileBytes: number) => {
      const desk = instanceOf(VIEWS.desktop, 1, false, 8000);
      const mob = instanceOf(VIEWS.mobile, 1, true, mobileBytes);
      const observations = [
        { viewport: VIEWS.desktop, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
        { viewport: VIEWS.mobile, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
      ] as never[];
      const [record] = buildImageRecords({
        pageUrl: "https://example.test/",
        observations,
        instances: [desk, mob],
        refName: "desktop",
        resolved: new Map(),
        currentQuality: () => ({ quality: 75, assumed: true }),
      });
      return record;
    };
    const small = build(1_000);
    const large = build(400_000);
    expect(large.hidden?.perViewBytes).toBeGreaterThan(small.hidden?.perViewBytes ?? 0);
    // The hidden copy's download is reported apart; the saving is the shown copy's alone.
    expect(large.fix.bytes.saved).toBe(small.fix.bytes.saved);
    expect(large.fix.bytes.saved).toBeLessThanOrEqual(8000);
  });
  it("gives a copy that is never shown on load no sizes claim, and no vector claim even when flat", () => {
    const desk = instanceOf(VIEWS.desktop, 1, true, 8000);
    const mob = instanceOf(VIEWS.mobile, 1, true, 12_000);
    const observations = [
      { viewport: VIEWS.desktop, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
      { viewport: VIEWS.mobile, responses: new Map(), images: [], load: "fresh", blocked: false, blockedRequests: 0, nextjs: false },
    ] as never[];
    const flat = { flat: true, colors: 4, edgeRatio: 0.01 } as never;
    const [record] = buildImageRecords({
      pageUrl: "https://example.test/",
      observations,
      instances: [{ ...desk, flatness: flat }, { ...mob, flatness: flat }],
      refName: "desktop",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
    });
    expect(record.hidden?.shownIn).toEqual([]);
    expect(record.fix.vector).toBeUndefined();
    expect(record.fix.sizes).toBeUndefined();
  });

  it("names the fix in its lines, and the media condition of a responsive twin from the viewport widths", () => {
    const twin = { reasons: ["display" as const], inPanel: false, viewports: ["mobile"], shownIn: ["desktop"], of: 2, widths: { mobile: 390, desktop: 1280 }, action: "responsive" as const, perViewBytes: 6000 };
    const text = hiddenLines(twin).join("\n");
    expect(text).toMatch(/loaded but not shown on load: 6 KB\/view, hidden at 1 of 2 viewport\(s\)/);
    expect(text).toMatch(/media="\(min-width: 1280px\)"/);
    expect(hiddenLines({ ...twin, viewports: ["desktop"], shownIn: ["mobile"], widths: { mobile: 390, desktop: 1280 } }).join("\n")).toMatch(/media="\(max-width: 390px\)"/);
    expect(hiddenLines({ reasons: ["clipped"], inPanel: false, viewports: ["mobile"], shownIn: [], of: 2, widths: { mobile: 390 }, action: "lazy", perViewBytes: 1 }).join("\n")).toMatch(/loading="lazy"/);
    expect(hiddenLines({ reasons: ["opacity"], inPanel: false, viewports: ["mobile", "desktop"], shownIn: [], of: 2, widths: { mobile: 390, desktop: 1280 }, action: "never-shown-on-load", perViewBytes: 1 }).join("\n")).toMatch(/remove it, or load it on demand/);
  });


  it("never advises lazy for an image that already has loading=lazy: it says why it still loads", () => {
    const entries = [
      { viewport: { name: "mobile", width: 390 }, bytes: 90_000, hidden: "clipped" as const, inPanel: false, hover: false, lazy: true },
      { viewport: { name: "desktop", width: 1280 }, bytes: 90_000, inPanel: false, hover: false, lazy: true },
    ];
    const fix = hiddenFixCore(entries, 2);
    // Already loading="lazy" and still loaded: render on demand, never lazy again (rc8: mantine-docs 1, primevue 1).
    expect(fix?.action).toBe("render-on-demand");
    expect(fix?.alreadyLazy).toBe(true);
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    // A slide clipped sideways: lazy does not defer it inside the vertical band, so the fix is to render the slides on demand (val3 item 3).
    expect(text).toMatch(/already loading="lazy" and still loaded: a clipped element sideways/);
    // No carousel flag on the clipping box: the text does not name a carousel (astro-docs-rc8 4).
    expect(text).toMatch(/never scrolls into view while clipped/);
    expect(text).not.toMatch(/carousel/);
    expect(text).not.toMatch(/add loading="lazy"/);
    const plain = hiddenFixCore(entries.map((e) => ({ ...e, lazy: false })), 2);
    expect(plain?.alreadyLazy).toBeUndefined();
    expect(hiddenLines(plain as NonNullable<typeof plain>).join("\n")).toMatch(/add loading="lazy"/);
  });

  it("gives an animated image that is never shown on load no encode (the media phase reads only the records that have one)", () => {
    const base = instanceOf(VIEWS.desktop, 7, true, 50_000);
    const hiddenAnimated = { ...base, img: { ...base.img, inPanel: undefined }, animated: { format: "gif", frames: 10, durationMs: 1000, loop: 0, width: 300, height: 200, alpha: false } } as unknown as Instance;
    const [record] = buildImageRecords({
      pageUrl: "https://example.test/",
      observations: [{ viewport: VIEWS.desktop, responses: new Map(), images: [] } as never],
      instances: [hiddenAnimated],
      refName: "desktop",
      resolved: new Map(),
      currentQuality: () => ({ quality: 75, assumed: true }),
    });
    expect(record.hidden?.action).toBe("never-shown-on-load");
    expect(record.fix.animated).toBeUndefined();
  });

  it("gives a hidden-only image a hint with no saving and no sizes line", () => {
    const hidden = { reasons: ["opacity"] as const, inPanel: false, viewports: ["desktop"], shownIn: [], of: 1, widths: { desktop: 1280 }, action: "never-shown-on-load" as const, perViewBytes: 10_000 };
    const record = { id: "h1", page: "https://example.test/", locator: { component: [], selector: "img#x", classes: "", loader: "plain-img" }, tunable: { width: true, quality: true }, current: { sizes: undefined, srcsetCandidates: [] }, perViewport: [], fix: { bytes: { saved: 0, addedForSharpness: 0 } }, evidence: { rung: "measured-page", notes: [] }, hidden } as unknown as ImageRecord;
    const [hint] = hintsOf({ url: "https://example.test/", images: [record] } as never);
    expect(hint.hidden?.action).toBe("never-shown-on-load");
    expect(hint.bytes.saved).toBe(0);
    // The loaded-but-not-shown bytes are in the JSON too, apart from the saving (val3 item 3: text and JSON agree).
    expect(hint.bytes.notShown).toBe(10_000);
    expect(hint.sizes.proposed).toBeUndefined();
  });
});

// A page with each way an image can be loaded but not shown, served by a local server; scanned with real Chromium.
describe("scan of loaded-but-not-shown images", () => {
  let base = "";
  let server: Server | undefined;
  let bodyPage = "";
  const names = ["twinDesk", "twinMob", "slide1", "slide2", "slide3", "tabImg", "detailsImg", "opaImg", "visImg", "zeroImg", "shownImg", "tinyImg", "shownCard", "hoverAlt"];

  beforeAll(async () => {
    const files: Record<string, Buffer> = {};
    for (const [i, name] of names.entries()) {
      files[name] = await sharp({ create: { width: 600 + i, height: 400, channels: 3, background: { r: 40 + i * 9, g: 120, b: 200 - i * 7 } } })
        .png()
        .toBuffer();
    }
    files.bgVis = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#7a3" } }).png().toBuffer();
    files.bgNone = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#37a" } }).png().toBuffer();
    const img = (name: string) => `<img id="${name}" src="/${name}.png" alt="">`;
    bodyPage = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>body</title><style>
      html, body { overflow: hidden; height: 100px; }
      .below { margin-top: 900px; }
    </style></head><body><div class="below">${img("shownImg")}</div></body></html>`;
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>hidden</title><style>
      .desktop-only { width: 600px; height: 400px; }
      .mobile-only { width: 300px; height: 200px; }
      @media (max-width: 600px) { .desktop-only { display: none; } }
      @media (min-width: 601px) { .mobile-only { display: none; } }
      #carousel { width: 300px; height: 200px; overflow: hidden; }
      #track { display: flex; width: 900px; }
      #track img { width: 300px; height: 200px; flex: none; }
      #opaImg { opacity: 0; width: 300px; height: 200px; }
      #visImg { visibility: hidden; width: 300px; height: 200px; }
      #zeroImg { width: 0; height: 0; }
      #shownImg { width: 300px; height: 200px; }
      #tinyImg { width: 8px; height: 8px; }
      .alt { display: none; width: 300px; height: 200px; }
      .card:hover .alt { display: block; }
      #bgVis { visibility: hidden; width: 300px; height: 100px; background: url(/bgVis.png) center / cover; }
      #bgNone { display: none; width: 300px; height: 100px; background: url(/bgNone.png) center / cover; }
    </style></head><body>
      <div class="card">${img("shownCard")}${img("hoverAlt").replace("<img", '<img class="alt"')}</div>
      <div id="bgVis"></div><div id="bgNone"></div>
      ${img("twinDesk").replace("<img", '<img class="desktop-only"')}
      ${img("twinMob").replace("<img", '<img class="mobile-only"')}
      <div id="carousel"><div id="track">${img("slide1")}${img("slide2")}${img("slide3")}</div></div>
      <div role="tabpanel" hidden>${img("tabImg")}</div>
      <details><summary>More</summary>${img("detailsImg")}</details>
      ${img("opaImg")}${img("visImg")}${img("zeroImg")}${img("shownImg")}${img("tinyImg")}
    </body></html>`;
    const started = await new Promise<{ base: string; server: Server }>((resolve) => {
      const s = createServer((req: IncomingMessage, res: ServerResponse) => {
        const url = req.url ?? "";
        const file = /^\/([A-Za-z0-9]+)\.png$/.exec(url)?.[1];
        if (file && files[file]) {
          res.writeHead(200, { "content-type": "image/png" });
          return res.end(files[file]);
        }
        if (url === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(page);
        }
        if (url === "/body") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(bodyPage);
        }
        res.writeHead(404);
        res.end();
      });
      s.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, server: s }));
    });
    server = started.server;
    base = started.base;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  // A page whose body clips to 100 px: its overflow propagates to the viewport, so the content below is scrolled, not clipped.
  const scanBody = async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-hidden-"));
    const [result] = await runScan([`${base}/body`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [VIEWS.desktop], log: () => {} });
    return result;
  };

  const scan = async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-hidden-"));
    const [result] = await runScan([`${base}/`], {
      outDir: out,
      cwd: out,
      aggressive: false,
      quality: false,
      viewports: [VIEWS.desktop, VIEWS.mobile],
      log: () => {},
    });
    return result;
  };
  const named = (images: ImageRecord[] | undefined, id: string) => (images ?? []).find((r) => r.locator.selector.includes(`#${id}`));

  it("finds each hidden copy with its reason, its viewports and the fix for its case", async () => {
    const result = await scan();
    expect(result.status).toBe("ok");
    const twinDesk = named(result.images, "twinDesk");
    expect(twinDesk?.hidden?.action).toBe("responsive");
    expect(twinDesk?.hidden?.viewports).toEqual(["mobile"]);
    expect(twinDesk?.hidden?.shownIn).toEqual(["desktop"]);
    expect(twinDesk?.perViewport.find((p) => p.viewport === "mobile")?.hidden).toBe("display");
    expect(named(result.images, "twinMob")?.hidden?.viewports).toEqual(["desktop"]);
    expect(named(result.images, "slide2")?.hidden?.reasons).toEqual(["clipped"]);
    // slide2 and slide3 sit clipped sideways inside the carousel, at the top of the page (inside the lazy band): render on demand.
    expect(named(result.images, "slide2")?.hidden?.action).toBe("render-on-demand");
    expect(named(result.images, "slide3")?.hidden?.action).toBe("render-on-demand");
    expect(named(result.images, "slide1")?.hidden).toBeUndefined();
    expect(named(result.images, "tabImg")?.hidden?.action).toBe("lazy");
    expect(named(result.images, "tabImg")?.hidden?.inPanel).toBe(true);
    // The content of a closed <details> renders when it opens: lazy, not removable.
    expect(named(result.images, "detailsImg")?.hidden?.action).toBe("lazy");
    expect(named(result.images, "detailsImg")?.hidden?.inPanel).toBe(true);
    expect(named(result.images, "opaImg")?.hidden?.reasons).toEqual(["opacity"]);
    expect(named(result.images, "opaImg")?.hidden?.action).toBe("never-shown-on-load");
    expect(named(result.images, "visImg")?.hidden?.reasons).toEqual(["visibility"]);
    expect(named(result.images, "zeroImg")?.hidden?.reasons).toEqual(["zero-size"]);
    // A hover swap: a sibling shown by a :hover rule is on demand, not removable.
    expect(named(result.images, "hoverAlt")?.hidden?.hover).toBe(true);
    expect(named(result.images, "hoverAlt")?.hidden?.action).toBe("lazy");
    expect(named(result.images, "shownCard")?.hidden).toBeUndefined();
    // A hidden CSS background is reported when its file was downloaded, and not when it was not.
    const bgVis = named(result.images, "bgVis");
    expect(bgVis?.kind).toBe("css-background");
    expect(bgVis?.hidden?.reasons).toEqual(["visibility"]);
    expect(bgVis?.perViewport[0].hidden).toBe("visibility");
    expect(bgVis?.perViewport[0].servedBytes).toBeGreaterThan(0);
    expect(bgVis?.fix.width).toBeUndefined();
    expect(named(result.images, "bgNone")?.hidden).toBeUndefined();
  }, 180_000);

  it("never calls a shown image hidden, and keeps the tiny visible one as under 16 px", async () => {
    const result = await scan();
    expect(named(result.images, "shownImg")?.hidden).toBeUndefined();
    expect(named(result.images, "shownImg")?.perViewport.every((p) => p.hidden === undefined)).toBe(true);
    expect(named(result.images, "tinyImg")?.hidden).toBeUndefined();
    expect(named(result.images, "tinyImg")?.perViewport[0].skipped).toBe("under 16 px");
  }, 180_000);

  it("does not call an image hidden by a body or html that clips to its own height (the overflow goes to the viewport)", async () => {
    const result = await scanBody();
    expect(result.status).toBe("ok");
    expect(named(result.images, "shownImg")?.hidden).toBeUndefined();
  }, 180_000);

  it("adds the page's hidden bytes apart from the savings, and gives no sizes claim to a hidden copy", async () => {
    const result = await scan();
    // Ten image elements and one hidden background layer (bgNone was never downloaded, so it is not counted).
    expect(result.hidden?.images).toBe(11);
    const cases = result.hidden?.cases ?? { responsive: 0, lazy: 0, "render-on-demand": 0, "never-shown-on-load": 0 };
    expect(cases.responsive + cases.lazy + cases["render-on-demand"] + cases["never-shown-on-load"]).toBe(result.hidden?.images);
    expect(cases["render-on-demand"]).toBe(2);
    expect(result.hidden?.bytesPerView).toBeGreaterThan(0);
    expect(named(result.images, "opaImg")?.fix.bytes.saved).toBe(0);
    expect(named(result.images, "opaImg")?.fix.quality).toBeUndefined();
  }, 180_000);
});

describe("hiddenLines: a lazy hint says what lazy can and cannot defer (val3 item 3)", () => {
  it("names the component that fetches the file before the img exists (Radix Avatar) as a limit, for a non-carousel element", () => {
    const entries = [
      { viewport: { name: "mobile", width: 390 }, bytes: 20_000, hidden: "display" as const, inPanel: true, hover: false, lazy: true },
      { viewport: { name: "desktop", width: 1280 }, bytes: 20_000, hidden: "display" as const, inPanel: true, hover: false, lazy: true },
    ];
    const fix = hiddenFixCore(entries, 2);
    // Already loading="lazy" and still loaded: render on activation, and the Radix note stays (rc8: lazy would not reach its fetch).
    expect(fix?.action).toBe("render-on-demand");
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    expect(text).toMatch(/Radix Avatar's new Image\(\)/);
    expect(text).not.toMatch(/add loading="lazy"/);
  });

  it("gives a not-yet-lazy sideways slide the caveat that lazy works only outside the vertical band", () => {
    // A carousel: its clipping box is one (the carousel flag), so the text names the slide.
    const entries = [{ viewport: { name: "mobile", width: 390 }, bytes: 90_000, hidden: "clipped" as const, inPanel: false, hover: false, lazy: false, carousel: true }];
    const fix = hiddenFixCore(entries, 1);
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    expect(text).toMatch(/add loading="lazy" only if the slide is outside the vertical lazy band/);
    expect(text).toMatch(/render the off-screen slides on demand/);
  });
});

describe("revealed by an interaction is load-on-demand, never remove, and apart from a hover swap (val3 radix-website 2, review 6)", () => {
  it("a hidden element revealed by an interaction (a tooltip, menu, dialog or closed wrapper) gets the lazy action and the on-interaction wording", () => {
    const entries = [
      { viewport: { name: "mobile", width: 390 }, bytes: 30_000, hidden: "display" as const, inPanel: false, hover: false, revealed: true, lazy: false },
      { viewport: { name: "desktop", width: 1280 }, bytes: 30_000, hidden: "display" as const, inPanel: false, hover: false, revealed: true, lazy: false },
    ];
    const fix = hiddenFixCore(entries, 2);
    expect(fix?.action).toBe("lazy");
    expect(fix?.revealed).toBe(true);
    expect(fix?.hover).toBeUndefined();
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    expect(text).toMatch(/shown on interaction \("mobile", "desktop"\): load it on demand/);
    expect(text).not.toMatch(/a hover swap/);
    expect(text).not.toMatch(/remove it/);
  });

  it("a real hover swap keeps its own wording", () => {
    const entries = [{ viewport: { name: "desktop", width: 1280 }, bytes: 30_000, hidden: "display" as const, inPanel: false, hover: true, lazy: false }];
    const fix = hiddenFixCore(entries, 1);
    expect(fix?.action).toBe("lazy");
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    expect(text).toMatch(/a hover swap/);
    expect(text).not.toMatch(/shown on interaction/);
  });

  it("a carousel slide clipped sideways inside an open accordion is not revealed: it keeps the sideways text", () => {
    // The observer sets `revealed` only for a closed-state wrapper, so an open accordion's carousel carries no revealed flag.
    // A carousel: its clipping box is one (the carousel flag), so the text names the slide.
    const entries = [{ viewport: { name: "mobile", width: 390 }, bytes: 90_000, hidden: "clipped" as const, inPanel: false, hover: false, lazy: false, carousel: true }];
    const fix = hiddenFixCore(entries, 1);
    expect(fix?.revealed).toBeUndefined();
    const text = hiddenLines(fix as NonNullable<typeof fix>).join("\n");
    expect(text).toMatch(/add loading="lazy" only if the slide is outside the vertical lazy band/);
    expect(text).not.toMatch(/shown on interaction/);
  });
});

describe("an animated hidden image keeps its notShown bytes in the JSON (val3 review 10)", () => {
  it("the animated branch of hintsOf keeps bytes.notShown next to its encode saving", () => {
    const record = {
      id: "anim1", page: "https://example.test/", locator: { component: [], selector: "img#gif", classes: "", loader: "plain-img" },
      tunable: { width: true, quality: true }, current: { src: "https://example.test/a.gif", srcsetCandidates: [], quality: 75 },
      lazy: false, lcpViewports: [], perViewport: [], fix: { bytes: { saved: 0, addedForSharpness: 0 }, animated: { info: { format: "gif", frames: 3, durationMs: 1000, loop: 0 }, context: "img", perViewBytes: 50_000 } },
      hidden: { reasons: ["clipped"], inPanel: false, viewports: ["mobile"], shownIn: [], of: 1, widths: { mobile: 390 }, action: "lazy", perViewBytes: 12_000 },
      evidence: { rung: "measured-page", notes: [] },
    };
    const [hint] = hintsOf({ url: "https://example.test/", images: [record] } as never);
    expect(hint.animated).toBeDefined();
    expect(hint.bytes.notShown).toBe(12_000);
  });
});


// rc5 (mantine-docs 2, primevue 1, svelte-dev 4, react-dev 10): a carousel slide or marquee item clipped sideways inside the vertical
// lazy band is loaded by lazy anyway, so its action is "render on demand" and its hint has no lazy line.
describe("hiddenFixCore: a clipped element inside the vertical lazy band (rc5)", () => {
  const entry = (name: string, width: number, inBand?: boolean) => ({
    viewport: { name, width },
    bytes: 5000,
    hidden: "clipped" as const,
    inPanel: false,
    hover: false,
    lazy: false,
    ...(inBand === undefined ? {} : { inBand }),
  });

  it("is render-on-demand when every hidden viewport has the clipped element inside the band", () => {
    const fix = hiddenFixCore([entry("phone", 390, true), entry("desk", 1280, true), { ...entry("tablet", 768, true), hidden: undefined }], 3);
    expect(fix?.action).toBe("render-on-demand");
    const lines = hiddenLines(fix!).join("\n");
    expect(lines).toContain("inside the lazy band, where loading=\"lazy\" loads it at once");
    // No instruction to add lazy (the "Do not add" sentence is the only mention).
    expect(lines).not.toMatch(/add loading="lazy" only if|add loading="lazy", or/);
    expect(lines).toContain('Do not add loading="lazy".');
  });

  it("stays lazy when the clipped slide is outside the band (lazy defers it there)", () => {
    expect(hiddenFixCore([entry("phone", 390, false), entry("desk", 1280, false)], 2)?.action).toBe("lazy");
    expect(hiddenFixCore([entry("phone", 390), entry("desk", 1280)], 2)?.action).toBe("lazy");
  });

  it("stays lazy when one hidden viewport is not a sideways slide in the band", () => {
    expect(hiddenFixCore([entry("phone", 390, true), entry("desk", 1280, false)], 2)?.action).toBe("lazy");
  });

  it("counts render on demand in the summary line only when there is one", () => {
    const cases = { responsive: 0, lazy: 0, "render-on-demand": 2, "never-shown-on-load": 0 };
    expect(hiddenSummaryLine({ images: 2, bytesPerView: 10240, cases })).toBe(
      "loaded but not shown: 2 image(s), 10 KB/view (responsive 0, lazy 0, render on demand 2, never shown on load 0); not in the savings",
    );
  });
});

describe("the render-on-demand wording when the band is measured against an overflow:hidden box (Fable review 6)", () => {
  const entry = (name: string, bandHedged?: boolean) => ({
    viewport: { name, width: 390 },
    bytes: 5000,
    hidden: "clipped" as const,
    inPanel: false,
    hover: false,
    lazy: false,
    inBand: true,
    ...(bandHedged === undefined ? {} : { bandHedged }),
  });

  it("hedges the lazy advice for an overflow:hidden box (a transform track is not verified to defer)", () => {
    const fix = hiddenFixCore([entry("phone", true), entry("desk", true)], 2);
    expect(fix?.action).toBe("render-on-demand");
    expect(fix?.bandHedged).toBe(true);
    const text = hiddenLines(fix!).join("\n");
    expect(text).toContain("where loading=\"lazy\" may not defer it; rendering it on demand does.");
    expect(text).not.toContain("Do not add");
  });

  it("keeps the categorical advice for a real scroll container inside the band", () => {
    const fix = hiddenFixCore([entry("phone"), entry("desk")], 2);
    expect(fix?.bandHedged).toBeUndefined();
    expect(hiddenLines(fix!).join("\n")).toContain("Do not add loading=\"lazy\".");
  });
});

// rc8 1 (mantine-docs 1 and 2, primevue 1, vuetify-docs): a slide or marquee logo in a transform track inside an overflow:hidden box (not a
// scroll container) is loaded by lazy and not shown, and lazy does not defer it: the action is render-on-demand, from the before scan, whatever
// its distance. An element already loading="lazy" that still loaded is render-on-demand too. Lazy stays for what lazy defers.
describe("hiddenFixCore: a clipped track in an overflow:hidden box is render-on-demand (rc8 1)", () => {
  const clipEntry = (name: string, width: number, over: { inBand?: boolean; lazy?: boolean; bandHedged?: boolean; carousel?: boolean } = {}) => ({
    viewport: { name, width },
    bytes: 20_000,
    hidden: "clipped" as const,
    inPanel: false,
    hover: false,
    lazy: over.lazy ?? false,
    inBand: over.inBand ?? false,
    bandHedged: over.bandHedged ?? true,
    ...(over.carousel === true ? { carousel: true } : {}),
  });

  it("is render-on-demand for a slide in a clip box far past the band (the case lazy measured 0 on)", () => {
    const fix = hiddenFixCore([clipEntry("phone", 390), clipEntry("desk", 1280)], 2);
    expect(fix?.action).toBe("render-on-demand");
    expect(fix?.bandHedged).toBe(true);
  });

  it("is render-on-demand for an element already loading=lazy that still loaded, in a scroll container too", () => {
    expect(hiddenFixCore([clipEntry("phone", 390, { lazy: true, bandHedged: false }), clipEntry("desk", 1280, { lazy: true, bandHedged: false })], 2)?.action).toBe("render-on-demand");
    const scroll = { ...clipEntry("phone", 390, { lazy: true, bandHedged: false }) };
    expect(hiddenFixCore([scroll], 1)?.action).toBe("render-on-demand");
  });

  it("keeps lazy for a clipped element below the band in a real scroll container (lazy defers it there)", () => {
    const scroll = (name: string, width: number) => ({ ...clipEntry(name, width, { bandHedged: false }), inBand: false });
    expect(hiddenFixCore([scroll("phone", 390), scroll("desk", 1280)], 2)?.action).toBe("lazy");
  });

  it("gives the clip-box slide a text with no lazy line, and the hedge; the lazy text keeps its own advice", () => {
    const fix = hiddenFixCore([clipEntry("phone", 390), clipEntry("desk", 1280)], 2);
    const text = hiddenLines(fix!).join("\n");
    expect(text).toContain('where loading="lazy" may not defer it; rendering it on demand does.');
    expect(text).not.toMatch(/add loading="lazy"/);
    const lazy = hiddenLines(hiddenFixCore([{ ...clipEntry("phone", 390, { bandHedged: false, carousel: true }), inBand: false }], 1)!).join("\n");
    expect(lazy).toContain('add loading="lazy" only if the slide is outside the vertical lazy band');
    // A plain clipped element (no carousel flag) is "the element", not "the slide" (Fable review 1).
    const plain = hiddenLines(hiddenFixCore([{ ...clipEntry("phone", 390, { bandHedged: false }), inBand: false }], 1)!).join("\n");
    expect(plain).toContain('add loading="lazy" only if the element is outside the vertical lazy band');
    expect(plain).not.toMatch(/slide|carousel/);
    expect(lazy).not.toContain("already loading");
  });

  it("reads the already-lazy clip-box slide as render-on-demand in the summary cases", () => {
    const fix = hiddenFixCore([clipEntry("phone", 390, { lazy: true, bandHedged: false })], 1);
    expect(fix?.action).toBe("render-on-demand");
    expect(hiddenLines(fix!).join("\n")).toContain("already loading=\"lazy\" and still loaded");
  });
});

// astro-docs-rc8 4: a clipped row (FacePile avatars in a flex column with overflow: hidden) is "clipped", not a carousel. The carousel is
// named only when the clipping box is one (the scan's carousel flag).
describe("render-on-demand text names a carousel only for a carousel box (astro-docs-rc8 4)", () => {
  const clipEntry = (carousel: boolean) => ({
    viewport: { name: "mobile", width: 390 },
    bytes: 1_000,
    hidden: "clipped" as const,
    inPanel: false,
    hover: false,
    lazy: false,
    inBand: false,
    bandHedged: true,
    ...(carousel ? { carousel: true } : {}),
  });

  it("does not name a carousel for a plain clipped row", () => {
    const fix = hiddenFixCore([clipEntry(false)], 1);
    expect(fix?.action).toBe("render-on-demand");
    expect(fix?.carousel).toBeUndefined();
    const text = hiddenLines(fix!).join("\n");
    expect(text).not.toMatch(/carousel|marquee/);
    expect(text).toContain("a clipped element");
    expect(text).toContain("never scrolls into view while clipped");
  });

  it("names the carousel when the clipping box is one", () => {
    const fix = hiddenFixCore([clipEntry(true)], 1);
    expect(fix?.carousel).toBe(true);
    expect(hiddenLines(fix!).join("\n")).toContain("Render the off-screen slides on demand (the carousel's lazy option");
  });
});

describe("hiddenLines: a repeated file names the item that counts its bytes (mantine-docs-rc5 1)", () => {
  it("says the file is the same as the earlier item, with no bytes of its own", () => {
    const fix: HiddenFix = { reasons: ["display"], inPanel: false, viewports: ["mobile"], of: 2, widths: {}, shownIn: [], action: "lazy", perViewBytes: 0, sharedWith: "layer0" };
    const text = hiddenLines(fix).join("\n");
    expect(text).toContain("the same file as layer0 (shared at");
    expect(text).toContain("its bytes are counted on that item, not here");
    expect(text).not.toMatch(/0 KB\/view, hidden at/);
  });
});

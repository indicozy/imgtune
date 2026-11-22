// The resource analyzers (src/resources/): compression and favicons on synthetic records, the phase's dedupe across
// viewports, and the text rendering. No browser: the capture is tested in resources-scan.test.ts.
import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { optimize } from "svgo";
import { analyzer as compression, MIN_BYTES, SAMPLE_BYTES, TYPICAL_BROTLI_RATIO } from "../src/resources/compression.js";
import { analyzer as favicon, decodableFrameOf, decodeIcoBmp, icoExportStep, largestPngFrame, roleOf } from "../src/resources/favicon.js";
import { analyzeResources, labelFinding, REFETCH_MAX_BYTES, runPhaseWith } from "../src/resources/phase.js";
import { completeFontFaces, fontFaceRulesOf } from "../src/resources/capture.js";
import { dedupeOncePerSite, distinctById, findingTier, resourceLinesOf, resourceTotalsLine, siteResourceTotalsLine } from "../src/resources/report.js";
import { ANALYZERS } from "../src/resources/index.js";
import type { PageContext, ResourceAnalyzer, ResourceFinding, ResourceRecord } from "../src/resources/types.js";
import type { Viewport } from "../src/types.js";

const page = "https://site.example/";

/** A repetitive text body of about `bytes` bytes: compresses well, so brotli saves most of it. */
function textBody(bytes: number): Buffer {
  const line = ".card-item{display:flex;margin:0 auto;color:#334455;transition:all .2s ease}\n";
  return Buffer.from(line.repeat(Math.ceil(bytes / line.length)).slice(0, bytes));
}

function recordOf(over: Partial<ResourceRecord> & { url: string; body?: Buffer }): ResourceRecord {
  const body = over.body;
  return {
    pageUrl: page,
    viewport: "desktop",
    resourceType: "script",
    contentType: "text/javascript",
    bytes: body?.length ?? 0,
    status: 200,
    thirdParty: false,
    ...over,
  };
}

function contextOf(over: Partial<PageContext> = {}): PageContext {
  return {
    url: page,
    viewport: { name: "desktop", width: 1440, height: 900, dpr: 1 },
    text: "",
    usedFonts: [],
    fontFaces: [],
    icons: [],
    audio: [],
    lottie: [],
    models: [],
    ...over,
  };
}

const noFetch = { get: async () => undefined } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];

describe("compression analyzer", () => {
  it("wants an uncompressed text-like response of at least 1 KB, and nothing else", () => {
    const big = recordOf({ url: `${page}a.js`, bytes: 5000 });
    expect(compression.wants(big)).toBe(true);
    expect(compression.wants({ ...big, contentEncoding: "br" })).toBe(false);
    expect(compression.wants({ ...big, bytes: MIN_BYTES - 1 })).toBe(false);
    expect(compression.wants({ ...big, contentType: "image/png" })).toBe(false);
    expect(compression.wants({ ...big, contentType: "image/svg+xml" })).toBe(true);
    expect(compression.wants({ ...big, contentType: "font/woff2" })).toBe(false);
    expect(compression.wants({ ...big, status: 404 })).toBe(false);
  });

  it("reports the brotli saving of a text body, measured", async () => {
    const body = textBody(60_000);
    const [finding] = await compression.analyze([recordOf({ url: `${page}app.js`, body, bytes: body.length })], contextOf());
    expect(finding).toBeDefined();
    expect(finding.kind).toBe("compression");
    expect(finding.estimate).toBe(false);
    expect(finding.bytes).toBe(60_000);
    expect(finding.savedBytes).toBeGreaterThan(40_000);
    expect(finding.savedBytes).toBeLessThanOrEqual(60_000);
    expect(finding.details).toMatchObject({ host: "site.example", contentType: "text/javascript", files: 1 });
    expect(finding.fix.join(" ")).toMatch(/brotli/);
  });

  it("groups the files of one host and content type into one finding", async () => {
    const a = textBody(30_000);
    const b = textBody(40_000);
    const findings = await compression.analyze(
      [recordOf({ url: `${page}a.js`, body: a, bytes: a.length }), recordOf({ url: `${page}b.js`, body: b, bytes: b.length })],
      contextOf(),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].details).toMatchObject({ files: 2, bytes: 70_000 });
  });

  it("drops a group that saves less than 1 KB", async () => {
    const noise = randomBytes(4096);
    expect(await compression.analyze([recordOf({ url: `${page}n.js`, body: noise, bytes: noise.length })], contextOf())).toEqual([]);
  });

  it("a record with no body (streamed past the settle, or over the refetch cap) is estimated from its size, never called measured", async () => {
    const [f] = await compression.analyze([recordOf({ url: `${page}big.js`, bytes: 900_000 })], contextOf());
    expect(f).toBeDefined();
    expect(f.estimate).toBe(true);
    expect(f.savedBytes).toBe(900_000 - Math.round(900_000 * TYPICAL_BROTLI_RATIO));
    expect(f.details?.brotliBytes).toBe(Math.round(900_000 * TYPICAL_BROTLI_RATIO));
  });

  it("encodes only a sample of a body over the sample size, and labels it an estimate", async () => {
    const body = textBody(SAMPLE_BYTES + 500_000);
    const [finding] = await compression.analyze([recordOf({ url: `${page}big.js`, body, bytes: body.length })], contextOf());
    expect(finding?.estimate).toBe(true);
    expect(finding?.savedBytes).toBeGreaterThan(0);
  });
});

/** A PNG of `px` square with noise, so its size is real (not a flat colour that compresses to nothing). */
async function noisyPng(px: number, sigma = 60): Promise<Buffer> {
  return sharp({ create: { width: px, height: px, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma } } })
    .png()
    .toBuffer();
}

/** An ICO file with one PNG frame of the given image. */
function icoOf(png: Buffer, px: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = px === 256 ? 0 : px;
  entry[1] = px === 256 ? 0 : px;
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

/**
 * The DIB of an ICO BMP frame (no file header): a 40-byte header (height doubled when `mask` is given), the colour rows bottom-up,
 * then the 1-bit AND mask rows. `pixel` gives [r, g, b, a] for each top-down (x, y); `transparent` marks the mask bits.
 */
function dibOf(width: number, height: number, bpp: 24 | 32, pixel: (x: number, y: number) => number[], transparent?: (x: number, y: number) => boolean): Buffer {
  const stride = Math.ceil((width * bpp) / 32) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const dib = Buffer.alloc(40 + stride * height + (transparent ? maskStride * height : 0));
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(width, 4);
  dib.writeInt32LE(transparent ? height * 2 : height, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(bpp, 14);
  for (let y = 0; y < height; y++) {
    const row = 40 + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const at = row + x * (bpp / 8);
      dib[at] = b;
      dib[at + 1] = g;
      dib[at + 2] = r;
      if (bpp === 32) dib[at + 3] = a ?? 255;
    }
  }
  if (transparent) {
    const maskAt = 40 + stride * height;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (transparent(x, y)) dib[maskAt + (height - 1 - y) * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return dib;
}

describe("ICO BMP frames", () => {
  // Blue everywhere, with one green pixel at the top-left and one red at the bottom-right: a flipped or channel-swapped decode fails.
  const marked = (x: number, y: number): number[] => {
    if (x === 0 && y === 0) return [0, 255, 0, 255];
    if (x === 3 && y === 3) return [255, 0, 0, 255];
    return [0, 0, 255, 255];
  };

  it("decodes a 32-bit frame to top-down RGBA, with its marked pixels in place", () => {
    const decoded = decodeIcoBmp(dibOf(4, 4, 32, marked), 4, 4);
    expect(decoded).toBeDefined();
    expect(decoded?.width).toBe(4);
    const at = (x: number, y: number) => [...(decoded?.raw.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4) ?? [])];
    expect(at(0, 0)).toEqual([0, 255, 0, 255]);
    expect(at(3, 3)).toEqual([255, 0, 0, 255]);
    expect(at(3, 0)).toEqual([0, 0, 255, 255]);
    expect(at(0, 3)).toEqual([0, 0, 255, 255]);
  });

  it("decodes a 24-bit frame, and takes its transparency from the AND mask", () => {
    const decoded = decodeIcoBmp(dibOf(5, 3, 24, marked, (x, y) => x === 4 && y === 0), 5, 3);
    expect(decoded).toBeDefined();
    const at = (x: number, y: number) => [...(decoded?.raw.subarray((y * 5 + x) * 4, (y * 5 + x) * 4 + 4) ?? [])];
    expect(at(0, 0)).toEqual([0, 255, 0, 255]);
    expect(at(4, 0)).toEqual([0, 0, 255, 0]);
    expect(at(4, 2)).toEqual([0, 0, 255, 255]);
  });

  it("decodes an 8-bit frame through its palette", () => {
    // Two palette entries (B, G, R, reserved): index 0 is red, index 1 is green. Rows are bottom-up, four bytes each.
    const dib = Buffer.alloc(40 + 8 + 4 * 4);
    dib.writeUInt32LE(40, 0);
    dib.writeInt32LE(4, 4);
    dib.writeInt32LE(4, 8);
    dib.writeUInt16LE(1, 12);
    dib.writeUInt16LE(8, 14);
    dib.writeUInt32LE(2, 32);
    dib.set([0, 0, 255, 0, 0, 255, 0, 0], 40);
    // Top-down index rows: [0 1 0 1] on the top row, [1 1 1 1] below. Stored bottom-up, so the bottom row comes first.
    const indexRows = [[0, 1, 0, 1], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (let y = 0; y < 4; y++) dib.set(indexRows[3 - y], 48 + y * 4);
    const decoded = decodeIcoBmp(dib, 4, 4);
    const at = (x: number, y: number) => [...(decoded?.raw.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4) ?? [])];
    expect(at(0, 0)).toEqual([255, 0, 0, 255]);
    expect(at(1, 0)).toEqual([0, 255, 0, 255]);
    expect(at(0, 1)).toEqual([0, 255, 0, 255]);
  });

  it("reads a 32-bit frame whose alpha bytes are all 0 through the mask", () => {
    const decoded = decodeIcoBmp(dibOf(4, 4, 32, () => [9, 9, 9, 0], (x, y) => x === 1 && y === 1), 4, 4);
    const alphaAt = (x: number, y: number) => decoded?.raw[(y * 4 + x) * 4 + 3];
    expect(alphaAt(1, 1)).toBe(0);
    expect(alphaAt(0, 0)).toBe(255);
  });

  it("leaves a frame it cannot decode undefined: a compressed, 4-bit or short frame, or a size that does not match", () => {
    const frame = dibOf(4, 4, 32, marked);
    const compressed = Buffer.from(frame);
    compressed.writeUInt32LE(1, 16);
    expect(decodeIcoBmp(compressed, 4, 4)).toBeUndefined();
    const fourBit = Buffer.from(frame);
    fourBit.writeUInt16LE(4, 14);
    expect(decodeIcoBmp(fourBit, 4, 4)).toBeUndefined();
    expect(decodeIcoBmp(frame.subarray(0, 60), 4, 4)).toBeUndefined();
    expect(decodeIcoBmp(frame, 8, 4)).toBeUndefined();
  });

  it("measures an ICO whose only frame is BMP (48 px), instead of calling it unreadable", async () => {
    // A 64 px 32-bit frame: its DIB is over 10 KB, so the favicon is flagged, and the re-encode reads the frame's pixels.
    const dib = dibOf(64, 64, 32, () => [40, 120, 200, 255], (x, y) => x < 4 && y < 4);
    const header = Buffer.alloc(6);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    const entry = Buffer.alloc(16);
    entry[0] = 64;
    entry[1] = 64;
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(dib.length, 8);
    entry.writeUInt32LE(22, 12);
    const body = Buffer.concat([header, entry, dib]);
    const url = `${page}favicon.ico`;
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/x-icon", body, bytes: body.length, resourceType: "other" })], contextOf());
    expect(finding?.details).toMatchObject({ source: "64x64", px: 32 });
    expect(finding?.details?.rebuiltBytes).toEqual(expect.any(Number));
    expect(finding?.title).not.toMatch(/unreadable|not measured/);
  });
});

describe("favicon analyzer", () => {
  it("reads the largest PNG frame of an ICO", async () => {
    const png = await noisyPng(64, 10);
    expect(largestPngFrame(icoOf(png, 64))?.equals(png)).toBe(true);
    expect(largestPngFrame(Buffer.from("not an icon at all"))).toBeUndefined();
  });

  it("flags a favicon over 10 KB with a measured 32 px re-encode", async () => {
    const body = await noisyPng(512);
    const url = `${page}favicon.png`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/png" }] });
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/png", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(finding).toBeDefined();
    expect(finding.estimate).toBe(false);
    expect(finding.details).toMatchObject({ role: "favicon", px: 32 });
    expect(finding.savedBytes).toBeGreaterThan(body.length * 0.9);
    expect(finding.title).toMatch(/per first visit/);
  });

  it("reads an ICO through its PNG frame", async () => {
    const png = await noisyPng(256);
    const body = icoOf(png, 256);
    const url = `${page}favicon.ico`;
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/x-icon", body, bytes: body.length, resourceType: "other" })], contextOf());
    expect(finding?.savedBytes).toBeGreaterThan(0);
    expect(finding?.details).toMatchObject({ source: "256x256" });
  });

  it("starts an ICO's fix from the frame it reads, since sharp cannot read an ICO", async () => {
    const png = await noisyPng(256);
    const body = icoOf(png, 256);
    const url = `${page}favicon.ico`;
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/x-icon", body, bytes: body.length, resourceType: "other" })], contextOf());
    const first = finding?.fix[0] ?? "";
    expect(first).toContain("export the largest frame first (256x256, directory entry 0");
    // magick exports the frame at its own size (PNG32); sharp-cli does the 32 px resize the estimate assumes (val5 vuetify-docs 1,
    // val6 astrowind 2). The export comes first.
    expect(first).toContain("magick 'favicon.ico[0]' PNG32:favicon-frame.png");
    expect(first).toContain("then npx sharp-cli@6.1.0 -i favicon-frame.png -o favicon-32.png -f png -c 9 --fit cover resize 32 32");
    expect(first.indexOf("magick")).toBeLessThan(first.indexOf("npx sharp-cli"));
  });

  it("names a directory entry, and quotes a file name with spaces, in the ICO export step", () => {
    const step = icoExportStep("https://site.example/My%20icon.ico", { index: 1, width: 48, height: 48 });
    expect(step).toContain("directory entry 1");
    expect(step).toContain("magick 'My icon.ico[1]' PNG32:favicon-frame.png");
    expect(step).toContain("magick identify 'My icon.ico'");
  });

  it("measures the linked icon, and /favicon.ico only when no favicon link exists (val5 vuetify-docs 2, astrowind 3)", async () => {
    const linked = `${page}favicon-frame.png`;
    const ctxLinked = contextOf({ icons: [{ rel: "icon", href: linked, type: "image/png" }] });
    expect(roleOf(ctxLinked, `${page}favicon.ico`)).toBeUndefined();
    expect(roleOf(ctxLinked, linked)).toBe("favicon");
    expect(roleOf(contextOf({ icons: [] }), `${page}favicon.ico`)).toBe("favicon");
    expect(roleOf(contextOf({ icons: [{ rel: "apple-touch-icon", href: `${page}a.png` }] }), `${page}favicon.ico`)).toBe("favicon");
    // A Safari mask-icon is an icon link, not a favicon: it is not measured, and it does not stop /favicon.ico being the fallback.
    const mask = contextOf({ icons: [{ rel: "mask-icon", href: `${page}mask.svg` }] });
    expect(roleOf(mask, `${page}mask.svg`)).toBeUndefined();
    expect(roleOf(mask, `${page}favicon.ico`)).toBe("favicon");
  });

  it("gives a linked favicon under the bar a row with no saving, so the new file is visible (val5 primevue 2)", async () => {
    const body = await noisyPng(16, 5);
    const url = `${page}favicon-32.png`;
    const ctx = contextOf({ icons: [{ rel: "shortcut icon", href: url, type: "image/png", sizes: "32x32" }] });
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/png", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(finding).toBeDefined();
    expect(finding.savedBytes).toBe(0);
    expect(finding.bytes).toBe(body.length);
    expect(finding.fix).toEqual([]);
  });

  it("does not treat a vector logo with a small embedded texture as a bitmap wrapper (val6 review 6)", async () => {
    const texture = await noisyPng(32, 5);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><path d="M0 0h500v500H0z" fill="#336699"/><circle cx="250" cy="250" r="120" fill="#fff"/><image width="64" height="64" href="data:image/png;base64,${texture.toString("base64")}"/></svg>`;
    const body = Buffer.from(svg.padEnd(12 * 1024, " "));
    const url = `${page}logo.svg`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/svg+xml" }] });
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/svg+xml", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(finding).toBeDefined();
    expect(finding.details?.wrapped).toBeUndefined();
    expect(finding.fix.join("\n")).not.toMatch(/only wraps/);
  });

  it("re-encodes an SVG that only wraps a bitmap as that bitmap, not an SVGO hint (val5 astro-bloomfolio 2)", async () => {
    const png = await noisyPng(512);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512"><image width="512" height="512" href="data:image/png;base64,${png.toString("base64")}"/></svg>`;
    const body = Buffer.from(svg.padEnd(12 * 1024, " "));
    const url = `${page}favicon.svg`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/svg+xml" }] });
    const [finding] = await favicon.analyze([recordOf({ url, contentType: "image/svg+xml", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(finding).toBeDefined();
    expect(finding.details).toMatchObject({ wrapped: "png", px: 32 });
    expect(finding.fix.join("\n")).not.toMatch(/npx svgo|serve it as an optimised SVG/);
    expect(finding.fix[0]).toMatch(/replace the SVG with a 32x32 PNG/);
    expect(finding.savedBytes).toBeGreaterThan(body.length * 0.5);
  });

  it("flags an apple-touch-icon over 30 KB against 180 px, and lists a small linked icon with no saving", async () => {
    const big = await noisyPng(1024);
    const small = await noisyPng(16, 5);
    const apple = `${page}apple.png`;
    const tiny = `${page}small.png`;
    const ctx = contextOf({
      icons: [
        { rel: "apple-touch-icon", href: apple },
        { rel: "icon", href: tiny },
      ],
    });
    const findings = await favicon.analyze(
      [
        recordOf({ url: apple, contentType: "image/png", body: big, bytes: big.length, resourceType: "image" }),
        recordOf({ url: tiny, contentType: "image/png", body: small, bytes: small.length, resourceType: "image" }),
      ],
      ctx,
    );
    // The small linked icon is a row with no saving (the after scan shows the new file), the big one a saving.
    expect(findings).toHaveLength(2);
    expect(findings.find((f) => f.url === apple)?.details).toMatchObject({ role: "apple-touch", px: 180 });
    expect(findings.find((f) => f.url === tiny)).toMatchObject({ savedBytes: 0, details: { small: true } });
  });
});

describe("resource phase", () => {
  const desktop: Viewport = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
  const phone: Viewport = { name: "phone", width: 390, height: 844, dpr: 3, mobile: true };

  it("dedupes the findings of the viewports by id, keeping the largest bytes", async () => {
    const body = textBody(50_000);
    const url = `${page}shared.js`;
    const views = [
      { viewport: desktop, resources: [recordOf({ url, body, bytes: body.length, viewport: "desktop" })] },
      { viewport: phone, resources: [recordOf({ url, body: body.subarray(0, 40_000), bytes: 40_000, viewport: "phone" })] },
    ];
    const findings = await analyzeResources(views, page, { fetcher: noFetch, allowPrivate: false });
    expect(findings).toHaveLength(1);
    expect(findings[0].bytes).toBe(50_000);
  });

  it("fetches /favicon.ico when the page links only an apple-touch or mask icon, and never fetches a mask icon (val6 review 7)", async () => {
    const png = await noisyPng(512);
    const apple = `${page}apple-touch.png`;
    const mask = `${page}mask.svg`;
    const fetched: string[] = [];
    const fetcher = { get: async (url: string) => { fetched.push(url); return url === `${page}favicon.ico` ? png : undefined; } } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const views = [{ viewport: desktop, resources: [], pageContext: { ...contextOf(), icons: [{ rel: "apple-touch-icon", href: apple }, { rel: "mask-icon", href: mask }] } }];
    const findings = await analyzeResources(views, page, { fetcher, allowPrivate: false });
    expect(fetched).toContain(`${page}favicon.ico`);
    expect(fetched).not.toContain(mask);
    expect(findings.some((f) => f.kind === "favicon" && f.url === `${page}favicon.ico`)).toBe(true);
  });

  it("fetches a declared icon the page did not load, and sniffs its type", async () => {
    const png = await noisyPng(512);
    const iconUrl = `${page}icon-512.png`;
    const fetcher = { get: async (url: string) => (url === iconUrl ? png : undefined) } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const views = [{ viewport: desktop, resources: [], pageContext: { ...contextOf(), icons: [{ rel: "icon", href: iconUrl }] } }];
    const findings: ResourceFinding[] = await analyzeResources(views, page, { fetcher, allowPrivate: false });
    expect(findings.map((f) => f.kind)).toEqual(["favicon"]);
    expect(findings[0].url).toBe(iconUrl);
  });

  it("does not judge a fetched icon's encoding: only the favicon analyzer takes it", async () => {
    // A mask icon (SVG) the page never loaded: the phase fetches it, decoded, so compression must not see it.
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${"<path d='M0 0L10 10'/>".repeat(200)}</svg>`);
    const url = `${page}mask.svg`;
    const fetcher = { get: async () => svg } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const views = [{ viewport: desktop, resources: [], pageContext: { ...contextOf(), icons: [{ rel: "mask-icon", href: url }] } }];
    const findings = await analyzeResources(views, page, { fetcher, allowPrivate: false });
    expect(findings.filter((f) => f.kind === "compression")).toEqual([]);
  });

  it("fetches again a wanted response the capture kept no body for, once per URL", async () => {
    const body = textBody(50_000);
    const url = `${page}range.js`;
    const calls: string[] = [];
    const fetcher = { get: async (u: string) => (calls.push(u), body) } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const bodiless = recordOf({ url, bytes: 50_000, status: 206, viewport: "desktop" });
    const views = [
      { viewport: desktop, resources: [bodiless] },
      { viewport: phone, resources: [{ ...bodiless, viewport: "phone" }] },
    ];
    const findings = await analyzeResources(views, page, { fetcher, allowPrivate: false });
    expect(calls.filter((u) => u === url)).toEqual([url]);
    expect(findings.map((f) => f.kind)).toEqual(["compression"]);
  });

  it("does not fetch again a large response the capture kept no body for (over REFETCH_MAX_BYTES)", async () => {
    const url = `${page}big.js`;
    const calls: string[] = [];
    const fetcher = { get: async (u: string) => (calls.push(u), textBody(10)) } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const big = recordOf({ url, bytes: REFETCH_MAX_BYTES + 1, status: 206, viewport: "desktop" });
    await analyzeResources([{ viewport: desktop, resources: [big] }], page, { fetcher, allowPrivate: false });
    expect(calls.filter((u) => u === url)).toEqual([]);
  });

  it("does not fetch again a response that no analyzer wants", async () => {
    const url = `${page}photo.png`;
    const calls: string[] = [];
    const fetcher = { get: async (u: string) => (calls.push(u), Buffer.alloc(10)) } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    await analyzeResources([{ viewport: desktop, resources: [recordOf({ url, contentType: "video/mp4", bytes: 9_000_000, body: undefined })] }], page, { fetcher, allowPrivate: false });
    expect(calls.filter((u) => u === url)).toEqual([]);
  });

  it("keeps a cross-site icon under the third-party policy (images are a kept type)", async () => {
    const png = await noisyPng(512);
    const icon = "https://cdn.other.example/i.png";
    const calls: string[] = [];
    const fetcher = { get: async (url: string) => (calls.push(url), png) } as unknown as Parameters<typeof analyzeResources>[2]["fetcher"];
    const views = [{ viewport: desktop, resources: [], pageContext: { ...contextOf(), icons: [{ rel: "icon", href: icon }] } }];
    const findings = await analyzeResources(views, page, { fetcher, allowPrivate: false, thirdParty: { block: true, allowHosts: [] } });
    expect(calls).toEqual([icon]);
    expect(findings[0]?.url).toBe(icon);
  });
});

describe("font face URLs from stylesheet text", () => {
  it("reads the src URL and unicode-range of each rule, made absolute against the sheet", () => {
    const css = `@font-face{font-family:"Inter";font-weight:400;font-style:normal;src:url(/f/inter.woff2) format("woff2");unicode-range:U+0000-00FF}
@font-face{font-family:Inter;font-weight:700;src:local(Inter), url("../f/inter-bold.woff2")}`;
    const rules = fontFaceRulesOf(css, "https://cdn.example/css/site.css");
    expect(rules).toEqual([
      { family: "inter", weight: "400", style: "normal", unicodeRange: "U+0000-00FF", url: "https://cdn.example/f/inter.woff2" },
      { family: "inter", weight: "700", style: "normal", unicodeRange: undefined, url: "https://cdn.example/f/inter-bold.woff2" },
    ]);
  });

  it("completes a face the CSSOM left without a URL, and keeps the faces no rule matches", () => {
    const rules = fontFaceRulesOf(`@font-face{font-family:Inter;font-weight:400;src:url(https://cdn.example/a.woff2)}`, "https://x.example/s.css");
    const faces = [
      { family: "Inter", weight: "400", style: "normal", status: "loaded" },
      { family: "Other", weight: "400", style: "normal", status: "loaded" },
    ];
    const [inter, other] = completeFontFaces(faces, rules);
    expect(inter.url).toBe("https://cdn.example/a.woff2");
    expect(other.url).toBeUndefined();
  });
});

describe("cross-viewport merge", () => {
  const desktop: Viewport = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
  const phone: Viewport = { name: "phone", width: 390, height: 844, dpr: 3, mobile: true };
  const unusedFace = (url: string): ResourceFinding => ({
    id: "font:face",
    kind: "font",
    url,
    bytes: 1000,
    savedBytes: 0,
    estimate: false,
    title: "unused face",
    fix: [],
    details: { unused: true, perViewport: "all" },
  });

  it("keeps a perViewport-all finding only when every viewport reports it", async () => {
    const finder = (views: string[]) => ({
      kind: "font" as const,
      wants: () => true,
      analyze: async (_r: ResourceRecord[], ctx: PageContext) => (views.includes(ctx.viewport.name) ? [unusedFace(`${page}f.woff2`)] : []),
    });
    expect(await mergeWith(finder(["desktop"]), [desktop, phone])).toEqual([]);
    expect(await mergeWith(finder(["desktop", "phone"]), [desktop, phone])).toHaveLength(1);
  });

  it("sorts informational findings after the savings, and keeps them out of the totals", () => {
    const saving: ResourceFinding = { ...unusedFace("x"), id: "s", savedBytes: 500, details: undefined, title: "saves" };
    const info: ResourceFinding = { ...unusedFace("y"), id: "i", savedBytes: 0, details: undefined, title: "info" };
    const line = resourceTotalsLine([info, saving]);
    expect(line).toMatch(/^resources: 1 finding\(s\), saves ~0 KB\/view, 1 informational, not in the image totals$/);
    expect(resourceTotalsLine([info])).toMatch(/^resources: no saving, 1 informational/);
  });
});

/** Runs the phase with one analyzer registered in place of the defaults' behaviour: the kind is the analyzer's. */
async function mergeWith(analyzer: { kind: "font"; wants: () => boolean; analyze: (r: ResourceRecord[], c: PageContext) => Promise<ResourceFinding[]> }, viewports: Viewport[]): Promise<ResourceFinding[]> {
  // The phase reads the registry; the test drives the same merge through analyzeResources with a font record present.
  const views = viewports.map((viewport) => ({ viewport, resources: [recordOf({ url: `${page}f.woff2`, contentType: "font/woff2", body: Buffer.alloc(4) })] }));
  return runPhaseWith([analyzer as unknown as ResourceAnalyzer], views, page, { fetcher: noFetch, allowPrivate: false });
}

describe("resource report lines", () => {
  const finding: ResourceFinding = {
    id: "compression:abc",
    kind: "compression",
    url: `${page}app.js`,
    bytes: 60_000,
    savedBytes: 50_000,
    estimate: false,
    title: "1 text/javascript file(s) from site.example sent uncompressed",
    fix: ["enable brotli for text/javascript"],
  };

  it("totals the findings and marks an estimate", () => {
    expect(resourceTotalsLine([])).toBeUndefined();
    expect(resourceTotalsLine([finding])).toMatch(/^resources: 1 finding\(s\), saves ~49 KB\/view, not in the image totals$/);
    expect(resourceTotalsLine([{ ...finding, estimate: true }])).toMatch(/est\. in part/);
  });

  it("counts a file several pages share once per view: the site total is the mean over the pages (val5 react-router 1)", () => {
    // The same 49 KB finding on two pages is 49 KB per view, not 98. A page with no finding counts 0 in the mean, as an image page does.
    expect(siteResourceTotalsLine([[finding], [finding]])).toMatch(/^resources: 1 finding\(s\), saves ~49 KB\/view,/);
    expect(siteResourceTotalsLine([[finding], []])).toMatch(/^resources: 1 finding\(s\), saves ~24 KB\/view,/);
    expect(siteResourceTotalsLine([[], []])).toBeUndefined();
    // Single-page totals are unchanged.
    expect(siteResourceTotalsLine([[finding]])).toBe(resourceTotalsLine([finding]));
  });

  it("lists a file several pages share once in the site totals and once in the rows (val5 radix-website 2)", () => {
    const svg: ResourceFinding = { id: "svg:abc", kind: "svg", url: `${page}marketing/dropdown.svg`, bytes: 54_000, savedBytes: 34_000, estimate: false, title: "svg", fix: [] };
    expect(siteResourceTotalsLine([[svg], [svg]])).toMatch(/^resources: 1 finding\(s\), saves ~33 KB\/view,/);
    expect(distinctById([svg, { ...svg }, finding])).toHaveLength(2);
  });

  it("renders one row and its first fix line per finding", () => {
    const lines = resourceLinesOf([finding], (text) => text);
    expect(lines[0]).toMatch(/^ {2}resources:/);
    expect(lines[1]).toMatch(/^ {4}compression: 1 text\/javascript/);
    expect(lines[2]).toMatch(/^ {6}fix: enable brotli/);
    expect(resourceLinesOf([], (text) => text)).toEqual([]);
  });

  it("counts a favicon once per site: the same URL on several pages is one saving in the totals", () => {
    const icon: ResourceFinding = { id: "favicon:z", kind: "favicon", url: `${page}favicon.ico`, bytes: 15_052, savedBytes: 14_500, estimate: false, title: "favicon", fix: [] };
    const total = resourceTotalsLine([icon, { ...icon }, { ...icon }]) ?? "";
    expect(total).toMatch(/~14\.2 KB once per first visit \(favicon\)/);
    expect(total).not.toMatch(/42\.5 KB|28\.4 KB/);
    expect(dedupeOncePerSite([icon, { ...icon }, finding])).toHaveLength(2);
  });

  it("gives a favicon's saving per first visit, in the row and in the totals, never per view", () => {
    const icon: ResourceFinding = {
      id: "favicon:abc",
      kind: "favicon",
      url: `${page}favicon.ico`,
      bytes: 15_052,
      savedBytes: 14_500,
      estimate: false,
      title: "favicon /favicon.ico: 48x48, 14.7 KB per first visit; a 32 px PNG is 1.1 KB",
      fix: ["replace with a 32x32 PNG"],
    };
    const row = resourceLinesOf([icon], (text) => text).join("\n");
    expect(row).toContain("saves 14.2 KB per first visit");
    expect(row).not.toMatch(/\/view/);
    const total = resourceTotalsLine([icon]) ?? "";
    expect(total).toMatch(/^resources: 1 finding\(s\), ~14\.2 KB once per first visit \(favicon\)/);
    expect(total).not.toMatch(/\/view/);
    // Mixed with a per-view saving, the per-view total carries only that finding's bytes.
    const mixed = resourceTotalsLine([icon, finding]) ?? "";
    expect(mixed).toMatch(/saves ~49 KB\/view, ~14\.2 KB once per first visit/);
  });
});

describe("the analyzer registry", () => {
  it("registers one analyzer per kind, and each wants at least its own kind of response", () => {
    expect(ANALYZERS.map((a) => a.kind).sort()).toEqual(["audio", "compression", "favicon", "font", "lottie", "model", "svg"]);
    const fontFile: ResourceRecord = {
      url: "https://shop.example/inter.woff2",
      pageUrl: "https://shop.example/",
      viewport: "desktop",
      resourceType: "font",
      contentType: "font/woff2",
      bytes: 40_000,
      status: 200,
      thirdParty: false,
    };
    expect(ANALYZERS.find((a) => a.kind === "font")?.wants(fontFile)).toBe(true);
    expect(ANALYZERS.find((a) => a.kind === "model")?.wants(fontFile)).toBe(false);
  });

  it("adds no bytes for an informational finding (no saving) to the totals", () => {
    const info: ResourceFinding = { id: "favicon:x", kind: "favicon", url: "https://shop.example/favicon.ico", bytes: 50_000, savedBytes: 0, estimate: false, title: "favicon", fix: [] };
    const line = resourceTotalsLine([info]) ?? "";
    expect(line).toContain("no saving");
    expect(line).toContain("not in the image totals");
    expect(line).not.toMatch(/saves ~/);
  });
});

describe("third-party and lead findings", () => {
  const base = (over: Partial<ResourceFinding>): ResourceFinding => ({
    id: "x",
    kind: "compression",
    url: `${page}app.js`,
    bytes: 60_000,
    savedBytes: 50_000,
    estimate: false,
    title: "a finding",
    fix: [],
    ...over,
  });

  it("labels a file on another registrable domain as third-party, and keeps a same-site subdomain first-party", () => {
    const vendor = labelFinding(base({ url: "https://cdn.vendor.example/lib.js" }), "https://www.site.example/");
    expect(vendor.title).toBe("third-party (ask the vendor): a finding");
    expect(vendor.details?.thirdParty).toBe(true);
    const own = labelFinding(base({ url: "https://static.site.example/app.js" }), "https://www.site.example/");
    expect(own.title).toBe("a finding");
    expect(own.details?.thirdParty).toBeUndefined();
  });

  it("words a third-party minify line as a request to the vendor, and a first-party one as a change here (val5 react-dev 8)", () => {
    const minify = (url: string) => base({ kind: "js", url, fix: ["enable minification for index.js", "expected: about 14 KB less transfer (estimate)"], details: { minify: true } });
    const vendor = labelFinding(minify("https://786946de.sandpack-bundler-4bw.pages.dev/index.af0b290c.js"), "https://react.example/learn");
    expect(vendor.title).toMatch(/^third-party \(ask the vendor\): /);
    expect(vendor.fix[0]).toBe("ask the vendor to serve index.js minified (a third-party file: no change in this repo)");
    expect(vendor.fix[1]).toBe("expected: about 14 KB less transfer (estimate)");
    const own = labelFinding(minify("https://react.example/index.js"), "https://react.example/learn");
    expect(own.fix[0]).toBe("enable minification for index.js");
  });

  it("labels a small saving of a weak kind as a lead, and leaves a real saving of that kind alone", () => {
    const small = labelFinding(base({ kind: "svg", savedBytes: 2_000 }), page);
    expect(small.title).toBe("lead: a finding");
    expect(findingTier(small)).toBe(2);
    expect(findingTier(labelFinding(base({ kind: "svg", savedBytes: 9_000 }), page))).toBe(0);
    expect(findingTier(labelFinding(base({ kind: "compression", savedBytes: 2_000 }), page))).toBe(0);
  });

  it("totals first-party savings apart from third-party ones and leads", () => {
    const first = base({ id: "a" });
    const third = labelFinding(base({ id: "b", url: "https://cdn.vendor.example/lib.js", savedBytes: 20 * 1024 }), page);
    const lead = labelFinding(base({ id: "c", kind: "favicon", savedBytes: 1024 }), page);
    const line = resourceTotalsLine([first, third, lead]) ?? "";
    expect(line).toBe("resources: 1 finding(s), saves ~49 KB/view; third-party 1 finding(s) ~20 KB/view (ask the vendor); 1 lead(s) ~1 KB/view (small), not in the image totals");
    expect(resourceTotalsLine([third])).toMatch(/^resources: no first-party saving; third-party 1 finding/);
  });
});

describe("responses that start late", () => {
  // A stub analyzer: one font finding per record, saving 4 KB, so the tier and the lead rule are what the test reads.
  const stub = {
    kind: "font",
    wants: () => true,
    analyze: async (records: ResourceRecord[]): Promise<ResourceFinding[]> =>
      records.map((r) => ({ id: `font:${r.url}`, kind: "font", url: r.url, bytes: r.bytes, savedBytes: 4096, estimate: false, title: `font ${r.url}`, fix: [] })),
  } as unknown as ResourceAnalyzer;
  const loadedAt = 1_000_000;
  const desktop: Viewport = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
  const record = (url: string, startedAt: number | undefined): ResourceRecord => ({
    url,
    pageUrl: page,
    viewport: "desktop",
    resourceType: "font",
    contentType: "font/woff2",
    bytes: 9000,
    status: 200,
    thirdParty: !url.startsWith(page),
    startedAt,
  });
  const byUrl = (findings: ResourceFinding[], url: string) => findings.find((f) => f.url === url)!;

  it("makes a third-party response that starts after the 2 s window a lead, and keeps its saving", async () => {
    const late = `https://cdn.other.example/late.woff2`;
    const findings = await runPhaseWith([stub], [{ viewport: desktop, loadedAt, resources: [record(late, loadedAt + 2500)] }], page, { fetcher: noFetch, allowPrivate: false });
    const f = byUrl(findings, late);
    expect(f.details?.lead).toBe(true);
    expect(f.savedBytes).toBe(4096);
    expect(findingTier(f)).toBe(2);
    expect(f.title).toContain("lead: ");
  });

  it("keeps the claim of a first-party response that starts late, with details.late", async () => {
    const late = `${page}late.woff2`;
    const findings = await runPhaseWith([stub], [{ viewport: desktop, loadedAt, resources: [record(late, loadedAt + 2500)] }], page, { fetcher: noFetch, allowPrivate: false });
    const f = byUrl(findings, late);
    expect(f.details?.late).toBe(true);
    expect(f.details?.lead).toBeUndefined();
    expect(findingTier(f)).toBe(0);
    expect(f.savedBytes).toBe(4096);
  });

  it("leaves a response that starts within 2 s of the load, or has no timing, as it was", async () => {
    const early = `https://cdn.other.example/early.woff2`;
    const edge = `${page}edge.woff2`;
    const untimed = `https://cdn.other.example/untimed.woff2`;
    const findings = await runPhaseWith(
      [stub],
      [{ viewport: desktop, loadedAt, resources: [record(early, loadedAt + 300), record(edge, loadedAt + 2000), record(untimed, undefined)] }],
      page,
      { fetcher: noFetch, allowPrivate: false },
    );
    for (const url of [early, edge, untimed]) {
      const f = byUrl(findings, url);
      expect(f.details?.lead).toBeUndefined();
      expect(f.details?.late).toBeUndefined();
      expect(findingTier(f)).toBe(url === early || url === untimed ? 1 : 0);
    }
  });
});

describe("one claim per byte per file, in the resource phase", () => {
  // Two kinds claim 8 KB each on one 10 KB file. The phase caps them without any JavaScript pass (a page with only notes has none).
  const claimer = (kind: string, saved: number): ResourceAnalyzer =>
    ({
      kind,
      wants: () => true,
      analyze: async (records: ResourceRecord[]): Promise<ResourceFinding[]> =>
        records.map((r) => ({ id: `${kind}:${r.url}`, kind: kind as ResourceFinding["kind"], url: r.url, bytes: r.bytes, savedBytes: saved, estimate: false, title: `${kind} ${r.url}`, fix: [] })),
    }) as unknown as ResourceAnalyzer;

  it("caps the claims of two kinds on one URL at the file's bytes, with no JavaScript findings", async () => {
    const url = `${page}app.svg`;
    const viewport: Viewport = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
    const findings = await runPhaseWith(
      [claimer("svg", 8000), claimer("compression", 8000)],
      [{ viewport, resources: [recordOf({ url, body: Buffer.alloc(10_000), contentType: "image/svg+xml", resourceType: "image" })] }],
      page,
      { fetcher: noFetch, allowPrivate: false },
    );
    // The page has only a note (no JavaScript findings, so no JavaScript pass ever merges): the phase's cap still holds.
    const pageWithNote = { resources: findings, jsNotes: ["not judged: \"did not run during load\" check for product has 1 scanned page of its route type (needs 2)"] };
    const total = pageWithNote.resources.filter((f) => f.url === url).reduce((sum, f) => sum + f.savedBytes, 0);
    expect(total).toBe(10_000);
    // The higher-ranked kind keeps its claim; the other is cut to what the file has left.
    expect(findings.find((f) => f.kind === "svg")?.savedBytes).toBe(8000);
    expect(findings.find((f) => f.kind === "compression")?.savedBytes).toBe(2000);
  });
});

describe("ICO frame layout and selection", () => {
  /** An 8-bit BMP frame DIB: a palette, one index per pixel in rows padded to 4 bytes (the padding is garbage: it must not be read),
   *  and an AND mask when `transparent` is given. */
  function dib8(width: number, height: number, palette: number[][], index: (x: number, y: number) => number, transparent?: (x: number, y: number) => boolean): Buffer {
    const stride = Math.ceil((width * 8) / 32) * 4;
    const maskStride = Math.ceil(width / 32) * 4;
    const pixelsAt = 40 + palette.length * 4;
    const xorEnd = pixelsAt + stride * height;
    const dib = Buffer.alloc(xorEnd + (transparent ? maskStride * height : 0), 0xee);
    dib.writeUInt32LE(40, 0);
    dib.writeInt32LE(width, 4);
    dib.writeInt32LE(transparent ? height * 2 : height, 8);
    dib.writeUInt16LE(1, 12);
    dib.writeUInt16LE(8, 14);
    dib.writeUInt32LE(0, 16); // BI_RGB (the buffer is filled with 0xee, so it is written, not left)
    dib.writeUInt32LE(palette.length, 32);
    palette.forEach(([r, g, b], i) => dib.set([b, g, r, 0], 40 + i * 4));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) dib[pixelsAt + (height - 1 - y) * stride + x] = index(x, y);
    }
    if (transparent) {
      dib.fill(0, xorEnd); // the mask starts clear (the buffer's fill is 0xee)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (transparent(x, y)) dib[xorEnd + (height - 1 - y) * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
        }
      }
    }
    return dib;
  }

  const rgbaAt = (raw: Buffer, width: number, x: number, y: number) => [...raw.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

  it("reads an 8-bit frame whose rows are padded, with a mask", () => {
    // 5 px wide: a row is 5 bytes padded to 8, the mask row 1 byte padded to 4. Indices alternate red and green.
    const dib = dib8(5, 4, [[255, 0, 0], [0, 255, 0]], (x, y) => (x + y) % 2, (x, y) => x === 4 && y === 3);
    const decoded = decodeIcoBmp(dib, 5, 4);
    expect(decoded?.bitDepth).toBe(8);
    expect(rgbaAt(decoded!.raw, 5, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(rgbaAt(decoded!.raw, 5, 1, 0)).toEqual([0, 255, 0, 255]);
    // The last column reads its own index, not the padding (0xee); its masked pixel is transparent.
    expect(rgbaAt(decoded!.raw, 5, 4, 0)).toEqual([255, 0, 0, 255]);
    // (4, 3) has index 1 (green) and is masked: transparent; (3, 3) has index 0 (red) and is not.
    expect(rgbaAt(decoded!.raw, 5, 4, 3)).toEqual([0, 255, 0, 0]);
    expect(rgbaAt(decoded!.raw, 5, 3, 3)).toEqual([255, 0, 0, 255]);
  });

  it("reads the mask of a frame wider than 32 px (two mask bytes a row)", () => {
    // 40 px wide: the mask row is 40 bits, padded to 8 bytes. The transparent pixel sits in the second mask byte.
    const decoded = decodeIcoBmp(dibOf(40, 36, 32, () => [9, 9, 9, 0], (x, y) => x === 35 && y === 2), 40, 36);
    const alphaAt = (x: number, y: number) => decoded?.raw[(y * 40 + x) * 4 + 3];
    expect(alphaAt(35, 2)).toBe(0);
    expect(alphaAt(34, 2)).toBe(255);
    expect(alphaAt(35, 3)).toBe(255);
    expect(alphaAt(2, 2)).toBe(255);
  });

  it("selects the largest frame, and on equal area the higher bit depth", async () => {
    const png16 = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#4a7" } }).png().toBuffer();
    const png32 = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#4a7" } }).png().toBuffer();
    const bmp16 = dibOf(16, 16, 32, () => [1, 2, 3, 255]);
    const bmp16x24 = dibOf(16, 16, 24, () => [1, 2, 3]);
    const pal16 = dib8(16, 16, [[1, 2, 3]], () => 0);
    // Equal area: the 32-bit BMP beats the 8-bit PNG (IHDR depth 8), and the 24-bit BMP beats the 8-bit BMP.
    expect(decodableFrameOf(icoOfFrames([{ px: 16, data: png16 }, { px: 16, data: bmp16 }]))).toMatchObject({ bitDepth: 32, width: 16 });
    expect(decodableFrameOf(icoOfFrames([{ px: 16, data: pal16 }, { px: 16, data: bmp16x24 }]))).toMatchObject({ bitDepth: 24 });
    // Larger area wins over depth: a 32 px PNG beats a 16 px 32-bit BMP.
    expect(decodableFrameOf(icoOfFrames([{ px: 16, data: bmp16 }, { px: 32, data: png32 }]))).toEqual({ encoded: png32, fromIco: true });
  });
});

/** An ICO with the given frames (square, px by px); each frame's directory entry gives its size. */
function icoOfFrames(frames: { px: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = 6 + 16 * frames.length;
  const entries: Buffer[] = [];
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.px === 256 ? 0 : frame.px;
    entry[1] = frame.px === 256 ? 0 : frame.px;
    entry.writeUInt32LE(frame.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += frame.data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.data)]);
}

/** The kilobyte figure a favicon hint prints for `bytes` (one decimal). */
const kbOf = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

/** The sharp-cli command a favicon hint names for a PNG, as the hint spells it (pinned version, PNG compression 9, cover). */
const cliFor = (input: string, output: string, px: number): string =>
  `npx sharp-cli@6.1.0 -i ${input} -o ${output} -f png -c 9 --fit cover resize ${px} ${px}`;

/** The bytes sharp writes for a `px` square PNG of `input` at the hint's settings: the in-process half of each check. */
const sharpPng = async (input: Buffer, px: number): Promise<number> =>
  (await sharp(input).resize(px, px, { fit: "cover" }).png({ compressionLevel: 9 }).toBuffer()).length;

describe("favicon hints name the command that writes the file (every source type)", () => {
  it("a PNG favicon names the sharp-cli resize, and its estimate is sharp's bytes for that resize", async () => {
    const body = await noisyPng(512);
    const url = `${page}favicon.png`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/png" }] });
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/png", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(f.fix[0]).toContain(cliFor("favicon.png", "favicon-32.png", 32));
    const expected = await sharpPng(body, 32);
    expect(f.details?.rebuiltBytes).toBe(expected);
    expect(f.fix[0]).toContain(`${kbOf(expected)} (from`);
    for (const line of f.fix.filter((l) => !l.startsWith("point the"))) expect(line).toMatch(/npx |magick |node -e/);
  });

  it("a JPEG and a WebP favicon name the same sharp-cli resize, and the estimate is sharp's bytes for it", async () => {
    for (const [format, file, type] of [
      ["jpeg", "favicon.jpg", "image/jpeg"],
      ["webp", "favicon.webp", "image/webp"],
    ] as const) {
      const base = sharp({ create: { width: 256, height: 256, channels: 3, background: "#4a7", noise: { type: "gaussian", mean: 128, sigma: 60 } } });
      const img = await (format === "jpeg" ? base.jpeg({ quality: 90 }) : base.webp({ quality: 80 })).toBuffer();
      const url = `${page}${file}`;
      const [f] = await favicon.analyze(
        [recordOf({ url, contentType: type, body: img, bytes: img.length, resourceType: "image" })],
        contextOf({ icons: [{ rel: "icon", href: url, type }] }),
      );
      expect(f).toBeDefined();
      expect(f.fix[0]).toContain(cliFor(file, "favicon-32.png", 32));
      expect(f.details?.rebuiltBytes).toBe(await sharpPng(img, 32));
    }
  });

  it("an ICO with a 32-bit BMP frame: magick exports the frame, sharp-cli resizes it, and the estimate is the bytes of that pair", async () => {
    const px = 64;
    const pixel = (x: number, y: number): number[] => [(x * 37 + y * 11) & 255, (x * 5) & 255, (y * 9) & 255, 255];
    const body = icoOfFrames([{ px, data: dibOf(px, px, 32, pixel) }]);
    const url = `${page}favicon.ico`;
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/x-icon", body, bytes: body.length, resourceType: "other" })], contextOf());
    expect(f.fix[0]).toContain("magick 'favicon.ico[0]' PNG32:favicon-frame.png");
    expect(f.fix[0]).toContain(cliFor("favicon-frame.png", "favicon-32.png", 32));
    expect(f.fix[0].indexOf("magick")).toBeLessThan(f.fix[0].indexOf("npx sharp-cli"));
    // The export stands in for magick's PNG32 of the same RGBA pixels, written as a PNG.
    const rgba = Buffer.alloc(px * px * 4);
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) rgba.set(pixel(x, y), (y * px + x) * 4);
    const exported = await sharp(rgba, { raw: { width: px, height: px, channels: 4 } }).png().toBuffer();
    expect(f.details?.rebuiltBytes).toBe(await sharpPng(exported, 32));
  });

  it("an ICO with an RGB PNG frame: the export is RGBA (as magick writes it), so the estimate reads it as RGBA", async () => {
    const png = await noisyPng(256);
    const body = icoOf(png, 256);
    const url = `${page}favicon.ico`;
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/x-icon", body, bytes: body.length, resourceType: "other" })], contextOf());
    expect(f.fix[0]).toContain("magick 'favicon.ico[0]' PNG32:favicon-frame.png");
    expect(f.fix[0]).toContain(cliFor("favicon-frame.png", "favicon-32.png", 32));
    // magick's PNG32 is 8-bit sRGB RGBA: the same pixels as sharp's sRGB + alpha. The RGB frame alone would be a smaller file.
    const exported = await sharp(png).toColourspace("srgb").ensureAlpha().png().toBuffer();
    expect(f.details?.rebuiltBytes).toBe(await sharpPng(exported, 32));
  });

  it("an SVG that wraps a bitmap: the hint's extraction command writes the embedded PNG, then sharp-cli resizes it", async () => {
    const png = await noisyPng(512);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512"><image width="512" height="512" href="data:image/png;base64,${png.toString("base64")}"/></svg>`;
    const body = Buffer.from(svg.padEnd(12 * 1024, " "));
    const url = `${page}favicon.svg`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/svg+xml" }] });
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/svg+xml", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(f.fix[0]).toContain(cliFor("favicon-bitmap.png", "favicon-32.png", 32));
    // Run the extraction exactly as the hint spells it, in a scratch folder, and check the file it writes.
    const extract = /\((node -e '[^']*' \S+ \S+)\)/.exec(f.fix[0])?.[1];
    expect(extract).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), "imgtune-favicon-"));
    try {
      writeFileSync(join(dir, "favicon.svg"), body);
      execFileSync("/bin/sh", ["-c", extract ?? "false"], { cwd: dir });
      const bitmap = readFileSync(join(dir, "favicon-bitmap.png"));
      expect(bitmap.equals(png)).toBe(true);
      expect(f.details?.rebuiltBytes).toBe(await sharpPng(bitmap, 32));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a plain vector SVG names svgo (with its measured size) and a 32 px sharp-cli PNG (with its measured size)", async () => {
    const paths = Array.from(
      { length: 120 },
      (_, i) =>
        `<path d="M${(i * 3.14159265).toFixed(6)} ${(i * 2.71828183).toFixed(6)} C${(i * 1.41421356).toFixed(6)} 10.000000 20.000000 ${(i * 0.57721566).toFixed(6)} 30.000000 40.000000" fill="#336${(i % 16).toString(16)}${(i % 7).toString(16)}9"/>`,
    ).join("");
    const text = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${paths}</svg>`;
    const body = Buffer.from(text);
    const url = `${page}favicon.svg`;
    const ctx = contextOf({ icons: [{ rel: "icon", href: url, type: "image/svg+xml" }] });
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/svg+xml", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(f).toBeDefined();
    // svgo in process with the CLI's settings: the bytes `npx svgo@4.1.0 --precision=2` writes.
    const svgo = Buffer.byteLength(optimize(text, { multipass: false, plugins: [{ name: "preset-default", params: { floatPrecision: 2 } }] }).data);
    expect(f.details?.svgoBytes).toBe(svgo);
    const svgoLine = f.fix.find((l) => l.includes("npx svgo@4.1.0"));
    expect(svgoLine).toContain("npx svgo@4.1.0 --precision=2 favicon.svg -o favicon-min.svg");
    expect(svgoLine).toContain(`${kbOf(svgo)} (from`);
    const pngLine = f.fix.find((l) => l.startsWith("or a 32x32 PNG"));
    expect(pngLine).toContain(cliFor("favicon.svg", "favicon-32.png", 32));
    expect(f.details?.rebuiltBytes).toBe(await sharpPng(body, 32));
    // The saving is the SVG analyzer's (svgo on the same file), so this row claims none.
    expect(f.savedBytes).toBe(0);
    for (const line of f.fix.filter((l) => !l.startsWith("point the"))) expect(line).toMatch(/npx /);
  });

  it("an apple-touch icon names the 180 px sharp-cli resize and writes apple-touch-icon-180.png", async () => {
    const body = await noisyPng(512);
    const url = `${page}apple.png`;
    const ctx = contextOf({ icons: [{ rel: "apple-touch-icon", href: url }] });
    const [f] = await favicon.analyze([recordOf({ url, contentType: "image/png", body, bytes: body.length, resourceType: "image" })], ctx);
    expect(f.fix[0]).toContain(cliFor("apple.png", "apple-touch-icon-180.png", 180));
    expect(f.details?.rebuiltBytes).toBe(await sharpPng(body, 180));
  });
});

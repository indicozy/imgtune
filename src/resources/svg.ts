import { createHash } from "node:crypto";
import sharp from "sharp";
import { optimize } from "svgo";
import { brotliSize } from "./brotli.js";
import { digestOf, heavyValue } from "./cache.js";
import { score } from "../metric.js";
import type { RawImage } from "../ssim.js";
import type { PageContext, ResourceAnalyzer, ResourceFinding, ResourceRecord } from "./types.js";

/** SVGs under this size are not worth an optimiser pass. */
const MIN_BYTES = 2048;
/** SVGs over this size are skipped: the pass and the render would take too long for the phase budget. */
const MAX_BYTES = 5 * 1024 * 1024;
/** A finding needs at least this share of the brotli size saved by SVGO. */
const MIN_SAVING_SHARE = 0.2;
/** Fidelity bar: SSIMULACRA2 of the optimised render against the original, both at half of RENDER_PX. */
export const FIDELITY_BAR = 70;
const RENDER_PX = 512;
const SCORE_PX = 256;
/** Embedded rasters: `<image href="data:image/…;base64,…">`. */
const EMBEDDED_RASTER = /<image\b[^>]*?\s(?:xlink:)?href\s*=\s*["']data:image\/([a-z0-9.+-]+);base64,([^"']*)["']/gi;

const kb = (n: number): string => `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
const shortHash = (url: string): string => createHash("sha1").update(url).digest("hex").slice(0, 10);
const basename = (url: string): string => {
  const path = url.replace(/[?#].*$/, "");
  const raw = path.slice(path.lastIndexOf("/") + 1) || url;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/**
 * Above this size mergePaths is switched off: on a 700 KB export it takes ~7 s and gains about 1% of the brotli size.
 */
export const MERGE_PATHS_MAX_BYTES = 256 * 1024;

/** Optimises with the default preset at floatPrecision 2 (the plan's setting; the fidelity check guards it). */
export function optimizeSvg(text: string): string {
  const overrides: Record<string, false> = text.length > MERGE_PATHS_MAX_BYTES ? { mergePaths: false } : {};
  const result = optimize(text, {
    multipass: false,
    plugins: [{ name: "preset-default", params: { floatPrecision: 2, overrides } }],
  });
  return result.data;
}

function scaleTo(w: number, h: number, px: number): { width: number; height: number } {
  const k = px / Math.max(w, h);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Rasterises the SVG so its longer side is `px` pixels (aspect kept), RGBA, non-premultiplied. */
async function render(svg: Buffer, px: number, size?: { width: number; height: number }): Promise<RawImage & { width: number; height: number }> {
  const meta = await sharp(svg, { density: 72 }).metadata();
  const intrinsicW = meta.width && meta.width > 0 ? meta.width : 300;
  const intrinsicH = meta.height && meta.height > 0 ? meta.height : 300;
  const target = size ?? scaleTo(intrinsicW, intrinsicH, px);
  // The density makes the SVG rasterise at the target width directly, so the downscale is small.
  const density = Math.min(3000, Math.max(1, Math.round((72 * target.width) / intrinsicW)));
  const { data, info } = await sharp(svg, { density })
    .resize(target.width, target.height, { fit: "fill", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

/** Downscales a raw RGBA image to `px` on the longer side. */
async function half(img: RawImage & { width: number; height: number }, px: number): Promise<RawImage & { width: number; height: number }> {
  const size = scaleTo(img.width, img.height, px);
  const { data, info } = await sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } })
    .resize(size.width, size.height, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

/** SSIMULACRA2 of the optimised SVG against the original, both rendered at RENDER_PX and compared at SCORE_PX. */
export async function fidelity(original: Buffer, optimised: Buffer): Promise<number> {
  const ref = await render(original, RENDER_PX);
  const test = await render(optimised, RENDER_PX, { width: ref.width, height: ref.height });
  const [a, b] = await Promise.all([half(ref, SCORE_PX), half(test, SCORE_PX)]);
  return score("ssimulacra2", a, b);
}

function embeddedRasters(text: string): { format: string; bytes: number }[] {
  const out: { format: string; bytes: number }[] = [];
  for (const m of text.matchAll(EMBEDDED_RASTER)) {
    const b64 = m[2] ?? "";
    const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
    out.push({ format: (m[1] ?? "").toLowerCase(), bytes: Math.floor((b64.length * 3) / 4) - padding });
  }
  return out;
}

/** The embedded rasters of an SVG with their decoded bytes: the bitmap a favicon SVG wraps, re-encoded as its own file. */
export function embeddedRasterData(text: string): { format: string; data: Buffer }[] {
  return [...text.matchAll(EMBEDDED_RASTER)].map((m) => ({ format: (m[1] ?? "").toLowerCase(), data: Buffer.from((m[2] ?? "").replace(/\s+/g, ""), "base64") }));
}

/**
 * The version of the SVG measurement in its cache key. The optimised length changed units (characters to bytes), so a value stored
 * under an older version is not read back (val6 review 2).
 */
export const SVG_MEASURE_FORMULA = "bytes-3";

/** The cache key of one SVG's measurement, under the current version. */
export function svgMeasureKey(body: Buffer): string {
  return `svg:measure:${SVG_MEASURE_FORMULA}:${digestOf(body)}`;
}

/** The measurement of one SVG: its optimised length and both brotli sizes, and the render's fidelity when the saving is worth a look. */
async function measureSvg(body: Buffer, text: string): Promise<{ before: { bytes: number; estimate: boolean }; after: { bytes: number; estimate: boolean }; quality: number; optimisedBytes: number; saved: number }> {
  const optimised = optimizeSvg(text);
  const before = brotliSize(body);
  const after = brotliSize(Buffer.from(optimised));
  const saved = before.bytes - after.bytes;
  // The render is checked when either basis could pass the bar: the raw share (an uncompressed file is saved in raw bytes, see
  // analyzeOne) or the brotli share. A saving under the bar on both is not worth the render (quality 0 reads as no claim).
  const optimisedBytes = Buffer.byteLength(optimised);
  const rawShare = body.length > 0 ? (body.length - optimisedBytes) / body.length : 0;
  const brotliShare = before.bytes > 0 ? saved / before.bytes : 0;
  const quality = Math.max(rawShare, brotliShare) < MIN_SAVING_SHARE ? 0 : await fidelity(body, Buffer.from(optimised));
  return { before, after, quality, optimisedBytes, saved };
}

async function analyzeOne(record: ResourceRecord, body: Buffer): Promise<ResourceFinding[]> {
  const url = record.url;
  const name = basename(url);
  const id = `svg:${shortHash(url)}`;
  const findings: ResourceFinding[] = [];
  const text = body.toString("utf8");

  const rasters = embeddedRasters(text);
  if (rasters.length > 0) {
    const total = rasters.reduce((s, r) => s + r.bytes, 0);
    findings.push({
      id: `${id}:raster`,
      kind: "svg",
      url,
      bytes: body.length,
      savedBytes: 0,
      estimate: false,
      title: `svg ${name}: ${rasters.length} embedded raster${rasters.length === 1 ? "" : "s"}, ${kb(total)} decoded`,
      fix: [
        "replace each embedded raster with a separate file at its display size (AVIF or WebP, see the image hints), or redraw it as vector",
        "an embedded data URI costs about a third more than the file it holds",
      ],
      details: { rasters: rasters.map((r) => ({ format: r.format, bytes: r.bytes })) },
    });
  }

  // The measurement (SVGO, both brotli sizes, the render) is heavy and depends only on the content: once per run, and not at
  // all once the run's resource budget is spent (then the file is not measured and claims no saving).
  const measured = await heavyValue(svgMeasureKey(body), () => measureSvg(body, text));
  if (measured === undefined) return findings;
  const { before, after, quality, optimisedBytes } = measured;
  // The basis is what the server sends (val5 radix-website 2): brotli when the response is compressed, else the raw bytes. A
  // file sent uncompressed saves its raw bytes now. The compression line keeps the file at the optimised size (raw after minus brotli
  // after, oneSavingPerFile in phase.ts), so the two lines add up to raw before minus brotli after, with no byte claimed twice.
  const compressed = record.contentEncoding !== undefined;
  const basisBefore = compressed ? before.bytes : body.length;
  const basisAfter = compressed ? after.bytes : optimisedBytes;
  const saved = basisBefore - basisAfter;
  if (saved < basisBefore * MIN_SAVING_SHARE || !(quality >= FIDELITY_BAR)) return findings;
  const sent = compressed ? `brotli ${kb(basisBefore)} → ${kb(basisAfter)} (served ${record.contentEncoding})` : `sent uncompressed ${kb(basisBefore)} → ${kb(basisAfter)}`;

  findings.unshift({
    id,
    kind: "svg",
    url,
    bytes: body.length,
    savedBytes: saved,
    estimate: false,
    title: `svg ${name}: SVGO (floatPrecision 2) ${kb(body.length)} → ${kb(optimisedBytes)}, ${sent}, render SSIMULACRA2 ${quality.toFixed(1)}`,
    fix: [
      `npx svgo --precision=2 <file>.svg -o <file>.min.svg  (default preset; check the render at display size)`,
      compressed
        ? `expected brotli ${kb(basisAfter)} (now ${kb(basisBefore)}); serve the optimised file, keep the original under version control`
        : `expected ${kb(optimisedBytes)} raw (now ${kb(body.length)}); serve the optimised file, keep the original under version control`,
    ],
    details: {
      rawBefore: body.length,
      rawAfter: optimisedBytes,
      brotliBefore: before.bytes,
      brotliAfter: after.bytes,
      basis: compressed ? "served" : "raw",
      ssimulacra2: quality,
      ...(before.estimate || after.estimate ? { brotliEstimate: true } : {}),
    },
  });
  return findings;
}

export const analyzer: ResourceAnalyzer = {
  kind: "svg",
  wants(r: ResourceRecord): boolean {
    // The size cap is applied on the body in analyze(): a chunked response has no length before it is read.
    if (r.bytes < MIN_BYTES) return false;
    return /image\/svg\+xml/.test(r.contentType) || (/\.svg(?:[?#]|$)/i.test(r.url) && /xml|octet-stream/.test(r.contentType));
  },
  async analyze(records: ResourceRecord[], _ctx: PageContext): Promise<ResourceFinding[]> {
    const out: ResourceFinding[] = [];
    const seen = new Set<string>();
    for (const r of records) {
      if (r.body === undefined || seen.has(r.url) || r.body.length > MAX_BYTES || r.body.length < MIN_BYTES) continue;
      seen.add(r.url);
      try {
        out.push(...(await analyzeOne(r, r.body)));
      } catch {
        // Never throws: an SVG that svgo or sharp cannot handle yields no findings.
      }
    }
    return out;
  },
};

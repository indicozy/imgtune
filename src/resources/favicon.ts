// Favicons and apple-touch-icons. A favicon over FAVICON_BYTES, or an apple-touch-icon over APPLE_BYTES, is flagged. The
// fix is a re-encode at the size the browser uses (32 px for a favicon, 180 px for apple-touch), and the saving is the
// real size of that re-encode (sharp, PNG). An ICO is read through its largest frame that can be decoded here: a PNG frame,
// or an uncompressed BMP frame (8, 24 or 32 bit), decoded to pixels by decodeIcoBmp. Favicons are fetched once per site, so
// every title says "per first visit".
import sharp from "sharp";
import { optimize } from "svgo";
import type { PageContext, ResourceAnalyzer, ResourceFinding, ResourceRecord } from "./types.js";
import { cachedValue, digestOf } from "./cache.js";
import { shellWord } from "../text.js";
import { MERGE_PATHS_MAX_BYTES, embeddedRasterData } from "./svg.js";

/**
 * The commands a favicon hint names, and the settings their estimate runs with. Every command is pinned to the version the
 * estimate was matched against (an unpinned npx pulls the latest release, whose bytes nobody checked). The PNG is sharp's
 * resize (fit cover) at compression 9, in both the command and the estimate; sharp-cli reads a PNG, JPEG, WebP or SVG directly.
 */
const SHARP_CLI = "npx sharp-cli@6.1.0";
const SVGO_CLI = "npx svgo@4.1.0";
const PNG_COMPRESSION = 9;
/** The file the largest ICO frame is exported to (magick's PNG32, at the frame's own size). */
const FRAME_FILE = "favicon-frame.png";
/** The file an SVG that wraps a bitmap is extracted to. */
const BITMAP_FILE = "favicon-bitmap";
/** The optimised SVG a plain vector favicon is written to by svgo. */
const SVG_OUT = "favicon-min.svg";
/**
 * Extracts the first embedded raster of an SVG (the data URI's base64, whitespace removed, as embeddedRasterData reads it) to the
 * file named by the second argument. Node is the only dependency: it is on every machine that runs npm.
 */
const EXTRACT_SCRIPT = String.raw`node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");const m=s.match(/data:image\/[a-z0-9.+-]+;base64,([^\x22\x27]*)/i);fs.writeFileSync(process.argv[2],Buffer.from(m[1].replace(/\s+/g,""),"base64"));'`;

/** The sharp-cli command that writes `input` as a `px` square PNG to `output`: the command the PNG estimate runs in process. */
export function sharpPngCommand(input: string, output: string, px: number): string {
  return `${SHARP_CLI} -i ${shellWord(input)} -o ${shellWord(output)} -f png -c ${PNG_COMPRESSION} --fit cover resize ${px} ${px}`;
}

/** The file a favicon hint asks for: the favicon at 32 px, the apple-touch icon at 180 px. */
const outputOf = (role: "favicon" | "apple-touch", px: number): string => (role === "apple-touch" ? `apple-touch-icon-${px}.png` : `favicon-${px}.png`);

/** The elements that draw: an SVG with one of them is a drawing, even when it also embeds a bitmap (val6 review 6). */
const DRAWING_ELEMENT = /<(path|rect|circle|ellipse|polygon|polyline|line|text|use)\b/i;

/**
 * The bitmap an SVG only wraps: exactly one embedded raster and no drawing element. A vector logo with a small embedded texture
 * is a drawing, not a wrapper, so it is not re-encoded as its texture (val6 review 6).
 */
export function bitmapWrapperOf(text: string): { format: string; data: Buffer } | undefined {
  const rasters = embeddedRasterData(text);
  if (rasters.length !== 1) return undefined;
  const images = (text.match(/<image\b/gi) ?? []).length;
  if (images !== 1 || DRAWING_ELEMENT.test(text)) return undefined;
  return rasters[0];
}

export const FAVICON_BYTES = 10 * 1024;
export const APPLE_BYTES = 30 * 1024;
/** The largest icon response read at all (an icon this size is already the problem). */
export const ICON_READ_MAX = 1024 * 1024;
const FAVICON_PX = 32;
const APPLE_PX = 180;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
/** The largest side of an ICO frame (the directory's byte for 256 is 0). */
const ICO_MAX_PX = 256;

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

/** The icon roles the page declares, by absolute URL: apple-touch for an apple-touch-icon link, else favicon. */
export function roleOf(ctx: PageContext, url: string): "favicon" | "apple-touch" | undefined {
  const link = ctx.icons.find((icon) => icon.href === url);
  // A mask-icon (Safari's pinned tab) is an icon link too, but not a favicon: it is not measured here.
  if (link !== undefined) return /mask-icon/i.test(link.rel) ? undefined : /apple-touch/i.test(link.rel) ? "apple-touch" : "favicon";
  // The fixed /favicon.ico is the browser's fallback: it is measured only when the page links no favicon (val5 vuetify-docs 2,
  // astrowind 3, primevue 2). Once a favicon link exists, the linked file is the icon the page shows.
  const linksFavicon = ctx.icons.some((icon) => !/apple-touch|mask-icon/i.test(icon.rel));
  if (!linksFavicon && /\/favicon\.ico$/i.test(new URL(url).pathname)) return "favicon";
  return undefined;
}

/** Raw pixels: top-down RGBA, width x height x 4 bytes. */
export interface RawFrame {
  raw: Buffer;
  width: number;
  height: number;
  /** The frame's bits per pixel as stored (8, 24 or 32 for a BMP frame). */
  bitDepth: number;
}

/**
 * An image the re-encode can read: an encoded file (a PNG, or the body itself), or the pixels of a decoded ICO frame. `fromIco`
 * marks a PNG frame of an ICO: the command reads it as magick exports it (PNG32, sRGB 8-bit RGBA), so the estimate does the same.
 */
export type Frame = { encoded: Buffer; fromIco?: boolean } | RawFrame;

interface IcoEntry {
  /** The frame's position in the ICO directory (0 is the first entry), as ImageMagick numbers the frames of a file. */
  index: number;
  width: number;
  height: number;
  data: Buffer;
}

/** The frames of an ICO file that are in bounds: their directory position, size (0 is 256) and their bytes. */
function icoEntriesOf(ico: Buffer): IcoEntry[] {
  if (ico.length < 6 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) return [];
  const count = ico.readUInt16LE(4);
  const entries: IcoEntry[] = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    if (at + 16 > ico.length) break;
    const size = ico.readUInt32LE(at + 8);
    const offset = ico.readUInt32LE(at + 12);
    if (offset + size > ico.length || size < 8) continue;
    entries.push({
      index: i,
      width: ico[at] === 0 ? ICO_MAX_PX : ico[at],
      height: ico[at + 1] === 0 ? ICO_MAX_PX : ico[at + 1],
      data: ico.subarray(offset, offset + size),
    });
  }
  return entries;
}

/** The largest PNG frame of an ICO file, or undefined when it has none. */
export function largestPngFrame(ico: Buffer): Buffer | undefined {
  let best: IcoEntry | undefined;
  for (const entry of icoEntriesOf(ico)) {
    if (!entry.data.subarray(0, 4).equals(PNG_MAGIC)) continue;
    if (best === undefined || entry.width * entry.height > best.width * best.height) best = entry;
  }
  return best?.data;
}

/**
 * Decodes an uncompressed BMP frame of an ICO (8, 24 or 32 bit) to top-down RGBA. The frame has no file header: its height is
 * twice the icon's (the colour rows, then a 1-bit AND mask where a set bit is transparent). A 32-bit frame whose alpha bytes
 * are all 0 takes its transparency from the mask, as Windows does. Undefined for any other layout, or a frame that is short
 * or malformed (a compressed or 4-bit frame is not decoded here).
 */
export function decodeIcoBmp(dib: Buffer, width: number, height: number): RawFrame | undefined {
  if (width < 1 || height < 1 || width > ICO_MAX_PX || height > ICO_MAX_PX || dib.length < 40) return undefined;
  const headerSize = dib.readUInt32LE(0);
  if (headerSize < 40 || headerSize > 124 || headerSize > dib.length) return undefined;
  const dibWidth = dib.readInt32LE(4);
  const dibHeight = dib.readInt32LE(8);
  const bpp = dib.readUInt16LE(14);
  if (dib.readUInt16LE(12) !== 1 || dib.readUInt32LE(16) !== 0 || dibWidth !== width) return undefined;
  const masked = dibHeight === height * 2;
  if (!masked && dibHeight !== height) return undefined;
  if (bpp !== 8 && bpp !== 24 && bpp !== 32) return undefined;
  // biClrUsed (0 means every entry of the palette, 256 at 8 bit).
  const palette = bpp === 8 ? dib.readUInt32LE(32) || 256 : 0;
  if (palette > 256) return undefined;
  const pixelsAt = headerSize + palette * 4;
  const stride = Math.ceil((width * bpp) / 32) * 4;
  const xorEnd = pixelsAt + stride * height;
  if (xorEnd > dib.length) return undefined;
  const maskStride = Math.ceil(width / 32) * 4;
  const hasMask = masked && xorEnd + maskStride * height <= dib.length;

  const rgba = Buffer.alloc(width * height * 4);
  const transparent = new Uint8Array(width * height);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    // The rows are stored bottom-up.
    const row = pixelsAt + (height - 1 - y) * stride;
    const maskRow = xorEnd + (height - 1 - y) * maskStride;
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      let b: number;
      let g: number;
      let r: number;
      let alpha = 255;
      if (bpp === 32) {
        const p = row + x * 4;
        [b, g, r, alpha] = [dib[p], dib[p + 1], dib[p + 2], dib[p + 3]];
        if (alpha !== 0) anyAlpha = true;
      } else if (bpp === 24) {
        const p = row + x * 3;
        [b, g, r] = [dib[p], dib[p + 1], dib[p + 2]];
      } else {
        const index = dib[row + x];
        if (index >= palette) return undefined;
        const c = headerSize + index * 4;
        [b, g, r] = [dib[c], dib[c + 1], dib[c + 2]];
      }
      if (hasMask && (dib[maskRow + (x >> 3)] >> (7 - (x & 7))) & 1) transparent[y * width + x] = 1;
      rgba[at] = r;
      rgba[at + 1] = g;
      rgba[at + 2] = b;
      rgba[at + 3] = alpha;
    }
  }
  // A 32-bit frame with no alpha at all: its transparency is the mask's (no mask: opaque).
  if (bpp === 32 && !anyAlpha) {
    for (let i = 0; i < width * height; i++) rgba[i * 4 + 3] = transparent[i] === 1 ? 0 : 255;
  } else if (bpp !== 32) {
    for (let i = 0; i < width * height; i++) rgba[i * 4 + 3] = transparent[i] === 1 ? 0 : 255;
  }
  return { raw: rgba, width, height, bitDepth: bpp };
}

/** The bit depth of a frame: the IHDR bit depth of a PNG, or the stored bits per pixel of a BMP frame. */
function bitDepthOf(frame: Frame): number {
  if ("raw" in frame) return frame.bitDepth;
  // PNG: the signature (8 bytes), the IHDR chunk's length and type (8), then width (4) and height (4); the bit depth follows.
  return frame.encoded.length > 24 ? frame.encoded[24] : 0;
}

/** A frame of an ICO that the re-encode reads: its directory position, its size and the frame itself. */
export interface PickedFrame {
  index: number;
  width: number;
  height: number;
  frame: Frame;
}

/**
 * The frame of an ICO to read: the largest frame that can be decoded here (a PNG frame, or a BMP frame decodeIcoBmp accepts),
 * with its directory position. On equal area the frame with the higher bit depth wins, so a 32-bit frame is read in place of an
 * 8-bit one of the same size.
 */
export function pickIcoFrame(ico: Buffer): PickedFrame | undefined {
  let best: { area: number; depth: number; picked: PickedFrame } | undefined;
  for (const entry of icoEntriesOf(ico)) {
    const frame: Frame | undefined = entry.data.subarray(0, 4).equals(PNG_MAGIC)
      ? { encoded: entry.data, fromIco: true }
      : decodeIcoBmp(entry.data, entry.width, entry.height);
    if (frame === undefined) continue;
    const area = entry.width * entry.height;
    const depth = bitDepthOf(frame);
    if (best === undefined || area > best.area || (area === best.area && depth > best.depth)) {
      best = { area, depth, picked: { index: entry.index, width: entry.width, height: entry.height, frame } };
    }
  }
  return best?.picked;
}

/** The frame of an ICO to read (see pickIcoFrame). */
export function decodableFrameOf(ico: Buffer): Frame | undefined {
  return pickIcoFrame(ico)?.frame;
}

/** Whether a response is an ICO file (by its content type, or its magic bytes). */
function isIcoRecord(record: ResourceRecord, body: Buffer): boolean {
  return record.contentType === "image/x-icon" || record.contentType === "image/vnd.microsoft.icon" || body.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]));
}

/**
 * The image the browser decodes from an icon response: the decodable frame of an ICO (with its directory position, so the fix
 * can name it), else the body itself.
 */
function decodableOf(record: ResourceRecord, body: Buffer): { frame: Frame; ico?: PickedFrame } | undefined {
  if (!isIcoRecord(record, body)) return { frame: { encoded: body } };
  const picked = pickIcoFrame(body);
  return picked === undefined ? undefined : { frame: picked.frame, ico: picked };
}

/** The file name of an icon URL, for a printed command (decoded; a name that does not decode is used as it is). */
function iconNameOf(url: string): string {
  let name = new URL(url).pathname.split("/").filter((s) => s !== "").pop() ?? "favicon.ico";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Kept as the URL spells it.
  }
  return name.replace(/[\r\n]/g, "");
}

/**
 * The step that turns an ICO into a PNG the re-encode can read: the picked frame is exported first (sharp cannot read an ICO,
 * and imgtune writes no file). ImageMagick reads each frame of a file by its index, and `magick identify` lists them.
 */
export function icoExportStep(url: string, picked: { index: number; width: number; height: number }): string {
  const name = iconNameOf(url);
  const frame = shellWord(`${name}[${picked.index}]`);
  // magick writes the frame at its own size as 8-bit RGBA (PNG32). The resize is sharp's (sharpPngCommand), not magick's: magick
  // resized to 48 px, and a resize with another encoder changed the bytes (val5 vuetify-docs 1, val6 astrowind 2).
  return (
    `export the largest frame first (${picked.width}x${picked.height}, directory entry ${picked.index}, the frame imgtune reads): ` +
    `magick ${frame} PNG32:${FRAME_FILE} (ImageMagick 7; on ImageMagick 6 use convert in its place; \`magick identify ${shellWord(name)}\` lists the frames)`
  );
}

interface Reencode {
  bytes: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

/** The PNG of the icon at `px` square, and its width and height before (the source's size from the decoder). */
async function reencode(frame: Frame, px: number): Promise<Reencode> {
  const isRaw = "raw" in frame;
  const source = isRaw ? frame.raw : frame.encoded;
  // The version is in the key: a value stored by an older estimate (a different input for an ICO PNG frame) is not read back.
  const kind = isRaw ? `${frame.width}x${frame.height}` : frame.fromIco ? "ico-rgba" : "encoded";
  const key = `favicon:png:v2:${px}:${digestOf(source)}:${kind}`;
  return cachedValue(key, async () => {
    const dims = isRaw
      ? { width: frame.width, height: frame.height }
      : await sharp(frame.encoded).metadata().then((meta) => ({ width: meta.width ?? 0, height: meta.height ?? 0 }));
    const input = isRaw
      ? sharp(frame.raw, { raw: { width: frame.width, height: frame.height, channels: 4 } })
      : frame.fromIco
        ? sharp(frame.encoded).toColourspace("srgb").ensureAlpha()
        : sharp(frame.encoded);
    const out = await input.resize(px, px, { fit: "cover" }).png({ compressionLevel: PNG_COMPRESSION }).toBuffer();
    return { bytes: out.length, width: px, height: px, sourceWidth: dims.width, sourceHeight: dims.height };
  });
}

/**
 * The bytes `npx svgo@4.1.0 --precision=2` writes for an SVG: svgo's default preset at floatPrecision 2, one pass, the CLI's own
 * settings (so the estimate and the command agree). Not run above MERGE_PATHS_MAX_BYTES, where mergePaths takes seconds.
 */
async function svgoBytesOf(body: Buffer): Promise<number | undefined> {
  if (body.length > MERGE_PATHS_MAX_BYTES) return undefined;
  try {
    return await cachedValue(`favicon:svgo:v1:${digestOf(body)}`, async () =>
      Buffer.byteLength(optimize(body.toString("utf8"), { multipass: false, plugins: [{ name: "preset-default", params: { floatPrecision: 2 } }] }).data),
    );
  } catch {
    return undefined;
  }
}

export const wantsRecord = (r: ResourceRecord): boolean =>
  r.status >= 200 &&
  r.status < 300 &&
  r.contentType.startsWith("image/") &&
  r.bytes <= ICON_READ_MAX &&
  (r.contentType.includes("icon") || /favicon|apple-touch-icon/i.test(r.url) || /\.ico(?:[?#]|$)/i.test(r.url));

export const analyzer: ResourceAnalyzer = {
  kind: "favicon",
  wants: wantsRecord,
  async analyze(records: ResourceRecord[], ctx: PageContext): Promise<ResourceFinding[]> {
    try {
      const findings: ResourceFinding[] = [];
      for (const r of records) {
        if (r.body === undefined) continue;
        const role = roleOf(ctx, r.url);
        if (role === undefined) continue;
        const threshold = role === "apple-touch" ? APPLE_BYTES : FAVICON_BYTES;
        // A linked icon under the bar is still a row, with no saving: the after scan then shows the new file. A missing row reads
        // as a removed file (val5 vuetify-docs 2, astrowind 3, primevue 2).
        const small = r.bytes <= threshold;
        const px = role === "apple-touch" ? APPLE_PX : FAVICON_PX;
        const label = role === "apple-touch" ? "apple-touch-icon" : "favicon";
        const path = new URL(r.url).pathname;
        const isSvg = r.contentType === "image/svg+xml";
        // An SVG that only wraps a bitmap is re-encoded as that bitmap: svgo cannot shrink the bitmap (val5 astro-bloomfolio 2).
        const wrapped = isSvg ? bitmapWrapperOf(r.body.toString("utf8")) : undefined;
        const decoded = wrapped !== undefined || isSvg ? undefined : decodableOf(r, r.body);
        // A plain vector SVG is rasterised by sharp for the PNG option, as the sharp-cli command reads it.
        const vector = isSvg && wrapped === undefined;
        const frame: Frame | undefined = wrapped !== undefined ? { encoded: wrapped.data } : vector ? { encoded: r.body } : decoded?.frame;
        let measured: Reencode | undefined;
        if (frame !== undefined) {
          try {
            measured = await reencode(frame, px);
          } catch {
            measured = undefined;
          }
        }
        const source = measured !== undefined && measured.sourceWidth > 0 ? `${measured.sourceWidth}x${measured.sourceHeight}` : "not measured";
        // A vector favicon's saving is the SVG analyzer's (svgo on the same file), so this row claims none (as before).
        const saved = measured === undefined || small || vector ? 0 : Math.max(0, r.bytes - measured.bytes);
        const svgo = !small && vector ? await svgoBytesOf(r.body) : undefined;
        const fileName = iconNameOf(r.url);
        const outFile = outputOf(role, px);
        const pngStep = (input: string): string => sharpPngCommand(input, outFile, px);
        const estimateNote = `estimate: sharp-cli resize ${px}, fit cover, PNG compression ${PNG_COMPRESSION}`;
        const fix: string[] = [];
        // Every line names the command that writes the file it asks for, from the source file as the page serves it. sharp cannot
        // read an ICO, so an ICO starts with magick's export of the frame; sharp-cli does the resize in every case.
        if (!small && wrapped !== undefined) {
          const bitmap = `${BITMAP_FILE}.${wrapped.format}`;
          const extract = `${EXTRACT_SCRIPT} ${shellWord(fileName)} ${shellWord(bitmap)}`;
          fix.push(
            `replace the SVG with a ${px}x${px} PNG (it only wraps an embedded ${wrapped.format}${measured !== undefined ? ` of ${source}` : ""}; svgo cannot shrink the bitmap): ` +
              `extract the bitmap first (${extract}), then ${pngStep(bitmap)}` +
              (measured !== undefined ? `: ${kb(measured.bytes)} (from ${kb(r.bytes)}, ${estimateNote})` : "; not measured here"),
          );
        } else if (!small && vector) {
          if (svgo !== undefined) {
            fix.push(
              `serve it as an optimised SVG (an SVG icon scales at every size): ${SVGO_CLI} --precision=2 ${shellWord(fileName)} -o ${SVG_OUT} ` +
                `(svgo, default preset, floatPrecision 2): ${kb(svgo)} (from ${kb(r.bytes)})`,
            );
          } else {
            fix.push(
              `serve it as an optimised SVG (an SVG icon scales at every size): ${SVGO_CLI} --precision=2 ${shellWord(fileName)} -o ${SVG_OUT} ` +
                `(svgo, default preset, floatPrecision 2; not measured here)`,
            );
          }
          fix.push(
            `or a ${px}x${px} PNG: ${pngStep(fileName)}` +
              (measured !== undefined ? `: ${kb(measured.bytes)} (from ${kb(r.bytes)}, ${estimateNote})` : "; not measured here"),
          );
        } else if (!small) {
          const icoFrame = decoded?.ico;
          const chain =
            icoFrame !== undefined
              ? `${icoExportStep(r.url, icoFrame)}, then ${pngStep(FRAME_FILE)}`
              : isIcoRecord(r, r.body)
                ? `list the frames with magick identify ${shellWord(fileName)}, export the one to use with magick ${shellWord(`${fileName}[N]`)} PNG32:${FRAME_FILE} (ImageMagick 7; convert on ImageMagick 6), then ${pngStep(FRAME_FILE)}`
                : pngStep(fileName);
          fix.push(
            measured !== undefined
              ? `replace with a ${px}x${px} PNG: ${chain}: ${kb(measured.bytes)} (from ${kb(r.bytes)}, ${estimateNote})`
              : `replace with a ${px}x${px} PNG: ${chain}; not measured here (${isIcoRecord(r, r.body) ? "an ICO with no PNG frame and no 8, 24 or 32-bit BMP frame" : "not an image sharp can read"})`,
          );
        }
        if (!small) fix.push(`point the <link rel="${role === "apple-touch" ? "apple-touch-icon" : "icon"}"> at the new file; it is fetched once per site, on a first visit`);
        findings.push({
          id: `favicon:${digestOf(r.url).slice(0, 16)}`,
          kind: "favicon",
          url: r.url,
          bytes: r.bytes,
          savedBytes: saved,
          estimate: false,
          // Fetched once per site: the bytes and the saving are per first visit, never per view (see resources/report.ts).
          title: small
            ? `${label} ${path}: ${source}${isSvg ? " SVG" : ""}, ${kb(r.bytes)} per first visit, under ${kb(threshold)}: no saving`
            : `${label} ${path}: ${source}${isSvg ? " SVG" : ""}, ${kb(r.bytes)} per first visit${measured !== undefined ? `; a ${px} px PNG is ${kb(measured.bytes)}` : ""}`,
          fix,
          details: {
            role,
            source,
            px,
            bytes: r.bytes,
            rebuiltBytes: measured?.bytes ?? null,
            ...(svgo !== undefined ? { svgoBytes: svgo } : {}),
            ...(small ? { small: true } : {}),
            ...(wrapped !== undefined ? { wrapped: wrapped.format } : {}),
          },
        });
      }
      return findings;
    } catch {
      return [];
    }
  },
};

// Transfer compression: text-like responses served with no Content-Encoding. The saving is the body's length minus its
// brotli-11 length (a real encode; a body over SAMPLE_BYTES is encoded in part and extrapolated, labelled an estimate).
// Findings are grouped per host and content type: one server or CDN setting covers the group.
import { brotliCompressSync, constants } from "node:zlib";
import type { PageContext, ResourceAnalyzer, ResourceFinding, ResourceRecord } from "./types.js";
import { digestOf, heavyValue } from "./cache.js";
import { isFirstParty, siteDomainOf } from "../third-party.js";

/** Responses smaller than this are not worth a setting: the saving is below a packet. */
export const MIN_BYTES = 1024;
/** A body longer than this is brotli-encoded on its first SAMPLE_BYTES only, and the rest is extrapolated. */
export const SAMPLE_BYTES = 1024 * 1024;
/** A group saves less than this in total: no finding. */
const MIN_SAVED = 1024;
const MAX_URLS = 10;
/**
 * The brotli size of a text body as a share of its size, for a file whose body the scan did not keep (a body still streaming at
 * the settle, or over the refetch cap). A typical minified script, style sheet or document lands near this; it is an estimate.
 */
export const TYPICAL_BROTLI_RATIO = 0.3;

const TEXT_APPLICATION = /^application\/(javascript|x-javascript|ecmascript|json|ld\+json|manifest\+json|xml|wasm|x-font-ttf|font-sfnt|x-font-opentype)$/;

/** Whether a content type is text-like (compressible): text/*, scripts, JSON, XML, SVG, WASM, TTF and OTF fonts. */
export function isTextLike(contentType: string): boolean {
  return contentType.startsWith("text/") || contentType === "image/svg+xml" || TEXT_APPLICATION.test(contentType) || contentType === "font/ttf" || contentType === "font/otf" || contentType === "font/sfnt";
}

/**
 * The brotli-11 size of a body: exact when short, else the sample's ratio applied to the whole (`estimate` true). Over the
 * run's resource budget it is a quick brotli (quality 4) of the same bytes, also an estimate.
 */
export async function brotliSizeOf(body: Buffer): Promise<{ bytes: number; estimate: boolean }> {
  const key = `compression:brotli11:${digestOf(body)}`;
  const measured = await heavyValue(key, async () => {
    const sampled = body.length > SAMPLE_BYTES;
    const part = sampled ? body.subarray(0, SAMPLE_BYTES) : body;
    const out = brotliCompressSync(part, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: part.length,
      },
    });
    const bytes = sampled ? Math.round((out.length / part.length) * body.length) : out.length;
    return { bytes, estimate: sampled };
  });
  if (measured !== undefined) return measured;
  const part = body.length > SAMPLE_BYTES ? body.subarray(0, SAMPLE_BYTES) : body;
  const quick = brotliCompressSync(part, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: part.length } });
  return { bytes: Math.round((quick.length / part.length) * body.length), estimate: true };
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unknown host";
  }
}

/** The vendor of a third-party file: its registrable domain (siteDomainOf), so its subdomains are one vendor. */
function vendorOf(url: string): string {
  try {
    return siteDomainOf(new URL(url).hostname);
  } catch {
    return "unknown host";
  }
}

/** A member of the analysis: a file with its numbers, and its vendor when it is on another site than the page. */
function memberOf(
  r: ResourceRecord,
  ctx: PageContext,
  numbers: { bytes: number; saved: number; brotli: number; estimate: boolean },
): Member {
  const vendor = isFirstParty(ctx.url, r.url) ? undefined : vendorOf(r.url);
  return { url: r.url, host: hostOf(r.url), contentType: r.contentType, ...numbers, vendor };
}

/** The cheap filter: an uncompressed text-like response of at least MIN_BYTES, successful, under the body cap. */
export function wantsRecord(r: ResourceRecord): boolean {
  return r.contentEncoding === undefined && r.status >= 200 && r.status < 300 && isTextLike(r.contentType) && r.bytes >= MIN_BYTES && r.bytes <= 20 * 1024 * 1024;
}

interface Member {
  url: string;
  host: string;
  contentType: string;
  bytes: number;
  saved: number;
  brotli: number;
  estimate: boolean;
  /** The vendor (registrable domain) when the file is on another site than the page; undefined for a first-party file. */
  vendor?: string;
}

/** The title of a first-party compression group (also re-rendered when a file leaves the group). */
export function firstPartyTitle(g: { count: number; contentType: string; host: string; bytes: number; brotli: number; saved: number }): string {
  return `${g.count} ${g.contentType} file(s) from ${g.host} sent uncompressed: ${kb(g.bytes)}, brotli would send ${kb(g.brotli)} (saves ~${kb(g.saved)})`;
}

/** The file-name extensions a static file is served under (a file on disk, which a static-file setting compresses). */
const STATIC_EXTENSION = /\.(html?|json|webmanifest|xml|txt|css|m?js|svg|map)$/i;

/**
 * Whether a URL is a dynamic server response rather than a static file (val4 review 7): an HTML or JSON URL with no file extension
 * (a route such as `/` or `/blog`), or a JSON route whose name starts with `_` (a framework's payload, `/_payload.json`). A URL with a
 * static file extension is a file on disk.
 */
export function isDynamicResponse(url: string, contentType: string): boolean {
  if (!/html|json/.test(contentType)) return false;
  let name: string;
  try {
    name = new URL(url).pathname.split("/").pop() ?? "";
  } catch {
    return false;
  }
  if (name === "" || !name.includes(".")) return true;
  if (/^_.*\.json$/i.test(name)) return true;
  return !STATIC_EXTENSION.test(name);
}

/**
 * The fix lines of a first-party compression group, by path (review 7): a group of static files gets the static-file setting only;
 * a group with a dynamic response (see isDynamicResponse) gets both lines, since the URL may be either: the static setting for a file
 * on disk, and the response middleware or host setting for a server response.
 */
export function compressionFixOf(list: { url: string; contentType: string }[], host: string, contentType: string): string[] {
  const dynamic = list.some((m) => isDynamicResponse(m.url, m.contentType));
  const staticLine = `enable brotli (or gzip) for ${contentType} responses from ${host} at the server or CDN (nginx: \`brotli on; brotli_types ${contentType};\` or \`gzip on; gzip_types ${contentType};\`)`;
  const dynamicLine = `enable compression for the server responses: in the server's response middleware or the host's setting (a static-file setting does not reach them); then re-scan`;
  if (!dynamic) return [staticLine];
  return [`if this is a static file: ${staticLine}`, `if this is a server response (a rendered page or a route): ${dynamicLine}`];
}

export const analyzer: ResourceAnalyzer = {
  kind: "compression",
  wants: wantsRecord,
  async analyze(records: ResourceRecord[], ctx: PageContext): Promise<ResourceFinding[]> {
    try {
      const members: Member[] = [];
      for (const r of records) {
        if (!wantsRecord(r)) continue;
        if (r.body === undefined) {
          // No body: the headers and the size decide the finding, and the brotli size is estimated (never claimed as measured).
          const brotli = Math.round(r.bytes * TYPICAL_BROTLI_RATIO);
          members.push(memberOf(r, ctx, { bytes: r.bytes, saved: Math.max(0, r.bytes - brotli), brotli, estimate: true }));
          continue;
        }
        const { bytes: brotli, estimate } = await brotliSizeOf(r.body);
        const bytes = r.body.length;
        members.push(memberOf(r, ctx, { bytes, saved: Math.max(0, bytes - brotli), brotli, estimate }));
      }
      // First-party files group per host and content type (one setting covers them). Third-party files group per vendor:
      // one finding per vendor on the page, since the vendor sets the header for all its files.
      const groups = new Map<string, Member[]>();
      for (const m of members) {
        const key = m.vendor !== undefined ? `vendor\n${m.vendor}` : `${m.host}\n${m.contentType}`;
        groups.set(key, [...(groups.get(key) ?? []), m]);
      }
      const findings: ResourceFinding[] = [];
      for (const [key, list] of groups) {
        const saved = list.reduce((sum, m) => sum + m.saved, 0);
        if (saved < MIN_SAVED) continue;
        const bytes = list.reduce((sum, m) => sum + m.bytes, 0);
        const brotli = list.reduce((sum, m) => sum + m.brotli, 0);
        const largest = [...list].sort((a, b) => b.bytes - a.bytes);
        const estimate = list.some((m) => m.estimate);
        const vendor = largest[0].vendor;
        if (vendor !== undefined) {
          // No prefix in the title: labelFinding adds "third-party (ask the vendor): " (the URL is on another site).
          findings.push({
            id: `compression:${digestOf(key).slice(0, 16)}`,
            kind: "compression",
            url: largest[0].url,
            bytes,
            savedBytes: saved,
            estimate,
            title: `${vendor} serves ${list.length} uncompressed file(s), ${kb(bytes)}, brotli would save ~${kb(saved)}`,
            fix: [
              `ask ${vendor} to serve these files with brotli or gzip (its CDN or server setting); expected: ${kb(brotli)} per view for these files, from ${kb(bytes)}`,
            ],
            details: {
              vendor,
              // One type per field, as in the first-party findings: files is the count, urls the list of the files.
              files: list.length,
              urls: list.map((m) => m.url),
              bytes,
              brotliBytes: brotli,
            },
          });
          continue;
        }
        const { host, contentType } = largest[0];
        findings.push({
          id: `compression:${digestOf(key).slice(0, 16)}`,
          kind: "compression",
          url: largest[0].url,
          bytes,
          savedBytes: saved,
          estimate,
          title: firstPartyTitle({ count: list.length, contentType, host, bytes, brotli, saved }),
          fix: [...compressionFixOf(list, host, contentType), `expected: ${kb(brotli)} per view for these files (brotli 11), from ${kb(bytes)}`],
          details: {
            host,
            contentType,
            files: list.length,
            bytes,
            brotliBytes: brotli,
            urls: largest.slice(0, MAX_URLS).map((m) => m.url),
            // Each file's own figures, so a finding can drop one file's share from the group (see oneSavingPerFile in phase.ts).
            perFile: list.map((m) => ({ url: m.url, bytes: m.bytes, brotli: m.brotli, saved: m.saved })),
          },
        });
      }
      return findings.sort((a, b) => b.savedBytes - a.savedBytes);
    } catch {
      return [];
    }
  },
};

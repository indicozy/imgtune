// Replay of recorded pages (development tooling, not a user option). With IMGTUNE_REPLAY_HAR=<dir> set, a scan serves each
// page from the HAR that scripts/record-sites.mjs recorded for it (one per URL and viewport), so reruns need no network.
// A request the HAR does not hold is aborted. Unset, nothing changes.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The file-name key of a page URL. */
export function harKey(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 12);
}

/** The HAR file of a page at a viewport, or undefined when replay is off. Throws when replay is on and the HAR is missing. */
/** Whether a replay is set (IMGTUNE_REPLAY_HAR): the page's bytes are then the recorded bodies, not the live ones. */
export function replayActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.IMGTUNE_REPLAY_HAR ?? "") !== "";
}

export function replayHarPath(pageUrl: string, viewport: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = env.IMGTUNE_REPLAY_HAR;
  if (dir === undefined || dir === "") return undefined;
  const file = join(dir, `${harKey(pageUrl)}-${viewport}.har`);
  if (!existsSync(file)) throw new Error(`no recorded HAR for ${pageUrl} at ${viewport} in ${dir}`);
  return file;
}

/**
 * The transfer size of each URL of a HAR: the wire body (bodySize, the encoded length), else the decoded size when the response
 * is not encoded, else the total on the wire (_transferSize). A replay serves the decoded body, so the scan takes its transfer
 * size from here (see readResourceBody). A URL can have several entries (a cache hit is one, with a negative bodySize and a
 * 0 _transferSize, and it transfers nothing): each URL takes the largest non-zero size of its entries. A URL with no non-zero
 * entry is left out, so its size is the measured one. A HAR that does not parse gives an empty map.
 */
export function transferSizesOfHar(file: string): Map<string, number> {
  const out = new Map<string, number>();
  let har: { log?: { entries?: { request?: { url?: string }; response?: Record<string, unknown> }[] } };
  try {
    har = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return out;
  }
  for (const e of har.log?.entries ?? []) {
    const url = e.request?.url;
    const r = e.response as { bodySize?: number; content?: { size?: number }; headers?: { name: string; value: string }[]; _transferSize?: number } | undefined;
    if (url === undefined || r === undefined) continue;
    // A cache hit: no bytes crossed the wire for this entry, so it says nothing about the transfer size.
    if (r._transferSize === 0 && typeof r.bodySize === "number" && r.bodySize < 0) continue;
    const encoded = (r.headers ?? []).some((h) => h.name.toLowerCase() === "content-encoding" && h.value.trim() !== "" && h.value.trim() !== "identity");
    let bytes: number | undefined;
    if (typeof r.bodySize === "number" && r.bodySize >= 0) bytes = r.bodySize;
    else if (!encoded && typeof r.content?.size === "number" && r.content.size >= 0) bytes = r.content.size;
    else if (typeof r._transferSize === "number" && r._transferSize >= 0) bytes = r._transferSize;
    if (bytes !== undefined && bytes > 0) out.set(url, Math.max(out.get(url) ?? 0, bytes));
  }
  return out;
}

/**
 * An init script for a replayed page (installed only under IMGTUNE_REPLAY_HAR, see remote.ts): Math.random and the Web Crypto
 * random functions draw from one fixed seed, so a page that makes random ids or URLs (an ad tag's uuid, a cache-buster) makes
 * the same ones in every run. Each document starts the same sequence. A live scan does not install it.
 */
export const REPLAY_RANDOM_SCRIPT = `(() => {
  let state = 0x2545f491;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const fill = (array) => {
    for (let i = 0; i < array.length; i++) array[i] = Math.floor(next() * 256);
    return array;
  };
  const uuid = () => {
    const bytes = fill(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  };
  Math.random = next;
  // Only the methods the page has: randomUUID exists in secure contexts alone, so a page's feature check is the same as live.
  try {
    if (typeof Crypto.prototype.getRandomValues === "function") {
      Object.defineProperty(Crypto.prototype, "getRandomValues", { value: function getRandomValues(array) { return fill(array); }, configurable: true, writable: true });
    }
    if (typeof Crypto.prototype.randomUUID === "function") {
      Object.defineProperty(Crypto.prototype, "randomUUID", { value: function randomUUID() { return uuid(); }, configurable: true, writable: true });
    }
  } catch {
    // No Web Crypto in the page: Math.random is still seeded.
  }
})();`;

/** One recorded URL: its complete body (a 200 entry), or only the length a partial (206) entry states. */
export interface RecordedBody {
  body?: Buffer;
  length?: number;
}

/**
 * The bodies of every HAR file in a replay folder, by URL (see IMGTUNE_REPLAY_HAR). A complete 200 body is kept; a 206 entry
 * (a browser's range read, as a recorded video is) gives only the full length from its Content-Range. A replayed scan reads
 * its media and images from here and never from the network: a URL the recording does not hold has no body.
 */
export function recordedBodiesOf(dir: string): Map<string, RecordedBody> {
  const out = new Map<string, RecordedBody>();
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".har")).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    let har: {
      log?: { entries?: { request?: { url?: string }; response?: { status?: number; headers?: { name: string; value: string }[]; content?: { text?: string; encoding?: string } } }[] };
    };
    try {
      har = JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      continue;
    }
    for (const entry of har.log?.entries ?? []) {
      const url = entry.request?.url;
      const response = entry.response;
      if (url === undefined || response === undefined) continue;
      if (response.status === 200 && typeof response.content?.text === "string") {
        const text = response.content.text;
        const body = response.content.encoding === "base64" ? Buffer.from(text, "base64") : Buffer.from(text, "utf8");
        out.set(url, { body, length: body.length });
      } else if (response.status === 206) {
        const range = (response.headers ?? []).find((h) => h.name.toLowerCase() === "content-range")?.value ?? "";
        const total = /\/(\d+)\s*$/.exec(range)?.[1];
        if (total !== undefined && !out.has(url)) out.set(url, { length: Number(total) });
      }
    }
  }
  return out;
}

/**
 * The fetcher of a replayed scan: every body comes from the recorded bodies, never the network. A URL without a complete
 * recorded body is undefined (the same answer as a failed fetch), and the request is not sent.
 */
export function replayFetcher<F extends { get(url: string, opts?: { maxBytes?: number }): Promise<Buffer | undefined>; getPage(url: string, opts?: { maxBytes?: number }): Promise<{ body: Buffer; finalUrl: string } | undefined>; hostIsBlocked(url: string, allowPrivate?: boolean): Promise<boolean> | boolean }>(bodies: Map<string, RecordedBody>, base: F): F {
  const bodyOf = (url: string, maxBytes?: number): Buffer | undefined => {
    const body = bodies.get(url)?.body;
    if (body === undefined || (maxBytes !== undefined && body.length > maxBytes)) return undefined;
    return body;
  };
  return {
    ...base,
    get: async (url: string, opts?: { maxBytes?: number }) => bodyOf(url, opts?.maxBytes),
    getPage: async (url: string, opts?: { maxBytes?: number }) => {
      const body = bodyOf(url, opts?.maxBytes);
      return body === undefined ? undefined : { body, finalUrl: url };
    },
  } as F;
}

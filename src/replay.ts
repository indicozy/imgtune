// Replay of recorded pages (development tooling, not a user option). With IMGTUNE_REPLAY_HAR=<dir> set, a scan serves each
// page from the HAR that scripts/record-sites.mjs recorded for it (one per URL and viewport), so reruns need no network.
// A request the HAR does not hold is aborted. Unset, nothing changes.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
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

// The one-claim-per-byte rule of a page's resource findings: the claims on one file (a URL) add up to at most the file's
// bytes, across the kinds. It runs in the resource phase (so every page is capped, whether or not it has a JavaScript pass)
// and again when the JavaScript and CSS findings are merged in (run-level.ts). Applying it twice changes nothing.
import type { ResourceFinding } from "./types.js";

/** The priority of a claim on a file: a loading finding first, then the JavaScript and CSS lines, then the other kinds. */
const claimRank = (f: ResourceFinding): number => (f.kind === "loading" ? 0 : f.kind === "js" || f.kind === "css" ? 1 : f.kind === "font" ? 2 : f.kind === "compression" ? 4 : 3);

/**
 * One claim per byte across the kinds: the claims on one file add up to at most the file's bytes. They are taken in priority
 * order (claimRank), each one capped at what the file has left; a claim cut to 0 keeps its finding with savedBytes 0.
 */
export function capClaimsPerFile(findings: ResourceFinding[]): ResourceFinding[] {
  const byUrl = new Map<string, ResourceFinding[]>();
  for (const f of findings) {
    if (f.url === undefined || f.savedBytes <= 0) continue;
    byUrl.set(f.url, [...(byUrl.get(f.url) ?? []), f]);
  }
  const capped = new Map<ResourceFinding, number>();
  for (const claims of byUrl.values()) {
    // Two claims of one kind on one URL are one file's own lines (the inline blocks of a page share its URL, and each
    // block is already sized to its share), so the cap is across kinds only.
    if (claims.length < 2 || new Set(claims.map((f) => f.kind)).size < 2) continue;
    const size = Math.max(...claims.map((f) => f.bytes));
    let left = size;
    for (const f of [...claims].sort((a, b) => claimRank(a) - claimRank(b) || b.savedBytes - a.savedBytes || a.id.localeCompare(b.id))) {
      const saved = Math.min(f.savedBytes, Math.max(0, left));
      left -= saved;
      if (saved < f.savedBytes) capped.set(f, saved);
    }
  }
  // A css, minify or inline js line cut by another line's claim is judged again on what it keeps: below the floor it is no
  // finding, and above it the title states the kept saving (a css title says its saving in KB; a minify title says the file's share).
  const out: ResourceFinding[] = [];
  for (const f of findings) {
    if (!capped.has(f)) {
      out.push(f);
      continue;
    }
    const saved = capped.get(f) ?? 0;
    const isBlock = f.kind === "css" || (f.kind === "js" && (f.id.includes(":minify:") || f.details?.inline === true));
    if (isBlock && (saved < TINY_SAVING_BYTES || saved < TINY_SAVING_SHARE * f.bytes)) continue;
    const title = f.title.replace(/\(\d+(?:\.\d)? KB of transfer\)/, `(${kibOf(saved)} of transfer)`);
    out.push({ ...f, savedBytes: saved, title });
  }
  return out;
}

/** The floor of a CSS or minify saving: under 1 KB, or under 5% of the file's transfer bytes, is no finding (see findings.ts). */
const TINY_SAVING_BYTES = 1024;
const TINY_SAVING_SHARE = 0.05;
const kibOf = (bytes: number): string => (bytes < 10 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${Math.round(bytes / 1024)} KB`);

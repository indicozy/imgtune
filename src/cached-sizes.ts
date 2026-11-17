// A response served from the browser's cache has no body to read and its encoded size can be 0 (or negative), so a scan that takes the
// size from that response records 0 bytes for a file the page loaded (react-dev-rc8 2). The fix is per group (one browser context): the
// first real size of a URL is kept, and a zero-size record of the same URL takes it, marked cached. Per-view figures are per viewport and
// read each record's bytes, so a repeated URL counts at each viewport as it did before; only the recorded size stops being 0.

export interface RealSize {
  bytes: number;
  /** The wire size of a resource (its encoded body): kept apart from bytes, which is the decoded body when one was read. */
  transferBytes?: number;
  buffer?: Buffer;
}

export interface SizedRecord {
  url: string;
  bytes: number;
  transferBytes?: number;
  buffer?: Buffer;
  /** Served from the browser's cache: the size is the URL's real size from its first fetch in the same scan (see recordCachedSizes). */
  cached?: true;
}

/** Keeps a record's real size for its URL, when it has one (a record that was fetched, not a cache hit). */
export function noteRealSize(real: Map<string, RealSize>, record: SizedRecord): void {
  if (record.bytes > 0 && record.cached !== true && !real.has(record.url)) {
    real.set(record.url, { bytes: record.bytes, ...(record.transferBytes !== undefined ? { transferBytes: record.transferBytes } : {}), buffer: record.buffer });
  }
}

/**
 * Gives each zero-size record the real size of its URL from the group's first fetch. A record with no real size of its own keeps 0 (it was
 * never fetched in the scan), so an unverified size is not invented. Returns the records it repaired.
 */
export function recordCachedSizes<T extends SizedRecord>(records: Iterable<T>, real: Map<string, RealSize>): T[] {
  const repaired: T[] = [];
  for (const record of records) {
    if (record.bytes > 0) continue;
    const known = real.get(record.url);
    if (known === undefined) continue;
    record.bytes = known.bytes;
    if (record.buffer === undefined && known.buffer !== undefined) record.buffer = known.buffer;
    record.cached = true;
    repaired.push(record);
  }
  return repaired;
}

/**
 * The resource form of the repair: a zero-size resource takes its URL's real decoded and wire sizes. The wire size is restored from the
 * first fetch's transferBytes, not copied from the decoded size (a brotli resource is 300 KB decoded and 80 KB on the wire: Fable review 2).
 */
export function recordCachedResources<T extends SizedRecord>(records: Iterable<T>, real: Map<string, RealSize>): T[] {
  const repaired: T[] = [];
  for (const record of records) {
    if (record.bytes > 0) continue;
    const known = real.get(record.url);
    if (known === undefined) continue;
    record.bytes = known.bytes;
    record.transferBytes = known.transferBytes ?? known.bytes;
    record.cached = true;
    repaired.push(record);
  }
  return repaired;
}

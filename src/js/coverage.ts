// Coverage arithmetic for the JS and CSS weight checks: which bytes of a script or stylesheet the page used, merged over
// the viewports, and the unused ranges that follow. Offsets are string indices (UTF-16 code units) into the entry's text,
// the unit V8 and source maps count in, so every count here is in code units. Only the share of a file that is unused
// goes downstream (it is applied to the compressed size), so the unit cancels out. Pure: no I/O.

/** A half-open range [start, end) of code units. */
export interface Range {
  start: number;
  end: number;
}

/** One V8 block range: `count` is how often it ran. A nested range with count 0 is a hole in the range around it. */
export interface JsRange {
  startOffset: number;
  endOffset: number;
  count: number;
}

export interface JsFunction {
  functionName: string;
  isBlockCoverage: boolean;
  ranges: JsRange[];
}

/** A script as Playwright's JS coverage reports it. Without `text` the size is the end of the last range. */
export interface JsEntry {
  url: string;
  text?: string;
  functions: JsFunction[];
}

/** A stylesheet as Playwright's CSS coverage reports it: the ranges are the used parts. */
export interface CssEntry {
  url: string;
  text?: string;
  ranges: Range[];
}

export type Entry = JsEntry | CssEntry;

/** The coverage of one file, merged over the viewports. */
export interface FileCoverage {
  url: string;
  totalBytes: number;
  usedBytes: number;
  unusedRanges: Range[];
}

const isJs = (entry: Entry): entry is JsEntry => "functions" in entry;

/** Clamps an offset into [0, size]. A page controls these numbers, so nothing outside the file is ever painted. */
const within = (offset: number, size: number): number => Math.min(Math.max(offset, 0), size);

/** The size of an entry's file: its text length, or without text the end of its last range. */
export function sizeOf(entry: Entry): number {
  if (entry.text !== undefined) return entry.text.length;
  const ends = isJs(entry) ? entry.functions.flatMap((f) => f.ranges.map((r) => r.endOffset)) : entry.ranges.map((r) => r.end);
  return ends.reduce((max, end) => Math.max(max, end), 0);
}

/** The maximal runs of set bytes, as ranges. */
function runsOf(bits: Uint8Array): Range[] {
  const runs: Range[] = [];
  let start = -1;
  for (let i = 0; i <= bits.length; i++) {
    const on = i < bits.length && bits[i] === 1;
    if (on && start < 0) start = i;
    else if (!on && start >= 0) {
      runs.push({ start, end: i });
      start = -1;
    }
  }
  return runs;
}

/**
 * The used ranges of a script. Ranges are painted in pre-order (outer before inner, so an inner count-0 hole overrides its
 * parent), whatever order V8 listed them in. The result is merged and sorted.
 */
export function usedRangesJs(entry: JsEntry): Range[] {
  const size = sizeOf(entry);
  const painted = entry.functions
    .flatMap((fn) => fn.ranges.map((r) => ({ start: r.startOffset, end: r.endOffset, used: r.count > 0 })))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const bits = new Uint8Array(size);
  for (const r of painted) {
    const start = within(r.start, size);
    const end = within(r.end, size);
    if (end > start) bits.fill(r.used ? 1 : 0, start, end);
  }
  return runsOf(bits);
}

/** The used ranges of a stylesheet: its ranges clipped to the file, merged and sorted. */
export function usedRangesCss(entry: CssEntry): Range[] {
  const size = sizeOf(entry);
  return mergeUsed(
    [],
    entry.ranges.map((r) => ({ start: within(r.start, size), end: within(r.end, size) })),
  );
}

/** The used ranges of either kind of entry. */
export function usedRanges(entry: Entry): Range[] {
  return isJs(entry) ? usedRangesJs(entry) : usedRangesCss(entry);
}

/** The union of two range lists: sorted, with overlapping and touching ranges merged. Empty ranges are dropped. */
export function mergeUsed(a: Range[], b: Range[]): Range[] {
  const sorted = [...a, ...b].filter((r) => r.end > r.start).sort((x, y) => x.start - y.start);
  const merged: Range[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ start: r.start, end: r.end });
  }
  return merged;
}

/** The bytes of `used` that fall inside [0, total). */
function usedWithin(total: number, used: Range[]): number {
  return mergeUsed(used, []).reduce((sum, r) => sum + within(r.end, total) - within(r.start, total), 0);
}

/** The bytes of a file of `total` bytes that the used ranges do not cover. */
export function unusedBytes(total: number, used: Range[]): number {
  return Math.max(0, total - usedWithin(total, used));
}

/** The ranges of [0, total) that `used` does not cover, sorted. */
export function complementOf(total: number, used: Range[]): Range[] {
  const gaps: Range[] = [];
  let at = 0;
  for (const r of mergeUsed(used, [])) {
    const start = within(r.start, total);
    const end = within(r.end, total);
    if (start > at) gaps.push({ start: at, end: start });
    at = Math.max(at, end);
  }
  if (at < total) gaps.push({ start: at, end: total });
  return gaps;
}

/**
 * The coverage of each file, merged over the viewports (a byte used in any viewport counts as used). Entries are grouped by
 * URL and text length: entries of one URL whose text lengths differ are different documents (inline scripts share the
 * page's URL), so they are not unioned and each one is its own FileCoverage. Without text the group is by URL alone.
 */
export function coverageByFile(entriesPerViewport: Entry[][]): FileCoverage[] {
  const groups = new Map<string, { url: string; totalBytes: number; used: Range[] }>();
  for (const viewport of entriesPerViewport) {
    for (const entry of viewport) {
      const key = `${entry.url}\n${entry.text?.length ?? ""}`;
      const group = groups.get(key) ?? { url: entry.url, totalBytes: 0, used: [] };
      group.totalBytes = Math.max(group.totalBytes, sizeOf(entry));
      group.used = mergeUsed(group.used, usedRanges(entry));
      groups.set(key, group);
    }
  }
  return [...groups.values()].map((group) => ({
    url: group.url,
    totalBytes: group.totalBytes,
    usedBytes: usedWithin(group.totalBytes, group.used),
    unusedRanges: complementOf(group.totalBytes, group.used),
  }));
}

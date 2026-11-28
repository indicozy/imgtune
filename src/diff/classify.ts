// The diff check's classes for one scan's findings (classify.ts). Each head finding is paired with the finding of the same
// page and key in the base scan, then put in one class: added (new in the head), grew (more bytes or a larger saving past the
// noise floor), fixed (gone, or smaller past the floor, and reported so a good change gets credit), touched (not grown, and
// its file:line sits in a changed line range, or its asset file changed) or untouched (everything else). A finding that a
// failed page would have fixed is "failed" instead: a page that fails in the head has no reliable head findings. Without a
// base only touched and untouched apply. The noise floor is the larger of 2 KB and 1% of the base bytes per view. Pure functions.
import type { ChangedFile } from "./git-diff.js";
import { driftProneOf, type ResourceRef } from "./drift.js";

/** The class of one finding in the diff. */
export type DiffClass = "added" | "grew" | "fixed" | "touched" | "untouched" | "failed";

/** A finding reduced to what the diff needs. Mappers from images, videos and resources fill it in. */
export interface DiffItem {
  key: string;
  page: string;
  bytesPerView: number;
  saving: number;
  /** The source file of the finding, repo-relative, when it resolves. */
  file?: string;
  /** The line of the finding in `file`. A finding with a file and no line is never touched by its file. */
  line?: number;
  /** The asset file the finding is about (an image or media path), repo-relative. */
  assetPath?: string;
  /**
   * True for a row that claims no bytes (a resource finding with no saving): a new one is not "added" at its full size, and it
   * cannot grow. Its bytes are shown in the report only.
   */
  noClaim?: boolean;
  /** True when the page varies between runs; the report labels its added and grew items. Passed through unchanged here. */
  variant?: boolean;
  /** The finding's rendered lines (its hint or resource text). For the report only; the JSON leaves it out. */
  detail?: string[];
  /**
   * The finding's content: its kind and title. When the key changed (a rebuilt chunk has another URL) but the content did not,
   * the head and base findings with the same content, on the same page, are paired (see classifyFindings).
   */
  alt?: string;
  /**
   * True when the finding has no join key (an image with no URL and no place in the source). Such an item pairs with nothing:
   * it is touched or untouched, and never added, grew or fixed, since nothing says which base item it is.
   */
  unjoinable?: boolean;
  /**
   * True for a finding the whole run judged over its pages (a "never runs" or "loaded on all N pages" verdict). The verdict
   * depends on which pages the run scanned: a head that scanned fewer pages than the base cannot judge it. So an unpaired one is
   * never added, and an unpaired base one is never fixed: it is touched or untouched, with delta 0.
   */
  runLevel?: boolean;
  /** A resource finding's kind, URL and group flag (drift.ts). Images and videos have none. */
  resource?: ResourceRef;
}

export interface ClassifyOptions {
  /** The noise floor in bytes. Default 2048. */
  floorBytes?: number;
  /** The noise floor as a share of the base value. Default 0.01. */
  floorShare?: number;
  /** Pages that fail in the head scan. A base finding on one of them that would be fixed is "failed" instead. */
  failedPages?: Set<string>;
  /** True keeps drift-prone changes as they are (--keep-drift). Default false: they are untouched unless the PR touches them. */
  keepDrift?: boolean;
}

export interface Classified {
  item: DiffItem;
  class: DiffClass;
  /**
 * The change in bytes per view or saving: for grew, the larger growth; for fixed and failed, the more negative change; for the
 * others, the metric that moved more. Added is its size, gone is its negative size. 0 without a base.
 */
  delta: number;
  /** The reason the item is drift-prone, when a change of it was set to untouched (see driftProneOf). */
  drift?: string;
}

const DEFAULT_FLOOR_BYTES = 2048;
const DEFAULT_FLOOR_SHARE = 0.01;

/** The pairing key of a finding: the same key on another page is another finding. */
function pairKey(item: DiffItem): string {
  return `${item.page}\u0000${item.key}`;
}

/**
 * The identity of a finding within its side: its pairing key and its occurrence (the n-th item with that key, in scan order).
 * Duplicates pair in order, so two head items with one key do not both pair with the first base item.
 */
function identityOf(item: DiffItem, seen: Map<string, number>): string {
  const base = pairKey(item);
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  return n === 0 ? base : `${base}\u0001${n}`;
}

/** The change in each metric, head minus base (a missing base is zero). */
function deltasOf(head: DiffItem, base: DiffItem): { bytes: number; saving: number } {
  return { bytes: head.bytesPerView - base.bytesPerView, saving: head.saving - base.saving };
}

/** The change of a paired finding that is neither grew nor fixed: the metric that moved more, with its sign. */
function change(head: DiffItem, base: DiffItem): number {
  const { bytes, saving } = deltasOf(head, base);
  return Math.abs(bytes) >= Math.abs(saving) ? bytes : saving;
}

/**
 * Whether one change moved past the noise floor, in the direction of its sign. The floor is the larger of the byte floor and
 * 1% of the base bytes per view (for both metrics, as the spec says), and a difference exactly at it counts.
 */
function past(moved: number, baseBytes: number, floorBytes: number, floorShare: number): boolean {
  return moved > 0 && moved >= Math.max(floorBytes, floorShare * baseBytes);
}

/** Whether a paired finding grew past the floor on either metric. */
function grew(head: DiffItem, base: DiffItem, floorBytes: number, floorShare: number): boolean {
  const { bytes, saving } = deltasOf(head, base);
  return past(bytes, base.bytesPerView, floorBytes, floorShare) || past(saving, base.bytesPerView, floorBytes, floorShare);
}

/** Whether a paired finding shrank past the floor on either metric. */
function shrank(head: DiffItem, base: DiffItem, floorBytes: number, floorShare: number): boolean {
  const { bytes, saving } = deltasOf(head, base);
  return past(-bytes, base.bytesPerView, floorBytes, floorShare) || past(-saving, base.bytesPerView, floorBytes, floorShare);
}

/**
 * Whether a finding is touched by the change: its asset file changed, or its file:line is in a changed line range of that file.
 * A path list gives whole-file ranges, so every line of a listed file counts.
 */
function touchedBy(item: DiffItem, changed: ChangedFile[]): boolean {
  if (item.assetPath !== undefined && changed.some((c) => c.path === item.assetPath)) return true;
  if (item.file === undefined || item.line === undefined) return false;
  const line = item.line;
  return changed.some((c) => c.path === item.file && c.ranges.some((r) => line >= r.start && line <= r.end));
}

/**
 * Classifies the findings of the head scan against the base scan, and the base findings the head no longer has. Head findings
 * come first, in head order; the gone base findings follow, in base order. Duplicate keys pair in order (see identityOf).
 *
 * Pairing is by key first (page, key and occurrence). A head finding with no base key pairs with the one unpaired base finding of
 * the same page and content (alt), when there is exactly one such on each side: a rebuilt resource has another URL and the same
 * content. An unjoinable finding (no key) pairs with nothing and is never added, grew or fixed (see DiffItem.unjoinable).
 */
export function classifyFindings(base: DiffItem[] | undefined, head: DiffItem[], changed: ChangedFile[], opts: ClassifyOptions = {}): Classified[] {
  const floorBytes = opts.floorBytes ?? DEFAULT_FLOOR_BYTES;
  const floorShare = opts.floorShare ?? DEFAULT_FLOOR_SHARE;
  const failed = opts.failedPages ?? new Set<string>();
  const keepDrift = opts.keepDrift === true;
  const out: Classified[] = [];
  /** The drift reason of a change that is not touched by the PR: such a change is untouched, not added, grew or fixed. */
  const driftOf = (item: DiffItem): string | undefined => (keepDrift || touchedBy(item, changed) ? undefined : driftProneOf(item, item.page));

  if (base === undefined) {
    for (const h of head) out.push({ item: h, class: touchedBy(h, changed) ? "touched" : "untouched", delta: 0 });
    return out;
  }

  // Each joinable base item has an identity (page, key, occurrence). A head item pairs with the base item of the same identity.
  const baseByIdentity = new Map<string, DiffItem>();
  const baseSeen = new Map<string, number>();
  for (const b of base) {
    if (b.unjoinable) continue;
    baseByIdentity.set(identityOf(b, baseSeen), b);
  }
  const pairOf = new Map<DiffItem, DiffItem>();
  const headSeen = new Map<string, number>();
  for (const h of head) {
    if (h.unjoinable) continue;
    const b = baseByIdentity.get(identityOf(h, headSeen));
    if (b !== undefined) pairOf.set(h, b);
  }
  const pairedBase = new Set<DiffItem>(pairOf.values());

  // The base item each remaining head item pairs with: by content, for the rest (see the alt note above).
  const contentKey = (i: DiffItem) => `${i.page}\u0000${i.alt}`;
  const freeBase = base.filter((b) => !b.unjoinable && !pairedBase.has(b) && b.alt !== undefined);
  const freeHead = head.filter((h) => !h.unjoinable && !pairOf.has(h) && h.alt !== undefined);
  for (const h of freeHead) {
    const candidates = freeBase.filter((b) => contentKey(b) === contentKey(h));
    const heads = freeHead.filter((x) => contentKey(x) === contentKey(h));
    if (candidates.length === 1 && heads.length === 1) {
      pairOf.set(h, candidates[0]);
      pairedBase.add(candidates[0]);
    }
  }

  for (const h of head) {
    if (h.unjoinable) {
      out.push({ item: h, class: touchedBy(h, changed) ? "touched" : "untouched", delta: 0 });
      continue;
    }
    const b = pairOf.get(h);
    if (b === undefined && h.runLevel === true) {
      out.push({ item: h, class: touchedBy(h, changed) ? "touched" : "untouched", delta: 0 });
      continue;
    }
    // A row with no claim (a resource finding with no saving) is never added or grown at its bytes (val6 review 8).
    if (h.noClaim === true && (b === undefined || b.noClaim === true)) {
      out.push({ item: h, class: touchedBy(h, changed) ? "touched" : "untouched", delta: 0 });
      continue;
    }
    if (b === undefined) {
      const drift = driftOf(h);
      if (drift !== undefined) out.push({ item: h, class: "untouched", delta: 0, drift });
      else out.push({ item: h, class: "added", delta: Math.max(h.bytesPerView, h.saving) });
      continue;
    }
    if (grew(h, b, floorBytes, floorShare)) {
      const { bytes, saving } = deltasOf(h, b);
      const drift = driftOf(h);
      if (drift !== undefined) out.push({ item: h, class: "untouched", delta: change(h, b), drift });
      else out.push({ item: h, class: "grew", delta: Math.max(bytes, saving) });
    } else if (shrank(h, b, floorBytes, floorShare)) {
      const { bytes, saving } = deltasOf(h, b);
      const drift = failed.has(h.page) ? undefined : driftOf(h);
      if (drift !== undefined) out.push({ item: h, class: "untouched", delta: change(h, b), drift });
      else out.push({ item: h, class: failed.has(h.page) ? "failed" : "fixed", delta: Math.min(bytes, saving) });
    } else {
      out.push({ item: h, class: touchedBy(h, changed) ? "touched" : "untouched", delta: change(h, b) });
    }
  }

  for (const b of base) {
    if (b.unjoinable || b.runLevel === true || pairedBase.has(b)) continue;
    const drift = failed.has(b.page) ? undefined : driftOf(b);
    if (drift !== undefined) out.push({ item: b, class: "untouched", delta: 0, drift });
    else out.push({ item: b, class: failed.has(b.page) ? "failed" : "fixed", delta: Math.min(-b.bytesPerView, -b.saving) });
  }
  return out;
}

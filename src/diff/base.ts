// The base side of a diff check: the earlier run whose pages the head is compared with. `--base-scan` reads a check or audit
// folder (its deep pages, one JSON per page, and its run.json); the page of each URL is then the base's. `--base-url` makes
// the base URL of a head URL by swapping the origin, and the run scans it. A base scan of another imgtune version, or whose
// pages were scanned with other settings, is refused with the reason, as --resume refuses a page (see remote.ts).
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sameRecordOptions, type PageResult } from "../remote.js";
import { safeText } from "../text.js";
import { IMGTUNE_VERSION } from "../version.js";

/** The deep pages of a base scan, by URL, and the folder they came from. */
export interface BaseScan {
  dir: string;
  /** The base run's imgtune version (refused when it is not this one). */
  version: string;
  /** Each complete deep page of the base, by its URL. A URL the base only surveyed is not here. */
  pages: Map<string, PageResult>;
}

/** The sub-folders of a check or audit that hold one JSON per page, in the order a page is taken from. */
const PAGE_FOLDERS = ["deep"];

/** A check or audit folder's run.json, read and checked for the tool and its version. Throws with the reason on refusal. */
async function manifestOf(dir: string): Promise<{ version: string }> {
  let text: string;
  try {
    text = await readFile(join(dir, "run.json"), "utf8");
  } catch {
    throw new Error(`base scan ${safeText(dir)} has no run.json: give the folder of an imgtune check or audit`);
  }
  let manifest: { tool?: unknown; version?: unknown; mode?: unknown };
  try {
    manifest = JSON.parse(text) as typeof manifest;
  } catch {
    throw new Error(`base scan ${safeText(dir)}: run.json is not JSON`);
  }
  if (manifest.tool !== "imgtune" || (manifest.mode !== "check" && manifest.mode !== "audit")) {
    throw new Error(`base scan ${safeText(dir)} is not an imgtune check or audit folder`);
  }
  const version = typeof manifest.version === "string" ? manifest.version : "unknown";
  if (version !== IMGTUNE_VERSION) {
    throw new Error(`base scan ${safeText(dir)} was made by imgtune ${safeText(version)}; this is ${IMGTUNE_VERSION}: refused (scan the base again with this version)`);
  }
  return { version };
}

/**
 * Reads a base scan folder: its manifest (refused on another version) and its complete deep pages (a page of another imgtune
 * version is refused too). Incomplete pages (an interrupted run) are skipped, as --resume skips them.
 */
export async function readBaseScan(dir: string, cwd: string): Promise<BaseScan> {
  const root = resolve(cwd, dir);
  const manifest = await manifestOf(root);
  const pages = new Map<string, PageResult>();
  for (const folder of PAGE_FOLDERS) {
    let names: string[];
    try {
      names = (await readdir(join(root, folder))).filter((n) => n.endsWith(".json")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const page = JSON.parse(await readFile(join(root, folder, name), "utf8")) as PageResult;
      if (page === null || typeof page !== "object" || page.complete !== true || typeof page.url !== "string") continue;
      if (page.imgtuneVersion !== IMGTUNE_VERSION) {
        throw new Error(`base scan ${safeText(dir)}: page ${safeText(page.url)} was made by imgtune ${safeText(String(page.imgtuneVersion))}; this is ${IMGTUNE_VERSION}: refused`);
      }
      if (!pages.has(page.url)) pages.set(page.url, page);
    }
  }
  return { dir: root, version: manifest.version, pages };
}

/** The keys of the scan options that differ between a base page and a head page (empty when they match). */
export function differingOptionKeys(base: PageResult, head: PageResult): string[] {
  if (sameRecordOptions(base.options, head.options ?? ({} as NonNullable<PageResult["options"]>))) return [];
  const a = (base.options ?? {}) as Record<string, unknown>;
  const b = (head.options ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).sort();
}

/** Throws when a base page was scanned with other settings than the head page: the base scan cannot be compared. */
export function refuseMismatchedOptions(base: BaseScan, head: PageResult): void {
  const base1 = base.pages.get(head.url);
  if (base1 === undefined) return;
  const keys = differingOptionKeys(base1, head);
  if (keys.length > 0) {
    throw new Error(
      `base scan ${safeText(base.dir)} was scanned with other settings (${keys.map((k) => safeText(k, 60)).join(", ")}): refused; scan the base again with the same flags`,
    );
  }
}

/** The same URL on another origin: the path, query and fragment of `url`, on `origin`. */
export function withOrigin(url: string, origin: string): string {
  const u = new URL(url);
  return new URL(`${u.pathname}${u.search}${u.hash}`, origin).href;
}

// The asset join of the dev-server index (6.3): a repository file under public/, static/, assets/ or src/ with an image, media or
// font extension (at most 20 MB) is matched to the page whose scan loaded a response with the same sha256 body. Hashed build output
// (/_next/static/media/hero.abc123.jpg) therefore maps with no bundler manifest. The repository hashes are cached per file by path,
// mtime and size, in .imgtune/cache/asset-digests.json under the repository root.
import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../atomic.js";

/** The folders whose asset files the join hashes. */
const ASSET_FOLDERS = ["public/", "static/", "assets/", "src/"];
/** The extensions of an image, media or font file. */
const ASSET_EXTENSION = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|tiff?|mp4|webm|mov|mp3|wav|ogg|m4a|woff2?|ttf|otf|eot)$/i;
/** The largest repository file that is hashed. */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
/** The cache file, under the repository root. */
export const ASSET_CACHE_FILE = ".imgtune/cache/asset-digests.json";

/** One hashed repository file: its digest, and the stat it was hashed at (the cache key). */
export interface AssetDigest {
  sha256: string;
  mtimeMs: number;
  size: number;
}

/** The repository files the join considers: under an asset folder, with an asset extension (tracked files, repo-relative). */
export function assetFilesOf(files: readonly string[]): string[] {
  return files.filter((f) => ASSET_FOLDERS.some((folder) => f.startsWith(folder)) && ASSET_EXTENSION.test(f));
}

/**
 * The sha256 of each asset file of the repository, by path. A file whose stat (mtime and size) matches the cache is not read
 * again. Files over MAX_ASSET_BYTES, unreadable files and files that vanished are left out.
 */
export async function repoDigestsOf(root: string, files: readonly string[]): Promise<Map<string, AssetDigest>> {
  const cacheFile = join(root, ASSET_CACHE_FILE);
  const cache = await readCache(cacheFile);
  const out = new Map<string, AssetDigest>();
  let changed = false;
  for (const path of assetFilesOf(files)) {
    let info;
    try {
      info = await stat(join(root, path));
    } catch {
      continue;
    }
    if (!info.isFile() || info.size > MAX_ASSET_BYTES) continue;
    const hit = cache.get(path);
    if (hit !== undefined && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
      out.set(path, hit);
      continue;
    }
    let body: Buffer;
    try {
      body = await readFile(join(root, path));
    } catch {
      continue;
    }
    const entry: AssetDigest = { sha256: createHash("sha256").update(body).digest("hex"), mtimeMs: info.mtimeMs, size: info.size };
    cache.set(path, entry);
    out.set(path, entry);
    changed = true;
  }
  if (changed) await writeCache(root, cacheFile, cache, files);
  return out;
}

/**
 * The repository files a page loaded, by the digests of its responses: each file whose sha256 is one of the page's digests.
 * Sorted, distinct.
 */
export function assetsOfDigests(digests: readonly string[], repo: ReadonlyMap<string, AssetDigest>): string[] {
  const wanted = new Set(digests);
  const out: string[] = [];
  for (const [path, entry] of repo) if (wanted.has(entry.sha256)) out.push(path);
  return out.sort();
}

/** The cache: path to its digest. A missing or unreadable cache is empty (it is rebuilt). */
async function readCache(file: string): Promise<Map<string, AssetDigest>> {
  const cache = new Map<string, AssetDigest>();
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as { version?: unknown; files?: Record<string, AssetDigest> };
    if (parsed.version !== 1 || parsed.files === null || typeof parsed.files !== "object") return cache;
    for (const [path, entry] of Object.entries(parsed.files)) {
      if (typeof entry?.sha256 === "string" && typeof entry.mtimeMs === "number" && typeof entry.size === "number") cache.set(path, entry);
    }
  } catch {
    // No cache yet, or an unreadable one: every file is hashed.
  }
  return cache;
}

/** Writes the cache: only the asset files of this repository (a file that left the repository leaves the cache). */
async function writeCache(root: string, file: string, cache: Map<string, AssetDigest>, files: readonly string[]): Promise<void> {
  const current = new Set(assetFilesOf(files));
  const out: Record<string, AssetDigest> = {};
  for (const [path, entry] of [...cache.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (current.has(path)) out[path] = entry;
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify({ version: 1, files: out }, null, 1)}\n`, { root });
}

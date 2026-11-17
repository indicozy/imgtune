// The dev-server index file (6.3): `.imgtune/index/<commit>.json`, one per commit that was indexed. It holds each scanned page's
// owner files, chunk files and asset files (repository paths), and the inverted map files: project file to the pages that load it.
// `auto` finds the index of a diff's base: the merge-base commit, or the nearest ancestor (at most 50 commits back) that has one.
// Pure apart from the file and git reads.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { promisify } from "node:util";
import { writeFileAtomic } from "../atomic.js";
import { safeText } from "../text.js";
import type { AssetDigest } from "./asset-join.js";
import { assetsOfDigests } from "./asset-join.js";
import type { PageIndex } from "./index-read.js";

const execFileAsync = promisify(execFile);

/** The index file's format version: a file of another version is refused. */
export const INDEX_VERSION = 1;
/** The folder of the index files, under the working directory the command runs in. */
export const INDEX_DIR = ".imgtune/index";
/** How many commits back `auto` looks for an index (the merge-base commit, then its ancestors). */
export const AUTO_MAX_COMMITS = 50;

/** One scanned page of the index. */
export interface IndexPage {
  owners: string[];
  chunks: string[];
  assets: string[];
  sources: { owners: boolean; chunkMaps: boolean };
}

/**
 * The whole index file. `files` is the inverted map: a project or repository file to the page URLs that load it. The keys are
 * repository paths. `root` is the app folder the keys were named under (repo-relative, "" for the repository); an index without it
 * was written before the root was recorded, and its keys are project-relative (see paths.ts indexInRepoBase).
 */
export interface ProjectIndex {
  version: typeof INDEX_VERSION;
  imgtune: string;
  commit: string;
  createdAt: string;
  root?: string;
  pages: Record<string, IndexPage>;
  files: Record<string, string[]>;
}

/** The page reads of a run, by page URL: what buildIndex needs (the repository's digests come from asset-join.ts). */
export type PageReads = PageIndex;

/** The repo-relative path of a commit's index file, under the given folder. */
export function indexFileOf(cwd: string, commit: string): string {
  return join(cwd, INDEX_DIR, `${commit}.json`);
}

/**
 * The index of one run: the pages with their assets (the repository files whose digest a page's responses had), and the
 * inverted map. The URL keys are sorted; the file lists are sorted and distinct.
 */
export function buildIndex(input: {
  commit: string;
  imgtune: string;
  createdAt: string;
  pages: ReadonlyMap<string, PageReads>;
  repo: ReadonlyMap<string, AssetDigest>;
  /**
   * The app's folder inside the repository ("" when the app is the repository): the owner and chunk files are project paths, and
   * the index keys them by repository path, the way the diff's changed files are named.
   */
  appDir?: string;
}): ProjectIndex {
  const pages: Record<string, IndexPage> = {};
  const files = new Map<string, Set<string>>();
  const add = (file: string, url: string) => {
    const set = files.get(file) ?? new Set<string>();
    set.add(url);
    files.set(file, set);
  };
  // A name climbing above the app folder (a module beside it) is normalised to its repository path; one above the repository is dropped.
  const inRepo = (file: string): string | undefined => {
    const joined = posix.normalize(input.appDir ? `${input.appDir}/${file}` : file);
    return joined === ".." || joined.startsWith("../") || joined.startsWith("/") ? undefined : joined;
  };
  const repoNames = (files: string[]): string[] => files.map(inRepo).filter((f): f is string => f !== undefined);
  for (const url of [...input.pages.keys()].sort()) {
    const read = input.pages.get(url) as PageReads;
    const assets = assetsOfDigests(read.digests, input.repo);
    const owners = repoNames(read.owners).sort();
    const chunks = repoNames(read.chunks).sort();
    pages[url] = { owners, chunks, assets, sources: { ...read.sources } };
    for (const file of [...owners, ...chunks, ...assets]) add(file, url);
  }
  const inverted: Record<string, string[]> = {};
  for (const file of [...files.keys()].sort()) inverted[file] = [...(files.get(file) ?? [])].sort();
  return { version: INDEX_VERSION, imgtune: input.imgtune, commit: input.commit, createdAt: input.createdAt, root: input.appDir ?? "", pages, files: inverted };
}

/** Writes an index file (atomically), creating its folder. */
export async function writeIndex(file: string, index: ProjectIndex, root: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFileAtomic(file, `${JSON.stringify(index, null, 1)}\n`, { root });
}

/** Reads an index file. Throws with the reason when it is not an index of this format version. */
export async function readIndex(file: string): Promise<ProjectIndex> {
  let parsed: Partial<ProjectIndex>;
  try {
    parsed = JSON.parse(await readFile(file, "utf8")) as Partial<ProjectIndex>;
  } catch {
    throw new Error(`index ${safeText(file)} is not JSON: rebuild it with imgtune index`);
  }
  if (parsed.version !== INDEX_VERSION) {
    throw new Error(`index ${safeText(file)} has version ${safeText(String(parsed.version))}; this imgtune reads version ${INDEX_VERSION}`);
  }
  if (parsed.pages === null || typeof parsed.pages !== "object" || parsed.files === null || typeof parsed.files !== "object") {
    throw new Error(`index ${safeText(file)} has no pages or files: rebuild it with imgtune index`);
  }
  return parsed as ProjectIndex;
}

/** The index's inverted map as a Map of sets (the shape pickPages takes). */
export function filesMapOf(index: ProjectIndex): Map<string, Set<string>> {
  return new Map(Object.entries(index.files).map(([file, urls]) => [file, new Set(urls)] as const));
}

/** The commit a repository's HEAD names. Throws when the folder is not a git repository. */
export async function headCommitOf(root: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root });
  return stdout.trim();
}

/** The commits from `from` back in history: `from` first, then its ancestors, at most AUTO_MAX_COMMITS more. */
async function historyOf(root: string, from: string): Promise<string[]> {
  const { stdout } = await execFileAsync("git", ["rev-list", "-n", String(AUTO_MAX_COMMITS + 1), from], { cwd: root });
  return stdout.split("\n").filter((line) => line !== "");
}

/** The merge-base of a ref and HEAD. Throws when there is none (or the ref does not name a commit). */
export async function mergeBaseOf(root: string, ref: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["merge-base", ref, "HEAD"], { cwd: root });
  const base = stdout.trim();
  if (base === "") throw new Error(`no common ancestor between ${safeText(ref, 100)} and HEAD`);
  return base;
}

/** The repo-relative files changed between two commits (a rename gives its new name). */
export async function filesChangedBetween(root: string, from: string, to: string): Promise<string[]> {
  const { stdout } = await execFileAsync("git", ["diff", "--name-only", "--no-renames", from, to], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return stdout.split("\n").filter((line) => line !== "");
}

/** The index `auto` finds for a base commit: the file, its commit, and how many commits back it is (0: the base itself). */
export interface AutoIndex {
  file: string;
  commit: string;
  distance: number;
}

/**
 * The index of the base commit, or of its nearest ancestor (in history order) that has one, at most AUTO_MAX_COMMITS back. Each
 * commit's file is looked for under cwd's INDEX_DIR first, then under the repository top's (an index written from the top level
 * is found from an app folder, and the other way round). Undefined when none is found.
 */
export async function findAutoIndex(root: string, cwd: string, base: string): Promise<AutoIndex | undefined> {
  const commits = await historyOf(root, base);
  for (let distance = 0; distance < commits.length; distance++) {
    for (const dir of cwd === root ? [root] : [cwd, root]) {
      const file = indexFileOf(dir, commits[distance]);
      if (existsSync(file)) return { file, commit: commits[distance], distance };
    }
  }
  return undefined;
}

// The dev-server index's writer (6.3): the index file of a run's pages, written by `imgtune index` and by a full check or audit with
// a bare --index. Each page's assets are joined with the repository's digests (asset-join.ts) and the file is written under the
// working directory (or --out-index). Shared by the commands, so check and audit do not import the index command.
import { dirname, resolve } from "node:path";
import type { PageResult } from "../remote.js";
import { safeText } from "../text.js";
import { IMGTUNE_VERSION } from "../version.js";
import { repoDigestsOf } from "./asset-join.js";
import { buildIndex, indexFileOf, writeIndex, type IndexPage, type PageReads } from "./index-file.js";
import { appDirOfCwd, inferAppDir } from "./paths.js";
import { trackedFiles } from "./run.js";

/**
 * Writes the index of a run's pages: the pages that were read with the index (PageResult.indexed), their assets joined with the
 * repository's digests, at .imgtune/index/<commit>.json under cwd (or outIndex). Undefined when no page carries an index. The
 * summary is the text the commands print; the unmatched pages are logged once each.
 */
export async function writeIndexOfPages(input: {
  cwd: string;
  root: string;
  commit: string;
  pages: PageResult[];
  outIndex?: string;
  /** The asset digests' cache file (default: under the repository root, as the diff check keeps it). `imgtune index` passes its folder's. */
  assetDigestsFile?: string;
  log: (message: string) => void;
}): Promise<{ file: string; summary: string } | undefined> {
  const pages = new Map<string, PageReads>();
  for (const page of input.pages) if (page.status === "ok" && page.indexed !== undefined) pages.set(page.url, page.indexed);
  if (pages.size === 0) return undefined;
  const tracked = await trackedFiles(input.root);
  const repo = await repoDigestsOf(input.root, tracked, input.assetDigestsFile);
  // The app folder the owner and chunk names are relative to: the cwd below the top, else the folder the names fit (a run from the
  // top level of a monorepo). The index records it, so a diff can map the names to the repository.
  let appDir = appDirOfCwd(input.root, input.cwd);
  if (appDir === "") appDir = inferAppDir([...pages.values()].flatMap((p) => [...p.owners, ...p.chunks]), new Set(tracked));
  const index = buildIndex({ commit: input.commit, imgtune: IMGTUNE_VERSION, createdAt: new Date().toISOString(), pages, repo, appDir });
  const file = input.outIndex !== undefined ? resolve(input.cwd, input.outIndex) : resolve(input.cwd, indexFileOf(".", input.commit));
  await writeIndex(file, index, dirname(file));
  const count = (pick: (p: IndexPage) => number) => Object.values(index.pages).reduce((n, p) => n + pick(p), 0);
  for (const [url, page] of Object.entries(index.pages)) {
    if (page.owners.length === 0 && !page.sources.chunkMaps) input.log(`index: ${safeText(url, 200)} has no owners and no chunk maps`);
  }
  const summary = [
    `imgtune index: ${pages.size} page(s) indexed at commit ${input.commit.slice(0, 12)}`,
    `  owner files ${count((p) => p.owners.length)}, chunk files ${count((p) => p.chunks.length)}, asset files ${count((p) => p.assets.length)}, ${Object.keys(index.files).length} file(s) in all`,
    `  wrote ${safeText(file, 300)}`,
  ].join("\n");
  return { file, summary: `${summary}\n` };
}

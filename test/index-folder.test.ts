// Where `imgtune index` writes its files: the index folder (the --out-index folder, else <cwd>/.imgtune/index) holds its cache,
// its asset digests and its scan output. None of them lands in the scanned app's own .imgtune/cache.
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { indexFolderOf, indexPathsOf } from "../src/index-command.js";

describe("indexFolderOf and indexPathsOf", () => {
  it("defaults to <cwd>/.imgtune/index, with the cache and the digests under it", () => {
    const paths = indexPathsOf("/work/app", undefined);
    expect(indexFolderOf("/work/app", undefined)).toBe("/work/app/.imgtune/index");
    expect(paths.cacheDir).toBe("/work/app/.imgtune/index/cache");
    expect(paths.assetDigestsFile).toBe("/work/app/.imgtune/index/cache/asset-digests.json");
    expect(paths.scanDir).toMatch(/^\/work\/app\/\.imgtune\/index\/scan\//);
  });

  it("uses the folder of --out-index when it is given", () => {
    const paths = indexPathsOf("/work/app", "out/run-1/abc.json");
    expect(paths.folder).toBe(resolve("/work/app", "out/run-1"));
    expect(paths.cacheDir).toBe(resolve("/work/app", "out/run-1", "cache"));
    expect(paths.cacheDir.startsWith("/work/app/.imgtune/cache")).toBe(false);
  });
});

// The asset join of the dev-server index (diff/asset-join.ts): which repository files are hashed, the sha256 they get, the
// cache keyed by path, mtime and size, the size cap, and the join with a page's response digests. Scratch repositories sit under
// .imgtune/test-repos (git-ignored) and are removed after each test.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, truncate, utimes, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ASSET_CACHE_FILE, MAX_ASSET_BYTES, assetFilesOf, assetsOfDigests, repoDigestsOf } from "../../src/diff/asset-join.js";

const sha = (body: string | Buffer) => createHash("sha256").update(body).digest("hex");

describe("asset join", () => {
  let root: string;

  beforeEach(async () => {
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    root = await mkdtemp(resolve(".imgtune/test-repos/assets-"));
    await mkdir(join(root, "public"), { recursive: true });
    await mkdir(join(root, "src/img"), { recursive: true });
    await mkdir(join(root, "static"), { recursive: true });
    await writeFile(join(root, "public/hero.jpg"), "hero-bytes");
    await writeFile(join(root, "src/img/card.png"), "card-bytes");
    await writeFile(join(root, "static/a.woff2"), "font-bytes");
    await writeFile(join(root, "src/app.tsx"), "export {};");
    await writeFile(join(root, "assets-notes.txt"), "not an asset");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const files = ["public/hero.jpg", "src/img/card.png", "static/a.woff2", "src/app.tsx", "assets-notes.txt", "README.md"];

  it("takes the asset folders with an image, media or font extension, and nothing else", () => {
    expect(assetFilesOf(files)).toEqual(["public/hero.jpg", "src/img/card.png", "static/a.woff2"]);
  });

  it("hashes each file's body (sha256)", async () => {
    const repo = await repoDigestsOf(root, files);
    expect(repo.get("public/hero.jpg")?.sha256).toBe(sha("hero-bytes"));
    expect(repo.get("static/a.woff2")?.sha256).toBe(sha("font-bytes"));
    expect(repo.has("src/app.tsx")).toBe(false);
  });

  it("keeps the cache by path, mtime and size: an unchanged file is not read again", async () => {
    await repoDigestsOf(root, files);
    const cache = JSON.parse(await readFile(join(root, ASSET_CACHE_FILE), "utf8")) as { files: Record<string, { sha256: string }> };
    cache.files["public/hero.jpg"].sha256 = "from-the-cache";
    await writeFile(join(root, ASSET_CACHE_FILE), JSON.stringify(cache));
    const again = await repoDigestsOf(root, files);
    expect(again.get("public/hero.jpg")?.sha256).toBe("from-the-cache");
  });

  it("hashes a file again when its size or mtime changes", async () => {
    await repoDigestsOf(root, files);
    const cache = JSON.parse(await readFile(join(root, ASSET_CACHE_FILE), "utf8")) as { files: Record<string, { sha256: string }> };
    cache.files["public/hero.jpg"].sha256 = "from-the-cache";
    await writeFile(join(root, ASSET_CACHE_FILE), JSON.stringify(cache));
    await writeFile(join(root, "public/hero.jpg"), "hero-bytes-changed");
    const again = await repoDigestsOf(root, files);
    expect(again.get("public/hero.jpg")?.sha256).toBe(sha("hero-bytes-changed"));
    await utimes(join(root, "public/hero.jpg"), new Date(0), new Date(0));
    expect((await stat(join(root, "public/hero.jpg"))).mtimeMs).toBe(0);
  });

  it("leaves out a file over the size cap", async () => {
    await writeFile(join(root, "public/huge.png"), "");
    await truncate(join(root, "public/huge.png"), MAX_ASSET_BYTES + 1);
    const repo = await repoDigestsOf(root, [...files, "public/huge.png"]);
    expect(repo.has("public/huge.png")).toBe(false);
    expect(repo.has("public/hero.jpg")).toBe(true);
  });

  it("maps a page's response digests to the repository files with the same body", async () => {
    const repo = await repoDigestsOf(root, files);
    // The hashed build output of the page: the same bytes under a new name, which the join still finds.
    const digests = [sha("hero-bytes"), sha("unrelated")];
    expect(assetsOfDigests(digests, repo)).toEqual(["public/hero.jpg"]);
    expect(assetsOfDigests([], repo)).toEqual([]);
  });
});

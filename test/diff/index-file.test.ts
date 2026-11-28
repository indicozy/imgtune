// The dev-server index file (diff/index-file.ts): the inverted map and the asset join of buildIndex, the read and write
// round trip with the version refusal, and the auto ancestor walk on a scratch git repository (under .imgtune/test-repos, which is
// git-ignored and removed after each test).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AssetDigest } from "../../src/diff/asset-join.js";
import { AUTO_MAX_COMMITS, buildIndex, filesMapOf, findAutoIndex, indexFileOf, readIndex, writeIndex, type PageReads } from "../../src/diff/index-file.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const READS = new Map<string, PageReads>([
  [
    "https://shop.test/b",
    { owners: ["components/Card.tsx"], chunks: ["app/globals.css"], digests: [sha("hero")], sources: { owners: true, chunkMaps: true } },
  ],
  [
    "https://shop.test/a",
    { owners: ["components/Card.tsx", "app/page.tsx"], chunks: [], digests: [], sources: { owners: true, chunkMaps: false } },
  ],
]);
const REPO = new Map<string, AssetDigest>([["public/hero.jpg", { sha256: sha("hero"), mtimeMs: 1, size: 4 }]]);

describe("buildIndex", () => {
  it("keeps the pages in URL order and joins the assets by digest", () => {
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "2026-11-15T00:00:00.000Z", pages: READS, repo: REPO });
    expect(Object.keys(index.pages)).toEqual(["https://shop.test/a", "https://shop.test/b"]);
    expect(index.pages["https://shop.test/b"]).toEqual({
      owners: ["components/Card.tsx"],
      chunks: ["app/globals.css"],
      assets: ["public/hero.jpg"],
      sources: { owners: true, chunkMaps: true },
    });
    expect(index.version).toBe(1);
  });

  it("inverts the pages into files, with each file's pages sorted and distinct", () => {
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "x", pages: READS, repo: REPO });
    expect(index.files["components/Card.tsx"]).toEqual(["https://shop.test/a", "https://shop.test/b"]);
    expect(index.files["app/page.tsx"]).toEqual(["https://shop.test/a"]);
    expect(index.files["public/hero.jpg"]).toEqual(["https://shop.test/b"]);
    expect(Object.keys(index.files)).toEqual([...Object.keys(index.files)].sort());
  });

  it("prefixes the app's owner and chunk files with the app folder inside the repository", () => {
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "x", pages: READS, repo: REPO, appDir: "web/shop" });
    expect(index.pages["https://shop.test/b"].owners).toEqual(["web/shop/components/Card.tsx"]);
    expect(index.pages["https://shop.test/b"].assets).toEqual(["public/hero.jpg"]);
    expect(index.files["web/shop/components/Card.tsx"]).toHaveLength(2);
  });

  it("names a file above the app folder by its repository path, and drops one above the repository", () => {
    const pages = new Map<string, PageReads>([["https://shop.test/a", { owners: [], chunks: ["../packages/ui/x.tsx", "../../outside.tsx"], digests: [], sources: { owners: false, chunkMaps: true } }]]);
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "x", pages, repo: new Map(), appDir: "app" });
    expect(index.pages["https://shop.test/a"].chunks).toEqual(["packages/ui/x.tsx"]);
    expect(index.files["packages/ui/x.tsx"]).toEqual(["https://shop.test/a"]);
    expect(index.files["outside.tsx"]).toBeUndefined();
  });

  it("gives the diff's lookup the file sets it needs", () => {
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "x", pages: READS, repo: REPO });
    expect([...(filesMapOf(index).get("components/Card.tsx") ?? [])]).toEqual(["https://shop.test/a", "https://shop.test/b"]);
  });
});

describe("index file read and write", () => {
  let dir: string;

  beforeEach(async () => {
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    dir = await mkdtemp(resolve(".imgtune/test-repos/index-file-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("writes the file and reads it back unchanged", async () => {
    const index = buildIndex({ commit: "c1", imgtune: "0.3.0", createdAt: "x", pages: READS, repo: REPO });
    const file = join(dir, "nested", "c1.json");
    await writeIndex(file, index, dir);
    expect(await readIndex(file)).toEqual(index);
    expect(JSON.parse(await readFile(file, "utf8")).version).toBe(1);
  });

  it("refuses a file of another index version, and one that is not JSON, with the reason", async () => {
    await writeFile(join(dir, "v2.json"), JSON.stringify({ version: 2, pages: {}, files: {} }));
    await expect(readIndex(join(dir, "v2.json"))).rejects.toThrow("version 2; this imgtune reads version 1");
    await writeFile(join(dir, "bad.json"), "not json");
    await expect(readIndex(join(dir, "bad.json"))).rejects.toThrow("is not JSON");
  });
});

describe("findAutoIndex", () => {
  let repo: string;

  /** A git repository with `count` empty commits; returns the commits, oldest first. */
  function commitsIn(dir: string, count: number): string[] {
    const git = (args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: dir, encoding: "utf8" }).trim();
    git(["init", "-q", "-b", "main"]);
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      git(["commit", "-q", "--allow-empty", "-m", `c${i}`]);
      out.push(git(["rev-parse", "HEAD"]));
    }
    return out;
  }

  beforeEach(async () => {
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    repo = await mkdtemp(resolve(".imgtune/test-repos/auto-"));
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  async function indexAt(commit: string): Promise<void> {
    const file = indexFileOf(repo, commit);
    await writeIndex(file, buildIndex({ commit, imgtune: "0.3.0", createdAt: "x", pages: new Map(), repo: new Map() }), repo);
  }

  it("takes the index of the base commit itself", async () => {
    const commits = commitsIn(repo, 3);
    await indexAt(commits[2]);
    const found = await findAutoIndex(repo, repo, commits[2]);
    expect(found).toEqual({ file: indexFileOf(repo, commits[2]), commit: commits[2], distance: 0 });
  });

  it("takes the nearest ancestor that has an index", async () => {
    const commits = commitsIn(repo, 4);
    await indexAt(commits[0]);
    await indexAt(commits[2]);
    const found = await findAutoIndex(repo, repo, commits[3]);
    expect(found?.commit).toBe(commits[2]);
    expect(found?.distance).toBe(1);
  });

  it("finds nothing when no commit within the limit has an index", async () => {
    const commits = commitsIn(repo, AUTO_MAX_COMMITS + 3);
    await indexAt(commits[0]);
    expect(await findAutoIndex(repo, repo, commits[commits.length - 1])).toBeUndefined();
  });

  it("finds nothing in a repository with no index", async () => {
    const commits = commitsIn(repo, 2);
    expect(await findAutoIndex(repo, repo, commits[1])).toBeUndefined();
  });
});

// The dev-server index in a diff run (6.3, diff/run.ts diffIndexOf and planDiff): the flags of check and audit (a bare --index writes,
// --index <file|auto> reads), the explicit and automatic reads, the files changed since the index's commit, and the page the index
// picks. The repositories are scratch git repositories under .imgtune/test-repos, removed after each test.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCheckFlags } from "../../src/check.js";
import { newDiffOptions } from "../../src/diff/flags.js";
import { buildIndex, indexFileOf, writeIndex, type PageReads } from "../../src/diff/index-file.js";
import { diffIndexOf, planDiff } from "../../src/diff/run.js";

describe("check flags for the index", () => {
  it("a bare --index on a full run writes the index", () => {
    const args = parseCheckFlags(["https://shop.test/", "--index"]);
    expect(args.writeIndex).toBe(true);
    expect(args.diff).toBeUndefined();
    expect(args.target).toBe("https://shop.test/");
  });

  it("a bare --index before the URL is still the flag, and the URL is the target", () => {
    const args = parseCheckFlags(["--index", "https://shop.test/"]);
    expect(args.writeIndex).toBe(true);
    expect(args.target).toBe("https://shop.test/");
  });

  it("--index auto or --index <file>.json reads the index of a diff run", () => {
    expect(parseCheckFlags(["https://shop.test/", "--since", "main", "--index", "auto"]).diff?.index).toBe("auto");
    expect(parseCheckFlags(["https://shop.test/", "--changed-files", "-", "--index=out/base.json"]).diff?.index).toBe("out/base.json");
    expect(parseCheckFlags(["https://shop.test/", "--since", "main", "--index", "auto"]).writeIndex).toBeUndefined();
  });

  it("refuses an index file without a diff, and a bare --index on a diff run", () => {
    expect(() => parseCheckFlags(["https://shop.test/", "--index", "base.json"])).toThrow("needs --since or --changed-files");
    expect(() => parseCheckFlags(["https://shop.test/", "--since", "main", "--index"])).toThrow("a bare --index writes the index of a full run");
  });
});

describe("the index of a diff run", () => {
  let repo: string;
  const log: string[] = [];
  const logger = (message: string) => log.push(message);
  const git = (args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, encoding: "utf8" }).trim();
  const CARD = "https://shop.test/x";

  /** Writes files, commits them, and returns the new commit. */
  async function commit(files: Record<string, string>, message: string): Promise<string> {
    for (const [path, body] of Object.entries(files)) {
      await mkdir(dirname(join(repo, path)), { recursive: true });
      await writeFile(join(repo, path), body);
      git(["add", path]);
    }
    git(["commit", "-q", "-m", message]);
    return git(["rev-parse", "HEAD"]);
  }

  async function indexOf(commitSha: string, reads: Record<string, PageReads>): Promise<void> {
    const pages = new Map(Object.entries(reads));
    await writeIndex(indexFileOf(repo, commitSha), buildIndex({ commit: commitSha, imgtune: "0.3.0", createdAt: "x", pages, repo: new Map() }), repo);
  }

  beforeEach(async () => {
    log.length = 0;
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    repo = await mkdtemp(resolve(".imgtune/test-repos/diff-index-"));
    git(["init", "-q", "-b", "main"]);
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("reads an explicit index file and logs it", async () => {
    const c = await commit({ "components/Card.tsx": "a" }, "base");
    await indexOf(c, { [CARD]: { owners: ["components/Card.tsx"], chunks: [], digests: [], sources: { owners: true, chunkMaps: false } } });
    const file = indexFileOf(repo, c);
    const out = await diffIndexOf({ root: repo, cwd: repo, option: file, since: null, log: logger });
    expect(out.index?.commit).toBe(c);
    expect(out.extra).toEqual([]);
    expect(log.some((line) => line.startsWith(`index: ${file}`))).toBe(true);
  });

  it("takes the index of the base commit with --since, and the page it names is picked with its reason", async () => {
    const base = await commit({ "components/Card.tsx": "v1", "app/x/page.tsx": "export default function P() { return null }" }, "base");
    await indexOf(base, { [CARD]: { owners: ["components/Card.tsx"], chunks: [], digests: [], sources: { owners: true, chunkMaps: false } } });
    const head = await commit({ "components/Card.tsx": "v2" }, "change the card");
    const plan = await planDiff({
      cwd: repo,
      options: { ...newDiffOptions(), since: base },
      urls: [CARD],
      agent: [],
      samplePerPattern: 3,
      log: logger,
      env: { CI: "true" },
    });
    expect(head).not.toBe(base);
    expect(plan.index).toEqual({ file: indexFileOf(repo, base), commit: base, distance: 0 });
    expect(plan.pick.pages.map((p) => p.url)).toContain(CARD);
    expect(plan.pick.pages.find((p) => p.url === CARD)?.reasons).toContain("indexed file components/Card.tsx");
    expect(log.some((line) => line.includes("index:") && line.includes(base.slice(0, 12)))).toBe(true);
  });

  it("walks to an ancestor's index and adds the files changed since it to the diff", async () => {
    const old = await commit({ "components/Card.tsx": "v1", "components/Other.tsx": "o1" }, "old");
    await indexOf(old, { [CARD]: { owners: ["components/Card.tsx"], chunks: [], digests: [], sources: { owners: true, chunkMaps: false } } });
    const base = await commit({ "components/Other.tsx": "o2" }, "base changes Other");
    const plan = await planDiff({
      cwd: repo,
      options: { ...newDiffOptions(), since: base },
      urls: [CARD],
      agent: [],
      samplePerPattern: 3,
      log: logger,
      env: { CI: "true" },
    });
    expect(plan.index).toEqual({ file: indexFileOf(repo, old), commit: old, distance: 1 });
    expect(plan.changed.map((c) => c.path)).toContain("components/Other.tsx");
    expect(log.some((line) => line.includes("1 file(s) changed between the index and the base"))).toBe(true);
    expect(log.some((line) => line.includes("1 commit(s) before the base"))).toBe(true);
  });

  it("logs no index when none is found, and names the reason for --changed-files", async () => {
    const base = await commit({ "components/Card.tsx": "v1" }, "base");
    const plan = await planDiff({ cwd: repo, options: { ...newDiffOptions(), since: base }, urls: [CARD], agent: [], samplePerPattern: 3, log: logger, env: { CI: "true" } });
    expect(plan.index).toBeUndefined();
    expect(log.some((line) => line.startsWith("no index: none at the base"))).toBe(true);
    const none = await diffIndexOf({ root: repo, cwd: repo, option: "auto", since: null, log: logger });
    expect(none.index).toBeUndefined();
    expect(log.some((line) => line.startsWith("no index: --changed-files names no base commit"))).toBe(true);
  });

  it("logs each page that has no owners and no chunk maps, once", async () => {
    const base = await commit({ "components/Card.tsx": "v1" }, "base");
    await indexOf(base, {
      [CARD]: { owners: [], chunks: [], digests: [], sources: { owners: false, chunkMaps: false } },
      "https://shop.test/y": { owners: ["components/Card.tsx"], chunks: [], digests: [], sources: { owners: true, chunkMaps: false } },
    });
    await diffIndexOf({ root: repo, cwd: repo, option: "auto", since: base, log: logger });
    const flagged = log.filter((line) => line.includes("has no owners and no chunk maps"));
    expect(flagged).toEqual([`index: ${CARD} has no owners and no chunk maps`]);
  });
});

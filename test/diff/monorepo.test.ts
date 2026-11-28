// The diff check in a monorepo: the app is a sub-folder (docs/) of the git repository. The dev-server index names the app's files
// relative to the app folder, the change from git names them relative to the repository, and the route map and the import graph
// need the app's own paths. Each case below runs the pick from the repository top and from the app folder, with a current index
// (the root recorded), a legacy one (no root, keys relative to the app), and with --changed-files in each of its forms.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newDiffOptions } from "../../src/diff/flags.js";
import { buildIndex, indexFileOf, writeIndex, type PageReads } from "../../src/diff/index-file.js";
import { planDiff } from "../../src/diff/run.js";

const HOME = "https://shop.test/";
const BLOCKS = "https://shop.test/blocks";
const CARDS = "https://shop.test/cards";
const URLS = [HOME, CARDS, BLOCKS];
const GITHUB_LINK = "components/github-link.tsx";

/** The monorepo fixture: a Next app in docs/ (routes under app/), and a package outside it. */
const BASE_FILES: Record<string, string> = {
  "docs/package.json": '{"name":"docs"}\n',
  "docs/app/page.tsx": 'import GithubLink from "../components/github-link";\nexport default function Page() { return <GithubLink />; }\n',
  "docs/app/cards/page.tsx": "export default function Cards() { return <div />; }\n",
  "docs/app/blocks/page.tsx": 'import GithubLink from "../../components/github-link";\nexport default function Blocks() { return <GithubLink />; }\n',
  "docs/components/github-link.tsx": "export default function GithubLink() { return <a href=\"#\">link</a>; }\n",
  "packages/shared/util.ts": "export const util = 1;\n",
  "README.md": "# repo\n",
};

describe("the diff check in a monorepo app folder (docs/)", () => {
  let repo: string;
  let log: string[] = [];
  const logger = (message: string) => log.push(message);
  const git = (args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: repo, encoding: "utf8" }).trim();
  const app = (sub: string) => resolve(repo, sub);

  async function commit(files: Record<string, string>, message: string): Promise<string> {
    for (const [path, body] of Object.entries(files)) {
      await mkdir(dirname(join(repo, path)), { recursive: true });
      await writeFile(join(repo, path), body);
      git(["add", path]);
    }
    git(["commit", "-q", "-m", message]);
    return git(["rev-parse", "HEAD"]);
  }

  /** The app's pages as the dev server indexed them: owners relative to docs/. */
  const APP_OWNERS: Record<string, string[]> = {
    [HOME]: ["app/page.tsx", GITHUB_LINK],
    [CARDS]: ["app/cards/page.tsx"],
    [BLOCKS]: ["app/blocks/page.tsx", GITHUB_LINK],
  };

  /** A current index: written by buildIndex with the app folder, so its keys and root are the repo's. */
  async function currentIndex(commitSha: string, appDir: string, dir: string): Promise<string> {
    const pages = new Map<string, PageReads>(
      Object.entries(APP_OWNERS).map(([url, owners]) => [url, { owners, chunks: [], digests: [], sources: { owners: true, chunkMaps: false } }]),
    );
    const file = indexFileOf(dir, commitSha);
    await writeIndex(file, buildIndex({ commit: commitSha, imgtune: "0.4.0", createdAt: "x", pages, repo: new Map(), appDir }), dir);
    return file;
  }

  /** A legacy index, as release builds before the root was recorded wrote it: owners relative to the app folder, no root field. */
  async function legacyIndex(commitSha: string): Promise<void> {
    const files: Record<string, string[]> = {};
    for (const [url, owners] of Object.entries(APP_OWNERS)) for (const f of owners) (files[f] ??= []).push(url);
    for (const list of Object.values(files)) list.sort();
    const index = {
      version: 1,
      imgtune: "0.3.0",
      commit: commitSha,
      createdAt: "x",
      pages: Object.fromEntries(
        Object.entries(APP_OWNERS).map(([url, owners]) => [url, { owners: [...owners].sort(), chunks: [], assets: [], sources: { owners: true, chunkMaps: false } }]),
      ),
      files,
    };
    const file = indexFileOf(repo, commitSha);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(index));
  }

  async function pickFor(cwd: string, options: Parameters<typeof planDiff>[0]["options"]) {
    return planDiff({ cwd, options, urls: URLS, agent: [], samplePerPattern: 3, log: logger, env: { CI: "true" } });
  }

  beforeEach(async () => {
    log = [];
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    repo = await mkdtemp(resolve(".imgtune/test-repos/diff-mono-"));
    git(["init", "-q", "-b", "main"]);
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  /** The base commit (the fixture, indexed by the caller) and a head commit that changes the shared component. */
  async function changeComponent(): Promise<{ base: string; head: string }> {
    const base = await commit(BASE_FILES, "base");
    const head = await commit({ "docs/components/github-link.tsx": "export default function GithubLink() { return <a href=\"#\">changed</a>; }\n" }, "change the link");
    return { base, head };
  }

  it("maps a repo-relative --since change through a current index (root recorded), read from the top level", async () => {
    const { base } = await changeComponent();
    await currentIndex(base, "docs", repo);
    const fromTop = await pickFor(repo, { ...newDiffOptions(), since: base });
    expect(fromTop.appDir).toBe("docs");
    expect(fromTop.pick.pages.map((p) => p.url)).toEqual([HOME, BLOCKS]);
    expect(fromTop.pick.pages.find((p) => p.url === HOME)?.reasons).toContain(`indexed file docs/${GITHUB_LINK}`);
  });

  it("maps a change through a legacy index (no root recorded, keys relative to the app folder) read from the top level", async () => {
    const { base } = await changeComponent();
    await legacyIndex(base);
    const plan = await pickFor(repo, { ...newDiffOptions(), since: base });
    expect(plan.appDir).toBe("docs");
    expect(plan.pick.pages.map((p) => p.url)).toEqual([HOME, BLOCKS]);
    expect(plan.changed.map((c) => c.path)).toContain(`docs/${GITHUB_LINK}`);
    expect(log.some((line) => line === "app folder: docs")).toBe(true);
  });

  it("walks to the index under the app folder from the app folder (auto), with the same pages", async () => {
    const { base } = await changeComponent();
    const file = await currentIndex(base, "docs", app("docs"));
    const plan = await pickFor(app("docs"), { ...newDiffOptions(), since: base, index: "auto" });
    expect(plan.index).toEqual({ file, commit: base, distance: 0 });
    expect(plan.appDir).toBe("docs");
    expect(plan.pick.pages.map((p) => p.url)).toEqual([HOME, BLOCKS]);
  });

  it("maps the same pages with --changed-files as a repo-relative path list, an app-relative path list, and a unified diff", async () => {
    const { base, head } = await changeComponent();
    await currentIndex(base, "docs", repo);
    const indexFile = indexFileOf(repo, base);
    const diffText = execFileSync("git", ["diff", "--no-color", "--no-ext-diff", "--unified=0", base, head], { cwd: repo, encoding: "utf8" });
    const lists: Record<string, string> = {
      "repo.txt": `docs/${GITHUB_LINK}\n`,
      "app.txt": `${GITHUB_LINK}\n`,
      "diff.txt": diffText,
    };
    await mkdir(join(repo, ".imgtune"), { recursive: true });
    for (const [name, text] of Object.entries(lists)) {
      await writeFile(join(repo, ".imgtune", name), text);
      const plan = await pickFor(repo, { ...newDiffOptions(), changedFiles: join(repo, ".imgtune", name), index: indexFile });
      expect(plan.appDir, name).toBe("docs");
      expect(plan.pick.pages.map((p) => p.url), name).toEqual([HOME, BLOCKS]);
    }
  });

  it("maps a route file of the app to its URL from the app folder (the route map reads the app's own paths), with no index", async () => {
    const base = await commit(BASE_FILES, "base");
    await commit({ "docs/app/cards/page.tsx": "export default function Cards() { return <p />; }\n" }, "change cards");
    const plan = await pickFor(app("docs"), { ...newDiffOptions(), since: base });
    expect(plan.appDir).toBe("docs");
    expect(plan.pick.pages.map((p) => p.url)).toEqual([CARDS]);
    expect(plan.pick.unmapped).toEqual([]);
  });

  it("maps an import of the app's component to the pages that import it, from the app folder, with no index", async () => {
    const { base } = await changeComponent();
    const plan = await pickFor(app("docs"), { ...newDiffOptions(), since: base });
    expect(plan.pick.pages.map((p) => p.url)).toEqual([HOME, BLOCKS]);
    expect(plan.pick.pages.find((p) => p.url === HOME)?.reasons.join(" ")).toContain("app/page.tsx");
  });

  it("names a changed file outside the app folder as unmapped (outside the app), and still maps the app's own route change", async () => {
    const base = await commit(BASE_FILES, "base");
    await commit({ "packages/shared/util.ts": "export const util = 2;\n", "docs/app/cards/page.tsx": "export default function Cards() { return <p />; }\n" }, "two changes");
    await currentIndex(base, "docs", repo);
    const plan = await pickFor(repo, { ...newDiffOptions(), since: base });
    expect(plan.pick.unmapped).toEqual([{ file: "packages/shared/util.ts", why: "outside the app folder" }]);
    expect(plan.pick.pages.map((p) => p.url)).toEqual([CARDS]);
  });
});

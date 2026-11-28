// The file list of a diff check (run.ts): a local run adds the untracked, non-ignored files to the tracked ones; CI=true does not.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { planDiff, trackedFiles } from "../../src/diff/run.js";
import { newDiffOptions, setDiffFlag } from "../../src/diff/flags.js";

const run = promisify(execFile);

describe("the file list includes untracked files in a local run", () => {
  const root = join(new URL("../..", import.meta.url).pathname, ".imgtune", "test-repos");
  let repo: string;

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    repo = await mkdtemp(join(root, "untracked-"));
    await mkdir(join(repo, "components"), { recursive: true });
    await writeFile(join(repo, "components", "Card.tsx"), "export default () => null;");
    await writeFile(join(repo, ".gitignore"), "ignored/\n");
    await writeFile(join(repo, "changed.txt"), "components/Card.tsx\n");
    const git = (...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
    await git("init", "-q", "-b", "main");
    await git("add", "-A");
    await git("commit", "-q", "-m", "base");
    // Untracked: a new component (kept), and a file under an ignored folder (dropped).
    await mkdir(join(repo, "components", "new"), { recursive: true });
    await writeFile(join(repo, "components", "new", "Fresh.tsx"), "export default () => null;");
    await mkdir(join(repo, "ignored"), { recursive: true });
    await writeFile(join(repo, "ignored", "Secret.tsx"), "export default () => null;");
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it("lists the untracked, non-ignored files when asked, and only tracked files otherwise", async () => {
    expect(await trackedFiles(repo)).toEqual([".gitignore", "changed.txt", "components/Card.tsx"]);
    expect(await trackedFiles(repo, true)).toEqual([".gitignore", "changed.txt", "components/Card.tsx", "components/new/Fresh.tsx"]);
  });

  it("uses the untracked files in the graph of a local run, and not in CI", async () => {
    const options = newDiffOptions();
    setDiffFlag(options, "--changed-files", "changed.txt");
    const local = await planDiff({ cwd: repo, options, urls: [], agent: [], samplePerPattern: 3, log: () => {}, env: {} });
    expect(local.files).toContain("components/new/Fresh.tsx");
    expect(local.files).not.toContain("ignored/Secret.tsx");
    const ci = await planDiff({ cwd: repo, options, urls: [], agent: [], samplePerPattern: 3, log: () => {}, env: { CI: "true" } });
    expect(ci.files).not.toContain("components/new/Fresh.tsx");
  });
});

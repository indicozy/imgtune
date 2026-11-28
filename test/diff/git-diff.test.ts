// The change of a branch as changed files and head-side line ranges (git-diff.ts): the unified-diff parser on fixed text, and
// changedFromGit on a throwaway repository under the worktree's ignored .imgtune folder.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { changedFromGit, parseChangedInput, parseUnifiedDiff } from "../../src/diff/git-diff.js";

const run = promisify(execFile);

describe("parseUnifiedDiff", () => {
  it("reads a modified file: its added lines as one head-side range, merged across hunks", () => {
    const text = [
      "diff --git a/src/a.tsx b/src/a.tsx",
      "index 1111111..2222222 100644",
      "--- a/src/a.tsx",
      "+++ b/src/a.tsx",
      "@@ -2 +2,2 @@ function x",
      "-old",
      "+new",
      "+extra",
      "@@ -9,0 +11 @@",
      "+eleven",
      "@@ -20 +21 @@",
      "-gone",
      "+here",
    ].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([
      { path: "src/a.tsx", status: "modified", binary: false, ranges: [{ start: 2, end: 3 }, { start: 11, end: 11 }, { start: 21, end: 21 }] },
    ]);
  });

  it("merges adjacent added lines from separate hunks into one range", () => {
    const text = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1,2 @@", "-x", "+x1", "+x2", "@@ -5,0 +7,2 @@", "+y1", "+y2"].join("\n");
    expect(parseUnifiedDiff(text)[0].ranges).toEqual([{ start: 1, end: 2 }, { start: 7, end: 8 }]);
  });

  it("reads a new file as added, with its whole length as the range", () => {
    const text = ["diff --git a/src/new.tsx b/src/new.tsx", "new file mode 100644", "index 0000000..3333333", "--- /dev/null", "+++ b/src/new.tsx", "@@ -0,0 +1,3 @@", "+a", "+b", "+c"].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([{ path: "src/new.tsx", status: "added", binary: false, ranges: [{ start: 1, end: 3 }] }]);
  });

  it("reads a deleted file as deleted under its old path, with no ranges", () => {
    const text = ["diff --git a/src/old.tsx b/src/old.tsx", "deleted file mode 100644", "index 4444444..0000000", "--- a/src/old.tsx", "+++ /dev/null", "@@ -1,2 +0,0 @@", "-a", "-b"].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([{ path: "src/old.tsx", status: "deleted", binary: false, ranges: [] }]);
  });

  it("follows a rename under the new path, with the old path kept", () => {
    const text = [
      "diff --git a/old/a.tsx b/new/a.tsx",
      "similarity index 90%",
      "rename from old/a.tsx",
      "rename to new/a.tsx",
      "index 5555555..6666666 100644",
      "--- a/old/a.tsx",
      "+++ b/new/a.tsx",
      "@@ -3 +3 @@",
      "-a",
      "+b",
    ].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([
      { path: "new/a.tsx", oldPath: "old/a.tsx", status: "renamed", binary: false, ranges: [{ start: 3, end: 3 }] },
    ]);
  });

  it("reads a pure rename, which has no hunks, as renamed with no ranges", () => {
    const text = ["diff --git a/x.ts b/y.ts", "similarity index 100%", "rename from x.ts", "rename to y.ts"].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([{ path: "y.ts", oldPath: "x.ts", status: "renamed", binary: false, ranges: [] }]);
  });

  it("reads a binary file as binary with no ranges, both for 'Binary files differ' and 'GIT binary patch'", () => {
    const text = [
      "diff --git a/img/hero.png b/img/hero.png",
      "index 7777777..8888888 100644",
      "Binary files a/img/hero.png and b/img/hero.png differ",
      "diff --git a/img/b.webp b/img/b.webp",
      "index 9999999..aaaaaaa 100644",
      "GIT binary patch",
      "literal 10",
      "zcmXx",
    ].join("\n");
    expect(parseUnifiedDiff(text)).toEqual([
      { path: "img/hero.png", status: "modified", binary: true, ranges: [] },
      { path: "img/b.webp", status: "modified", binary: true, ranges: [] },
    ]);
  });

  it("does not count '\\ No newline at end of file' markers as lines", () => {
    const text = ["diff --git a/a.css b/a.css", "--- a/a.css", "+++ b/a.css", "@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+b", "\\ No newline at end of file", "@@ -4 +4,2 @@", "+c", "\\ No newline at end of file", "+d"].join("\n");
    expect(parseUnifiedDiff(text)[0].ranges).toEqual([{ start: 1, end: 1 }, { start: 4, end: 5 }]);
  });

  it("reads CRLF diffs the same as LF diffs", () => {
    const lf = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1,2 @@", "-a", "+b", "+c", "\\ No newline at end of file"];
    expect(parseUnifiedDiff(lf.join("\r\n") + "\r\n")).toEqual(parseUnifiedDiff(lf.join("\n")));
    expect(parseUnifiedDiff(lf.join("\r\n"))[0].ranges).toEqual([{ start: 1, end: 2 }]);
  });

  it("reads paths with spaces, quoted and unquoted, and octal-escaped UTF-8 names", () => {
    const quoted = ["diff --git \"a/my file.tsx\" \"b/my file.tsx\"", "--- \"a/my file.tsx\"", "+++ \"b/my file.tsx\"", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(parseUnifiedDiff(quoted)[0].path).toBe("my file.tsx");
    const unquoted = ["diff --git a/my file.tsx b/my file.tsx", "--- a/my file.tsx\t", "+++ b/my file.tsx\t", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(parseUnifiedDiff(unquoted)[0].path).toBe("my file.tsx");
    const unquotedNoMarker = ["diff --git a/my file.tsx b/my file.tsx", "new file mode 100644", "--- /dev/null", "+++ b/my file.tsx", "@@ -0,0 +1 @@", "+a"].join("\n");
    expect(parseUnifiedDiff(unquotedNoMarker)[0].path).toBe("my file.tsx");
    const octal = ["diff --git \"a/caf\\303\\251.tsx\" \"b/caf\\303\\251.tsx\"", "--- \"a/caf\\303\\251.tsx\"", "+++ \"b/caf\\303\\251.tsx\"", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(parseUnifiedDiff(octal)[0].path).toBe("café.tsx");
    const escapes = ["diff --git \"a/tab\\tq\\\"x.ts\" \"b/tab\\tq\\\"x.ts\"", "--- \"a/tab\\tq\\\"x.ts\"", "+++ \"b/tab\\tq\\\"x.ts\"", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(parseUnifiedDiff(escapes)[0].path).toBe('tab\tq"x.ts');
  });

  it("counts hunk lines by the header, so content that starts with '+++' or '---' is not a header", () => {
    const text = ["diff --git a/a.md b/a.md", "--- a/a.md", "+++ b/a.md", "@@ -1,2 +1,2 @@", "--- not a header", "-second", "+++ still content", "+plain", "@@ -10 +11 @@", "-x", "+y"].join("\n");
    const [file] = parseUnifiedDiff(text);
    expect(file.path).toBe("a.md");
    expect(file.ranges).toEqual([{ start: 1, end: 2 }, { start: 11, end: 11 }]);
  });

  it("returns one entry per file, in diff order, and nothing for empty input", () => {
    const text = [
      "diff --git a/b.ts b/b.ts",
      "--- a/b.ts",
      "+++ b/b.ts",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -4 +4 @@",
      "-a",
      "+b",
    ].join("\n");
    expect(parseUnifiedDiff(text).map((f) => f.path)).toEqual(["b.ts", "a.ts"]);
    expect(parseUnifiedDiff("")).toEqual([]);
  });
});

describe("parseChangedInput", () => {
  it("uses the unified-diff parser when the text is a diff", () => {
    const text = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
    expect(parseChangedInput(text)).toEqual([{ path: "a.ts", status: "modified", binary: false, ranges: [{ start: 1, end: 1 }] }]);
  });

  it("reads a newline-separated path list as modified files with the whole file changed", () => {
    const text = "src/a.tsx\r\n\n  ./public/logo.svg \nsrc/a.tsx\n";
    expect(parseChangedInput(text)).toEqual([
      { path: "src/a.tsx", status: "modified", binary: false, ranges: [{ start: 1, end: Infinity }] },
      { path: "public/logo.svg", status: "modified", binary: false, ranges: [{ start: 1, end: Infinity }] },
    ]);
  });

  it("keeps the binary flag on a renamed or deleted binary file", () => {
    const renamed = ["diff --git a/a.png b/b.png", "similarity index 90%", "rename from a.png", "rename to b.png", "index 1..2 100644", "Binary files a/a.png and b/b.png differ"].join("\n");
    expect(parseUnifiedDiff(renamed)).toEqual([{ path: "b.png", oldPath: "a.png", status: "renamed", binary: true, ranges: [] }]);
    const deleted = ["diff --git a/x.webp b/x.webp", "deleted file mode 100644", "index 1..0", "Binary files a/x.webp and /dev/null differ"].join("\n");
    expect(parseUnifiedDiff(deleted)).toEqual([{ path: "x.webp", status: "deleted", binary: true, ranges: [] }]);
  });
});

describe("changedFromGit", () => {
  const worktree = new URL("../..", import.meta.url).pathname;
  const root = join(worktree, ".imgtune", "test-repos");
  let repo: string;
  let plain: string;
  let savedCeiling: string | undefined;

  const git = (...args: string[]) => run("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
  const write = async (path: string, text: string) => {
    await mkdir(join(repo, path, ".."), { recursive: true });
    await writeFile(join(repo, path), text);
  };

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, "git-"));
    repo = dir;
    plain = join(dir, "plain");
    await mkdir(plain);
    // The plain folder sits inside the worktree's own repository, so git discovery must stop at its parent.
    savedCeiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = dir;
    await git("init", "-q", "-b", "main");
    await write("src/a.tsx", "one\ntwo\nthree\n");
    await write("src/gone.tsx", "x\n");
    await write("src/move.tsx", "m1\nm2\n");
    await git("add", "-A");
    await git("commit", "-q", "-m", "base");
    await git("checkout", "-q", "-b", "feature");
    await write("src/a.tsx", "one\nTWO\nthree\nfour\n");
    await git("rm", "-q", "src/gone.tsx");
    await git("mv", "src/move.tsx", "src/moved.tsx");
    await write("src/new.tsx", "n\n");
    await git("add", "-A");
    await git("commit", "-q", "-m", "feature");
    await write("src/a.tsx", "one\nTWO\nthree\nfour\nfive\n");
    await writeFile(join(repo, "src/uncommitted.tsx"), "u\n");
  });

  afterAll(async () => {
    if (savedCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = savedCeiling;
    await rm(repo, { recursive: true, force: true });
  });

  it("diffs the branch against the merge-base, with renames followed and deletions listed", async () => {
    const files = await changedFromGit(repo, "main", { includeUncommitted: false });
    const byPath = (x: { path: string }, y: { path: string }) => x.path.localeCompare(y.path);
    expect([...files].sort(byPath)).toEqual(
      [
        { path: "src/a.tsx", status: "modified", binary: false, ranges: [{ start: 2, end: 2 }, { start: 4, end: 4 }] },
        { path: "src/moved.tsx", oldPath: "src/move.tsx", status: "renamed", binary: false, ranges: [] },
        { path: "src/gone.tsx", status: "deleted", binary: false, ranges: [] },
        { path: "src/new.tsx", status: "added", binary: false, ranges: [{ start: 1, end: 1 }] },
      ].sort(byPath),
    );
  });

  it("adds the uncommitted edits to tracked files only when asked", async () => {
    const withUncommitted = await changedFromGit(repo, "main", { includeUncommitted: true });
    const a = withUncommitted.find((f) => f.path === "src/a.tsx");
    expect(a?.ranges).toEqual([{ start: 2, end: 2 }, { start: 4, end: 5 }]);
    expect(withUncommitted.some((f) => f.path === "src/uncommitted.tsx")).toBe(false);
  });

  it("names an unknown ref in the error", async () => {
    await expect(changedFromGit(repo, "no-such-ref", { includeUncommitted: false })).rejects.toThrow(/no-such-ref/);
  });

  it("refuses a ref that starts with a dash, so it cannot be read as an option", async () => {
    await expect(changedFromGit(repo, "--output=x", { includeUncommitted: false })).rejects.toThrow(/Invalid git ref/);
  });

  it("says so when the folder is not a git repository", async () => {
    await expect(changedFromGit(plain, "main", { includeUncommitted: false })).rejects.toThrow(/not a git repository/);
  });
});

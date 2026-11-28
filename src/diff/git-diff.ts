// The change as the diff check reads it: which files changed on the head side, and which head lines were added or changed
// in each. Two sources feed one shape (ChangedFile): a unified diff (git's own output, or a file a CI job wrote), and a plain
// path list (every line of those files counts as changed). changedFromGit runs git with execFile (no shell) and reads the
// result. Paths are relative to the repository root, as git prints them. Renames are followed: a moved file is one
// "renamed" entry, not a deletion plus an addition. Pure functions over text, except changedFromGit.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safeText } from "../text.js";

const execFileAsync = promisify(execFile);

/** One file of the change. Ranges are head-side 1-based inclusive line numbers that were added or changed. */
export interface ChangedFile {
  /** The head-side path (the new name for a rename, the old name for a deletion). */
  path: string;
  /** The old path, for a rename only. */
  oldPath?: string;
  status: "added" | "modified" | "deleted" | "renamed";
  /** A binary file has no text lines: its ranges are empty, and its change is judged by its path. */
  binary: boolean;
  /** Head-side line ranges, sorted and merged; [] for deleted and binary files. A path list gives [{start:1,end:Infinity}]. */
  ranges: { start: number; end: number }[];
}

/** A file being read: its names and the lines of its hunks, before the result is built. */
interface Draft {
  oldPath?: string;
  newPath?: string;
  renameFrom?: string;
  renameTo?: string;
  status: ChangedFile["status"];
  binary: boolean;
  added: number[];
}

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const DIFF_HEADER = "diff --git ";
const C_ESCAPES: Record<string, number> = { n: 0x0a, t: 0x09, r: 0x0d, b: 0x08, f: 0x0c, v: 0x0b, a: 0x07, '"': 0x22, "\\": 0x5c };

/**
 * A C-quoted path token as git writes it (`"a/caf\303\251.tsx"`), starting at the opening quote. Octal escapes are bytes of
 * UTF-8, so they are decoded together. Returns the decoded text and the index just past the closing quote.
 */
function readQuoted(text: string, start: number): { value: string; end: number } | undefined {
  const bytes: number[] = [];
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') return { value: Buffer.from(bytes).toString("utf8"), end: i + 1 };
    if (ch === "\\") {
      const octal = /^[0-7]{3}/.exec(text.slice(i + 1, i + 4));
      if (octal) {
        bytes.push(parseInt(octal[0], 8));
        i += 4;
        continue;
      }
      const next = text[i + 1] ?? "";
      bytes.push(C_ESCAPES[next] ?? next.charCodeAt(0));
      i += 2;
      continue;
    }
    bytes.push(...Buffer.from(ch, "utf8"));
    i += 1;
  }
  return undefined;
}

/** The path of a `---`/`+++` line or a rename line: quoted or plain, with the a/ or b/ prefix and git's trailing tab removed. */
function pathToken(raw: string): string {
  let text = raw;
  if (text.startsWith('"')) text = readQuoted(text, 0)?.value ?? text;
  else text = text.replace(/\t$/, "");
  return text.replace(/^[ab]\//, "");
}

/**
 * The two names of a `diff --git` line. A quoted name is read as a quoted token. A plain line has no quotes, so when the
 * names contain spaces the split point is ambiguous; the split where both names are equal is taken (a file that was not
 * renamed), else the first " b/".
 */
function headerPaths(rest: string): { oldPath: string; newPath: string } | undefined {
  if (rest.startsWith('"')) {
    const first = readQuoted(rest, 0);
    if (!first) return undefined;
    const tail = rest.slice(first.end).trimStart();
    const second = tail.startsWith('"') ? readQuoted(tail, 0)?.value : tail;
    if (second === undefined) return undefined;
    return { oldPath: first.value.replace(/^[ab]\//, ""), newPath: second.replace(/^[ab]\//, "") };
  }
  const splits: number[] = [];
  for (let at = rest.indexOf(" b/"); at !== -1; at = rest.indexOf(" b/", at + 1)) splits.push(at);
  if (splits.length === 0) return undefined;
  const pairs = splits.map((at) => ({ oldPath: rest.slice(0, at).replace(/^a\//, ""), newPath: rest.slice(at + 3) }));
  return pairs.find((p) => p.oldPath === p.newPath) ?? pairs[0];
}

/** Merges sorted line numbers into contiguous ranges. */
function rangesOf(lines: number[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n <= last.end + 1) last.end = Math.max(last.end, n);
    else out.push({ start: n, end: n });
  }
  return out;
}

/** The finished entry for a draft: the head path, the old path for a rename, and the ranges. */
function finish(draft: Draft, header: { oldPath: string; newPath: string }): ChangedFile {
  const oldName = draft.oldPath ?? header.oldPath;
  const newName = draft.newPath ?? header.newPath;
  if (draft.status === "renamed") {
    return { path: draft.renameTo ?? newName, oldPath: draft.renameFrom ?? oldName, status: "renamed", binary: draft.binary, ranges: rangesOf(draft.added) };
  }
  if (draft.status === "deleted") return { path: oldName, status: "deleted", binary: draft.binary, ranges: [] };
  if (draft.binary) return { path: newName, status: draft.status, binary: true, ranges: [] };
  return { path: newName, status: draft.status, binary: false, ranges: rangesOf(draft.added) };
}

/**
 * The files of a `git diff` (or any unified diff) with their head-side added or changed lines. A hunk is read by its header
 * counts, so a content line that begins with `---` or `+++` is not taken for a header, and `\ No newline at end of file`
 * lines are skipped. Works on CRLF text. A rename with no content change has no hunks and no ranges.
 */
export function parseUnifiedDiff(text: string): ChangedFile[] {
  const out: ChangedFile[] = [];
  let draft: Draft | undefined;
  let header: { oldPath: string; newPath: string } = { oldPath: "", newPath: "" };
  let oldLeft = 0;
  let newLeft = 0;
  let headLine = 0;
  const close = () => {
    if (draft) out.push(finish(draft, header));
  };
  for (const raw of text.split(/\r?\n/)) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith("\\")) continue;
      const c = raw[0];
      if (c === "+" && newLeft > 0) {
        draft!.added.push(headLine);
        headLine += 1;
        newLeft -= 1;
      } else if (c === "-" && oldLeft > 0) {
        oldLeft -= 1;
      } else {
        oldLeft -= 1;
        newLeft -= 1;
        headLine += 1;
      }
      continue;
    }
    if (raw.startsWith(DIFF_HEADER)) {
      close();
      const paths = headerPaths(raw.slice(DIFF_HEADER.length));
      header = paths ?? { oldPath: "", newPath: "" };
      draft = { status: "modified", binary: false, added: [] };
    } else if (!draft) {
      continue;
    } else if (raw.startsWith("new file mode")) {
      draft.status = "added";
    } else if (raw.startsWith("deleted file mode")) {
      draft.status = "deleted";
    } else if (raw.startsWith("rename from ")) {
      draft.renameFrom = pathToken(raw.slice("rename from ".length));
      draft.status = "renamed";
    } else if (raw.startsWith("rename to ")) {
      draft.renameTo = pathToken(raw.slice("rename to ".length));
      draft.status = "renamed";
    } else if (raw.startsWith("Binary files ") || raw.startsWith("GIT binary patch")) {
      draft.binary = true;
    } else if (raw.startsWith("--- ")) {
      const name = raw.slice(4);
      if (name !== "/dev/null") draft.oldPath = pathToken(name);
    } else if (raw.startsWith("+++ ")) {
      const name = raw.slice(4);
      if (name !== "/dev/null") draft.newPath = pathToken(name);
    } else {
      const hunk = HUNK_HEADER.exec(raw);
      if (hunk) {
        oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
        newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
        headLine = Number(hunk[2]);
      }
    }
  }
  close();
  return out;
}

/**
 * The change given as either a unified diff or a path list. A text with a `diff --git` header or a hunk header is a diff;
 * anything else is read as newline-separated paths, each a modified file whose every line counts as changed.
 */
export function parseChangedInput(text: string): ChangedFile[] {
  if (/^diff --git /m.test(text) || /^@@ -\d/m.test(text)) return parseUnifiedDiff(text);
  const seen = new Set<string>();
  const out: ChangedFile[] = [];
  for (const line of text.split(/\r?\n/)) {
    const path = line.trim().replace(/^\.\//, "");
    if (path === "" || seen.has(path)) continue;
    seen.add(path);
    out.push({ path, status: "modified", binary: false, ranges: [{ start: 1, end: Infinity }] });
  }
  return out;
}

/** Git's own messages that mean the ref does not name a commit. */
const UNKNOWN_REF = /Not a valid|unknown revision|bad revision|ambiguous argument/i;

/** Runs git in cwd with no shell. A failure becomes an error with the reason in plain words. */
async function git(cwd: string, args: string[], describe: () => string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      env: { ...process.env, LC_ALL: "C" },
      maxBuffer: 256 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? "");
    if (/not a git repository/i.test(stderr)) throw new Error(`${safeText(cwd)} is not a git repository`);
    if (UNKNOWN_REF.test(stderr)) throw new Error(`cannot resolve ${describe()}: unknown ref`);
    throw new Error(`git ${args[0]} failed in ${safeText(cwd)}: ${safeText(stderr.trim() || String(error))}`);
  }
}

/**
 * The change of the current branch against a ref: the merge-base of ref and HEAD, diffed to HEAD, or to the working tree
 * when includeUncommitted is set (tracked files only; untracked files are not in git's diff). Paths come from the
 * repository root. The ref is validated first, so it cannot be read as a git option.
 */
export async function changedFromGit(cwd: string, ref: string, opts: { includeUncommitted: boolean }): Promise<ChangedFile[]> {
  if (ref.trim() === "" || ref.startsWith("-")) throw new Error(`Invalid git ref: ${safeText(ref)}`);
  const describeRef = () => `"${safeText(ref)}"`;
  const base = (await git(cwd, ["merge-base", ref, "HEAD"], describeRef)).trim();
  if (base === "") throw new Error(`no common ancestor between ${describeRef()} and HEAD`);
  const args = ["diff", "-M", "--no-color", "--no-ext-diff", "--unified=0", "--src-prefix=a/", "--dst-prefix=b/", base];
  if (!opts.includeUncommitted) args.push("HEAD");
  return parseUnifiedDiff(await git(cwd, args, describeRef));
}

// The diff flags of `check`, `audit` and `pages`: --since, --changed-files, --base-scan, --base-url, --max-pages,
// --fail-on-added and --diff-ignore. This module reads each value and checks how the flags combine; the run itself is in
// run.ts. It also reads a URL list that carries a reason after `#` (--urls-from for a diff run). Pure functions.
import { parseRange } from "../remote.js";
import { safeText } from "../text.js";

/** The flags of a diff check, as given. Undefined fields were not given. */
export interface DiffOptions {
  /** --since: a git ref; the change is the merge-base of the ref and HEAD, to HEAD (and the working tree unless CI). */
  since?: string;
  /** --changed-files: a unified diff or a path list, or "-" for standard input. */
  changedFiles?: string;
  /** --base-scan: an earlier check or audit folder, read for the base results. */
  baseScan?: string;
  /** --base-url: the base deploy's origin; the picked pages are scanned there. */
  baseUrl?: string;
  /** --max-pages: the most pages picked (1 to 500). Undefined: the default of 30. */
  maxPages?: number;
  /** --fail-on-added: exit 3 when the added and grew bytes per view, summed over the pages, are above this many KB. */
  failOnAdded?: number;
  /** --diff-ignore: extra ignore globs, added to the default list. */
  diffIgnore: string[];
  /**
   * --index <file|auto>: the dev-server index the pick reads (6.3). `auto` (the default of a --since run) takes the base's index, or
   * its nearest ancestor's. Undefined: not given (auto applies).
   */
  index?: string;
  /** --keep-drift: keep the drift-prone resource changes as added, grew or fixed (see drift.ts). Default off. */
  keepDrift?: boolean;
}

/** The diff flags, each with its value (the flags that take one). */
export const DIFF_FLAGS: readonly string[] = ["--since", "--changed-files", "--base-scan", "--base-url", "--max-pages", "--fail-on-added", "--diff-ignore"];

/** The usage text of the diff flags, for the help of check, audit and pages. */
export const DIFF_USAGE =
  "[--since <ref> | --changed-files <file|->] [--base-scan <dir> | --base-url <url>] [--max-pages N] [--fail-on-added KB] [--diff-ignore <glob,...>] [--keep-drift]";

export function newDiffOptions(): DiffOptions {
  return { diffIgnore: [] };
}

/** The value of a non-empty text flag, or a clear error. */
function textValue(flag: string, value: string): string {
  if (value.trim() === "") throw new Error(`${flag} needs a value`);
  return value;
}

/** The base deploy's origin, from any http(s) URL given. */
function originValue(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`--base-url needs a URL, not ${safeText(value)}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`--base-url needs an http or https URL, not ${safeText(value)}`);
  return url.origin;
}

/** A size in KB: a non-negative number. */
export function kbValue(flag: string, value: string): number {
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error(`${flag} needs a number of KB, not ${safeText(value)}`);
  return Number(value);
}

/** Sets one diff flag from its value. Throws with the message the CLI prints. */
export function setDiffFlag(options: DiffOptions, flag: string, value: string): void {
  if (flag === "--since") options.since = textValue(flag, value);
  else if (flag === "--changed-files") options.changedFiles = textValue(flag, value);
  else if (flag === "--base-scan") options.baseScan = textValue(flag, value);
  else if (flag === "--base-url") options.baseUrl = originValue(value);
  else if (flag === "--max-pages") options.maxPages = parseRange(flag, value, 1, 500);
  else if (flag === "--fail-on-added") options.failOnAdded = kbValue(flag, value);
  else if (flag === "--diff-ignore") options.diffIgnore.push(...value.split(",").map((g) => g.trim()).filter((g) => g !== ""));
  else throw new Error(`unknown diff flag ${safeText(flag)}`);
}

/** Whether any diff flag was given. */
export function hasDiffFlags(options: DiffOptions): boolean {
  return (
    options.since !== undefined ||
    options.changedFiles !== undefined ||
    options.baseScan !== undefined ||
    options.baseUrl !== undefined ||
    options.maxPages !== undefined ||
    options.failOnAdded !== undefined ||
    options.index !== undefined ||
    options.keepDrift === true ||
    options.diffIgnore.length > 0
  );
}

/** How the diff flags combine. Throws with the message the CLI prints. */
export function checkDiffOptions(options: DiffOptions): void {
  if (options.since !== undefined && options.changedFiles !== undefined) throw new Error("--since and --changed-files cannot be used together");
  if (options.baseScan !== undefined && options.baseUrl !== undefined) throw new Error("--base-scan and --base-url cannot be used together");
  if (options.index !== undefined && options.since === undefined && options.changedFiles === undefined) {
    throw new Error("--index <file|auto> needs --since or --changed-files (a full run writes its index with a bare --index)");
  }
  if (!hasDiffFlags(options)) return;
  if (options.since === undefined && options.changedFiles === undefined) {
    throw new Error("--base-scan, --base-url, --max-pages, --fail-on-added, --diff-ignore and --keep-drift need --since or --changed-files");
  }
}

/** A URL list entry: the URL and the reason its line gave after `#` (undefined when the line had none). */
export interface AgentUrl {
  url: string;
  why?: string;
}

/**
 * The URLs of a text list with the reason of each: `url  # why`. The same rules as parseUrlList (one per line, http(s)
 * only, blank lines skipped, duplicates kept once in order); the text after `#` is the reason, trimmed.
 */
export function parseAgentUrlList(text: string): AgentUrl[] {
  const out: AgentUrl[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const hash = raw.indexOf("#");
    const body = (hash === -1 ? raw : raw.slice(0, hash)).trim();
    if (body === "") return;
    const why = hash === -1 ? "" : raw.slice(hash + 1).trim();
    let url: URL;
    try {
      url = new URL(body);
    } catch {
      throw new Error(`line ${i + 1} of the URL list is not a URL`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`line ${i + 1} of the URL list is not http or https`);
    if (seen.has(url.toString())) return;
    seen.add(url.toString());
    out.push(why === "" ? { url: url.toString() } : { url: url.toString(), why: safeText(why, 200) });
  });
  return out;
}

/** The reason an agent-listed URL carries in the pick: `agent: <why>`, or `agent` when its line gave none. */
export function agentReason(entry: AgentUrl): string {
  return entry.why === undefined ? "agent" : `agent: ${entry.why}`;
}

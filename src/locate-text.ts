// The source-text fallback of `scan --locate-only`. Where the dev build gives no project file and line (Astro, Django and
// Wagtail templates, a Vue page with no owner data, an imported asset on a bundler), a flagged image is searched for in the
// project's own sources by its URL, by the name of the asset its bundler built, or by the Wagtail rendition it asks for. A
// result is kept only when exactly one line matches once the element's owner files (Vue's component chain, read on the dev
// page) and its alt text narrow the candidates. The walk and the reads are bounded: a walk cut short by a cap proves nothing,
// so it locates nothing. A text match is labelled as one: the line is the place the URL or asset is written, which is not
// always the element's markup.

import { readFile, readdir, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import type { ImageRecord } from "./images.js";

/** Bounds of the text search: files listed, bytes read, one file's size, and the whole search's time. */
export const TEXT_LIMITS = { files: 20_000, bytes: 96 * 1024 * 1024, fileBytes: 2 * 1024 * 1024, ms: 15_000, postings: 6_000_000 } as const;

/** Folders that hold no project source: dependencies, build and framework output, caches, virtual environments, version control. */
const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", "out", "_site", "storybook-static", "staticfiles", "coverage", "vendor", "__pycache__", "venv",
  "target",
]);
/** Dot-folders are skipped by default (.git, .next, .astro, .svelte-kit, .output, .docusaurus, ...), except these: a VitePress theme lives in .vitepress. */
const DOT_DIRS_KEPT = new Set([".vitepress"]);
/** Output folders inside a kept dot-folder. */
const SKIP_PATHS = new Set([".vitepress/cache", ".vitepress/dist"]);

/** The file names a text search reads as source: scripts, the component formats, the server templates of the Python, PHP and Ruby stacks. */
const SOURCE_NAME = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|njk|twig|liquid|erb|php|hbs|ejs|jinja2?|j2|py)$/i;
/**
 * Data and style files: searched and counted toward ambiguity, so a URL that also sits in a markdown page or a JSON file makes a
 * code hit ambiguous, but never returned as the locate (a locate names a source line that renders the image).
 */
const DATA_NAME = /\.(?:mdx?|json|ya?ml|css|scss|sass|less)$/i;
/** A test, story, fixture or mock file: a hit there is a text match, never the image's render site. */
const TEST_PATH = /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures?)\/|\.(?:test|spec|stories)\.[^/]+$/;
/** A line that is a comment (a commented-out render site is not one). */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|<!--|\{#|#(?!\[)|\{\{!--)/;
/** Whether a file is data (counted, never returned). */
export const isDataFile = (file: string): boolean => DATA_NAME.test(file);
/** Control characters and backslashes: never in a project path a result names. */
const UNSAFE_PATH = /[\u0000-\u001f\u007f\\]/;
const ASSET_EXT = "(?:png|jpe?g|webp|avif|gif|svg)";

/** A bundler's built name of an image: Astro (`/_astro/name.HASH.ext`), Vite (`/assets/name-HASH.ext`), Next (`/_next/static/media/name.HASH.ext`). */
const BUILT_ASSETS: readonly RegExp[] = [
  /^\/_astro\/(.+?)\.[A-Za-z0-9_-]{8}(?:_[A-Za-z0-9_-]+)?\.(?:avif|webp|png|jpe?g|gif|svg)$/i,
  /^\/_next\/static\/media\/(.+?)\.[0-9a-f]{8,}\.(?:png|jpe?g|webp|avif|gif|svg)$/i,
];
/**
 * Vite's built name (`/assets/name-HASH.ext`). Vite also serves a plain static file from /assets/, so the hash is taken only
 * when it looks like one (see looksHashed): `logo-inverted.png` is a file name, not `logo` with hash `inverted`.
 */
const VITE_ASSET = /^\/assets\/(.+?)-([A-Za-z0-9_-]{8})\.(?:png|jpe?g|webp|avif|gif|svg)$/;
/** A bundler hash has a digit, or both cases; a word of lowercase letters is a name. */
export const looksHashed = (hash: string): boolean => /\d/.test(hash) || (/[A-Z]/.test(hash) && /[a-z]/.test(hash));
/** A Wagtail rendition filter: fill-WxH[-cN], fit/min/max-WxH, width-N, height-N. */
const RENDITION = /^(?:fill|fit|min|max)-\d+x\d+(?:-c\d+)?$|^(?:width|height)-\d+$/;
/** A line that names an image element: an <img>, <Image>, <picture>, <source>, <video>, a srcset, or a server template image tag. */
const IMAGE_ON_LINE = /<(?:img|Image|picture|source|video)(?=[\s/>]|$)|\bsrc[sS]et\s*[={]|\{%\s*(?:picture|image)\b|\{\{\s*(?:picture|image)\b/;
/** An import or a require: its line names a module, so its file name is not the render site. */
const IMPORT_LINE = /^\s*import\b|\brequire\s*\(/;
/** The binding an import or a require gives a module. */
const BINDING = /(?:^\s*import\s+(?:type\s+)?|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\s*(?:from\b|=\s*require\s*\()/;

/** One way to find an image in the sources, most specific first. */
export type TextKey = { kind: "url"; needle: string } | { kind: "asset"; base: string } | { kind: "rendition"; token: string };

/** The keys to search for an image URL, most specific first. Empty when the URL is not an http(s) one. */
export function textKeysOf(src: string, pageUrl: string, depth = 0): TextKey[] {
  let url: URL;
  let page: URL;
  try {
    url = new URL(src, pageUrl);
    page = new URL(pageUrl);
  } catch {
    return [];
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return [];
  // next/image: the file it resizes is the url parameter (one level; a nested proxy is not followed).
  if (url.pathname === "/_next/image" && depth === 0) {
    const inner = url.searchParams.get("url");
    return inner ? textKeysOf(inner, pageUrl, 1) : [];
  }
  for (const re of BUILT_ASSETS) {
    const m = re.exec(url.pathname);
    if (m && !m[1].includes("/") && m[1] !== "") return [{ kind: "asset", base: m[1] }];
  }
  const keys: TextKey[] = [];
  const origin = url.origin === page.origin ? "" : url.origin;
  const needle = `${origin}${url.pathname}`;
  if (url.pathname.length > 1 && needle.length >= 8) keys.push({ kind: "url", needle });
  // A Vite /assets/ file: its URL first; the asset name only when the suffix really is a hash.
  const vite = VITE_ASSET.exec(url.pathname);
  if (vite !== null && !vite[1].includes("/") && vite[1] !== "" && looksHashed(vite[2])) keys.push({ kind: "asset", base: vite[1] });
  if (url.pathname.startsWith("/media/images/")) {
    const token = (url.pathname.split("/").pop() ?? "").split(".").find((s) => RENDITION.test(s));
    if (token !== undefined) keys.push({ kind: "rendition", token });
  }
  return keys;
}

/** A project-relative path a text result may carry: relative, no parent segment, a source name, and plain characters. */
export function textSourcePath(path: string): string | undefined {
  if (path.length === 0 || path.length > 256 || path.startsWith("/") || path.includes("\\")) return undefined;
  if (path.split("/").some((s) => s === "..")) return undefined;
  if (UNSAFE_PATH.test(path) || !SOURCE_NAME.test(path)) return undefined;
  return path;
}

/** The source files under `root`, relative and sorted, and whether the walk was complete (no cap or time limit cut it). */
export async function listSourceTexts(root: string, deadline: number): Promise<{ files: string[]; complete: boolean; stopped?: string }> {
  const files: string[] = [];
  let complete = true;
  let stopped: string | undefined;
  const walk = async (dir: string, rel: string): Promise<void> => {
    if (!complete) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => undefined);
    if (entries === undefined) {
      if (rel !== "") complete = false;
      return;
    }
    for (const entry of entries) {
      if (Date.now() > deadline || files.length >= TEXT_LIMITS.files) {
        complete = false;
        stopped ??= files.length >= TEXT_LIMITS.files ? `the file-count cap of ${TEXT_LIMITS.files} files` : "the time limit";
        return;
      }
      const full = join(dir, entry.name);
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        const skipDot = entry.name.startsWith(".") && !DOT_DIRS_KEPT.has(entry.name);
        if (!SKIP_DIRS.has(entry.name) && !skipDot && !SKIP_PATHS.has(path)) await walk(full, path);
      } else if (entry.isFile() && (SOURCE_NAME.test(entry.name) || DATA_NAME.test(entry.name))) {
        files.push(path);
      }
    }
  };
  await walk(root, "");
  return { files: files.sort(), complete, ...(stopped !== undefined ? { stopped } : {}) };
}

/** The lines of each listed file, read within the byte budget and the deadline. Any file that could not be read fully is a cut. */
export async function readSourceLines(
  root: string,
  files: string[],
  deadline: number,
): Promise<{ lines: Map<string, string[]>; complete: boolean; stopped?: string; skipped: string[] }> {
  const lines = new Map<string, string[]>();
  const skipped: string[] = [];
  let bytes = 0;
  for (const file of files) {
    if (Date.now() > deadline) return { lines, complete: false, stopped: "the time limit", skipped };
    const path = join(root, ...file.split("/"));
    let info;
    try {
      info = await stat(path);
    } catch {
      return { lines, complete: false, stopped: `${file} could not be read`, skipped };
    }
    if (!info.isFile()) continue;
    // A file over the size cap is skipped and named (a generated bundle, say), not a cut: the rest is still searched.
    if (info.size > TEXT_LIMITS.fileBytes) {
      skipped.push(file);
      continue;
    }
    if (bytes + info.size > TEXT_LIMITS.bytes) return { lines, complete: false, stopped: `the byte cap of ${TEXT_LIMITS.bytes} bytes`, skipped };
    bytes += info.size;
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch {
      return { lines, complete: false, stopped: `${file} could not be read`, skipped };
    }
    lines.set(file, text.split("\n"));
  }
  return { lines, complete: true, skipped };
}

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A line's variants with its one-level brace groups expanded (`fill-{a,b}` gives `fill-a` and `fill-b`), bounded. */
export function expandBraces(text: string, depth = 0): string[] {
  const m = /\{([^{}]*,[^{}]*)\}/.exec(text);
  if (!m || depth > 3) return [text];
  const out: string[] = [];
  for (const alt of m[1].split(",")) {
    out.push(...expandBraces(text.slice(0, m.index) + alt + text.slice(m.index + m[0].length), depth + 1));
    if (out.length >= 64) break;
  }
  return out.slice(0, 64);
}

/** A candidate line: the file, its 0-based line, and what matched it (the basis the result states). */
interface Candidate {
  file: string;
  index: number;
  basis: string;
}

/**
 * The project's lines, indexed once per run: each line's file, index and text, a map from each token (a run of letters, digits,
 * `_` and `-`, at least four characters) to the rows that hold it, and the rows that may hold a rendition.
 */
interface Corpus {
  lines: Map<string, string[]>;
  rowFile: string[];
  rowIndex: number[];
  rowText: string[];
  postings: Map<string, number[]>;
  rendition: number[];
}

const TOKEN_RUN = /[A-Za-z0-9_-]{4,}/g;
/** A row that may hold a Wagtail rendition: a fill-/width- style prefix, or a brace group that expands to one. */
const RENDITION_HINT = /(?:fill|fit|min|max|width|height)-|\{/;

const tokensOf = (text: string): string[] => text.match(TOKEN_RUN) ?? [];

/** Indexes every line. The stop reason is set (and no corpus) when the index passes its cap or the deadline. */
function buildCorpus(lines: Map<string, string[]>, deadline: number): { corpus?: Corpus; stopped?: string } {
  const corpus: Corpus = { lines, rowFile: [], rowIndex: [], rowText: [], postings: new Map(), rendition: [] };
  let entries = 0;
  for (const [file, rows] of lines) {
    for (let i = 0; i < rows.length; i++) {
      const id = corpus.rowText.length;
      const row = rows[i];
      corpus.rowFile.push(file);
      corpus.rowIndex.push(i);
      corpus.rowText.push(row);
      if (RENDITION_HINT.test(row)) corpus.rendition.push(id);
      for (const match of row.matchAll(TOKEN_RUN)) {
        const list = corpus.postings.get(match[0]);
        if (list === undefined) {
          corpus.postings.set(match[0], [id]);
          entries++;
        } else if (list[list.length - 1] !== id) {
          list.push(id);
          entries++;
        }
      }
      if (entries > TEXT_LIMITS.postings) return { stopped: `the token index passed its cap of ${TEXT_LIMITS.postings} entries` };
      if ((id & 1023) === 0 && Date.now() > deadline) return { stopped: "the time limit" };
    }
  }
  return { corpus };
}

/**
 * The rows a needle can match. Every token of a needle (at least four characters) is a whole token of any row that matches it
 * (the boundaries of a URL or an asset name are not token characters), so a token no row holds means no match, and the rows of
 * the rarest token are the only ones to check. Undefined when the needle has no such token: every row is then checked.
 */
function rowsFor(tokens: string[], corpus: Corpus): number[] | undefined {
  let best: number[] | undefined;
  for (const token of tokens) {
    const list = corpus.postings.get(token);
    if (list === undefined) return [];
    if (best === undefined || list.length < best.length) best = list;
  }
  return best;
}

/** Every line that a key matches, before any narrowing, and whether the deadline ran out while matching. */
function candidatesOf(key: TextKey, corpus: Corpus, deadline: number): { candidates: Candidate[]; timedOut: boolean } {
  const out: Candidate[] = [];
  let timedOut = false;
  let steps = 0;
  const everyRow = (ids: number[] | undefined, visit: (id: number) => void): void => {
    const count = ids ? ids.length : corpus.rowText.length;
    for (let k = 0; k < count && !timedOut; k++) {
      if ((++steps & 1023) === 0 && Date.now() > deadline) {
        timedOut = true;
        return;
      }
      visit(ids ? ids[k] : k);
    }
  };
  if (key.kind === "url") {
    // A boundary either side: /images/hero.jpg is not the tail of /blog/images/hero.jpg, nor a longer file name.
    const exact = new RegExp(`(?<![\\w\\-./])${escapeRe(key.needle)}(?![\\w\\-])`);
    everyRow(rowsFor(tokensOf(key.needle), corpus), (id) => {
      const row = corpus.rowText[id];
      if (row.includes(key.needle) && exact.test(row)) out.push({ file: corpus.rowFile[id], index: corpus.rowIndex[id], basis: "its URL is written on this line" });
    });
    return { candidates: out, timedOut };
  }
  if (key.kind === "rendition") {
    const token = new RegExp(`(?<![\\w-])${escapeRe(key.token)}(?![\\w-])`);
    const prefix = `${key.token.split("-")[0]}-`;
    everyRow(corpus.rendition, (id) => {
      const row = corpus.rowText[id];
      if (!row.includes(prefix)) return;
      if (token.test(row) || (row.includes("{") && expandBraces(row).some((v) => token.test(v)))) {
        out.push({ file: corpus.rowFile[id], index: corpus.rowIndex[id], basis: `its rendition ${key.token} is written on this line` });
      }
    });
    return { candidates: out, timedOut };
  }
  // An asset: the file named by its base (any served format). An import binds it to a name; the render site is a line of the
  // importing file that uses the name. A line that names the file itself (a prop or a list entry) is a candidate too.
  const named = new RegExp(`(?:^|[\\/'"\`(=\\s])${escapeRe(key.base)}\\.${ASSET_EXT}(?![\\w-])`);
  const identsByFile = new Map<string, Set<string>>();
  everyRow(rowsFor(tokensOf(key.base), corpus), (id) => {
    const row = corpus.rowText[id];
    if (!named.test(row)) return;
    const file = corpus.rowFile[id];
    if (IMPORT_LINE.test(row)) {
      const bound = BINDING.exec(row);
      if (bound) identsByFile.set(file, (identsByFile.get(file) ?? new Set<string>()).add(bound[1]));
      return;
    }
    out.push({ file, index: corpus.rowIndex[id], basis: `the file name ${key.base} is written on this line` });
  });
  for (const [file, idents] of identsByFile) {
    if (timedOut) break;
    const regs = [...idents].map((ident) => ({ ident, re: new RegExp(`\\b${escapeRe(ident)}\\b`) }));
    (corpus.lines.get(file) ?? []).forEach((row, index) => {
      if (IMPORT_LINE.test(row) || named.test(row)) return;
      for (const { ident, re } of regs) {
        if (re.test(row)) {
          out.push({ file, index, basis: `the asset ${key.base}, imported as ${ident}, is used on this line` });
          return;
        }
      }
    });
  }
  return { candidates: out, timedOut };
}

/** The narrowing of the candidates: the element's owner files, then its alt text. Undefined when no single line is left. */
function narrow(candidates: Candidate[], lines: Map<string, string[]>, owners: Set<string> | undefined, alt: string | undefined): Candidate[] {
  let left = candidates;
  if (left.length > 1 && owners !== undefined && owners.size > 0) {
    const inOwners = left.filter((c) => owners.has(c.file));
    if (inOwners.length > 0) left = inOwners;
  }
  if (left.length > 1 && alt !== undefined && alt.trim() !== "") {
    // The alt on the candidate's own line wins; otherwise one within three lines of it (a multi-line element).
    const same = left.filter((c) => (lines.get(c.file)?.[c.index] ?? "").includes(alt));
    if (same.length > 0) {
      left = same;
    } else {
      const near = left.filter((c) => {
        const rows = lines.get(c.file) ?? [];
        const from = Math.max(0, c.index - 3);
        const to = Math.min(rows.length - 1, c.index + 3);
        for (let i = from; i <= to; i++) if (rows[i].includes(alt)) return true;
        return false;
      });
      if (near.length > 0) left = near;
    }
  }
  return left;
}

/** The text result of one flagged image. `image`: its line renders an image; `text`: it is where the URL or asset is named. */
export interface TextFind {
  file: string;
  /** 1-based, as a file:line is printed. */
  line: number;
  kind: "image" | "text";
  /** What matched (for the record's note). */
  basis: string;
  /** The key that found it: url, asset or rendition, or the sizes attribute's text (see sizesFindOf). */
  via: TextKey["kind"] | "sizes";
}

/** The fewest characters a sizes value needs to be distinctive enough to name one line (`100vw` alone is not). */
const MIN_SIZES_TEXT = 10;

/** The sizes value as the search matches it: no whitespace, or undefined when the value is too short to name a line. */
export function sizesNeedleOf(record: ImageRecord): string | undefined {
  const sizes = record.current.sizes;
  if (sizes === undefined) return undefined;
  const needle = sizes.replace(/\s+/g, "");
  return needle.length >= MIN_SIZES_TEXT ? needle : undefined;
}

/**
 * The lines that write the sizes value (whitespace ignored), in any source file, data files included (they count toward ambiguity and
 * are never returned, as for the URL search). Bounded by the deadline: the walk stops and says so.
 */
function sizesCandidatesOf(needle: string, lines: Map<string, string[]>, deadline: number): { candidates: Candidate[]; timedOut: boolean } {
  const out: Candidate[] = [];
  for (const [file, rows] of lines) {
    if (Date.now() > deadline) return { candidates: out, timedOut: true };
    if (TEST_PATH.test(file)) continue;
    rows.forEach((row, index) => {
      if (row.replace(/\s+/g, "").includes(needle)) out.push({ file, index, basis: "the sizes attribute is written on this line" });
    });
  }
  return { candidates: out, timedOut: false };
}

/** The outcome of the text search over the flagged images that had no file:line. */
export interface TextLocate {
  /** The found lines, by record id. */
  finds: Map<string, TextFind>;
  /** Images searched. */
  searched: number;
  /** Images with exactly one line left (also in `finds`). */
  located: number;
  /** Images whose keys matched more than one line after narrowing. */
  ambiguous: number;
  /** Images whose keys matched nothing. */
  none: number;
  /** False when a cap or the time limit cut the walk or the reads: nothing is then located. */
  complete: boolean;
  /** Why the search stopped early, when it did (the cap or the time limit, named). */
  stopped?: string;
  /** Files over the size cap, skipped and not searched (named, so the reader can see what was left out). */
  skipped: string[];
}

/**
 * Searches the project for each record's image. `owners` gives the project-relative files of the element's dev owners, when the
 * dev page had them (Vue's component chain). Keys are tried in order (URL, then the asset, then the rendition): the first key
 * that leaves one line wins, and a key that matches several lines is kept as ambiguous unless a later key finds one. The whole
 * search is bounded by `ms` (TEXT_LIMITS.ms by default): when the time runs out the rest is not searched, and the result says so.
 */
export async function locateByText(
  targets: ImageRecord[],
  opts: { root: string; owners: (record: ImageRecord) => string[] | undefined; ms?: number },
): Promise<TextLocate> {
  const result: TextLocate = { finds: new Map(), searched: targets.length, located: 0, ambiguous: 0, none: 0, complete: true, skipped: [] };
  if (targets.length === 0) return result;
  const deadline = Date.now() + (opts.ms ?? TEXT_LIMITS.ms);
  const listed = await listSourceTexts(opts.root, deadline);
  const read = listed.complete ? await readSourceLines(opts.root, listed.files, deadline) : undefined;
  const built = read?.complete ? buildCorpus(read.lines, deadline) : undefined;
  const corpus = built?.corpus;
  result.skipped = read?.skipped ?? [];
  if (corpus === undefined) {
    result.complete = false;
    result.none = targets.length;
    result.stopped = listed.stopped ?? read?.stopped ?? built?.stopped ?? "the time limit";
    return result;
  }
  const lines = corpus.lines;
  const memo = new Map<string, Candidate[]>();
  const sizesMemo = new Map<string, Candidate[]>();
  let cut = false;
  for (const record of targets) {
    if (cut) {
      result.none++;
      continue;
    }
    const keys = textKeysOf(record.current.src ?? "", record.page);
    const owners = opts.owners(record);
    const ownerSet = owners !== undefined ? new Set(owners) : undefined;
    const alt = record.locator.alt;
    let found: TextFind | undefined;
    let sawAmbiguous = false;
    // The URL (or asset, or rendition) keys decide first. The first key with a non-empty match that narrows to several lines is kept
    // for the sizes tie-break; a key with no match at all leaves the sizes value to find the line.
    let tied: Candidate[] | undefined;
    for (const key of keys) {
      const memoKey = JSON.stringify(key);
      let all = memo.get(memoKey);
      if (all === undefined) {
        const matched = Date.now() > deadline ? { candidates: [], timedOut: true } : candidatesOf(key, corpus, deadline);
        if (matched.timedOut) {
          cut = true;
          result.complete = false;
          result.stopped = "the time limit";
          break;
        }
        all = matched.candidates;
        memo.set(memoKey, all);
      }
      const left = narrow(all, lines, ownerSet, alt);
      if (left.length === 1) {
        found = textFindOf(left[0], key.kind, lines, ownerSet);
        if (found !== undefined) break;
        continue;
      }
      if (left.length > 1) {
        sawAmbiguous = true;
        tied ??= left;
      }
    }
    if (!cut && found === undefined) {
      // The sizes attribute: it breaks a URL tie among its lines, or finds the line when the URL finds nothing (astrowind-rc5 1).
      const needle = sizesNeedleOf(record);
      if (needle !== undefined) {
        let sized = sizesMemo.get(needle);
        if (sized === undefined) {
          const matched = sizesCandidatesOf(needle, lines, deadline);
          if (matched.timedOut) {
            cut = true;
            result.complete = false;
            result.stopped = "the time limit";
          } else {
            sized = matched.candidates;
            sizesMemo.set(needle, sized);
          }
        }
        if (sized !== undefined) {
          const pool = tied !== undefined ? tied.filter((c) => sized?.some((s) => s.file === c.file && s.index === c.index)) : sized;
          const left = narrow(pool, lines, ownerSet, alt);
          if (left.length === 1) found = textFindOf(left[0], "sizes", lines, ownerSet);
        }
      }
    }
    if (cut && found === undefined) {
      result.none++;
      continue;
    }
    if (found !== undefined) {
      result.finds.set(record.id, found);
      result.located++;
    } else if (sawAmbiguous) {
      result.ambiguous++;
    } else {
      result.none++;
    }
  }
  return result;
}

/**
 * The find of one candidate line: an image only when the line names an image element in a live source file, inside the owners when
 * they are known. A data file is counted toward ambiguity but never returned (undefined), so a lone data hit locates nothing.
 */
function textFindOf(c: Candidate, via: TextKey["kind"] | "sizes", lines: Map<string, string[]>, ownerSet: Set<string> | undefined): TextFind | undefined {
  if (isDataFile(c.file)) return undefined;
  const rows = lines.get(c.file) ?? [];
  // An image only when the matched line itself names an image element in a live source file, inside the owners when they are known. A
  // URL in a data entry, a test or story, a comment, or a file outside the owners is a text match.
  const outside = ownerSet !== undefined && ownerSet.size > 0 && !ownerSet.has(c.file);
  const weak = outside || TEST_PATH.test(c.file) || COMMENT_LINE.test(rows[c.index] ?? "");
  const kind = !weak && IMAGE_ON_LINE.test(rows[c.index] ?? "") ? "image" : "text";
  return { file: c.file, line: c.index + 1, kind, basis: c.basis, via };
}

/** A project-relative path of an absolute one under `root`, with forward slashes; undefined when it is outside. */
export function projectRelative(root: string, absolute: string): string | undefined {
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  if (!absolute.startsWith(prefix)) return undefined;
  return absolute.slice(prefix.length).split(sep).join("/");
}

/**
 * The records with a text find written on them: the file and line, the kind, `via: "text-search"`, and a note that says how it was
 * found. A record that already has a file (from the dev build) is returned unchanged.
 */
export function applyTextFinds(records: ImageRecord[], finds: Map<string, TextFind>): ImageRecord[] {
  return records.map((record) => {
    const find = finds.get(record.id);
    if (find === undefined || record.locator.file !== undefined) return record;
    // A text search never verifies a line: the match is a name written there, so every text result is unverified.
    const locator = {
      ...record.locator,
      file: find.file,
      line: find.line,
      kind: find.kind,
      verified: false,
      via: "text-search" as const,
      textVia: find.via === "sizes" ? ("sizes" as const) : ("name" as const),
    };
    const notes = record.evidence.notes.filter((note) => !/^(source|component): /.test(note));
    notes.push(`source: ${find.file}:${find.line} (found by text search: ${find.basis}; ${find.kind === "image" ? "the line renders an image" : "the line names the image; check it renders it"})`);
    return { ...record, locator, evidence: { ...record.evidence, notes } };
  });
}

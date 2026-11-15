// Which files a source file imports, and which file each import points at. A light scanner, no parser: a tokenizer skips
// comments, string contents, regular expressions and template text, so an `import` word inside them is not an import.
// Framework files are read only in their script parts (Astro frontmatter and <script>, Vue and Svelte <script>, MDX import
// and export blocks). A resolver maps a specifier to a file of the repo: relative paths with extension and index probing,
// the ESM ".js" to ".ts" rule, tsconfig/jsconfig paths and baseUrl. A bare package name resolves to nothing, so it is never
// an edge. buildReverseGraph maps each file to the files that import it, and importersOf walks that graph. Paths are
// repo-relative and posix-style throughout; line numbers are 1-based and match the file.
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

/** One import in a file: what it names, where, how it is loaded, and whether its path is known statically. */
export interface ImportRef {
  specifier: string;
  line: number;
  kind: "static" | "dynamic" | "require" | "css" | "asset";
  /** False for a template literal or a computed path: the specifier is then the text as written, never a guessed path. */
  resolvable: boolean;
}

/** Maps an import specifier, written in fromFile, to a repo-relative file, or undefined when it is not a repo file. */
export interface Resolver {
  resolve(specifier: string, fromFile: string): string | undefined;
}

/** The part of a tsconfig or jsconfig that resolution reads. baseUrl is repo-relative; paths targets are relative to it. */
export interface TsconfigPaths {
  baseUrl?: string;
  paths?: Record<string, string[]>;
}

/**
 * The reverse of the import graph: for each file, the files that import it; the imports that did not resolve; and the file set
 * the graph was built from (every file of it, scannable or not).
 */
export interface ReverseGraph {
  importers: Map<string, Set<string>>;
  unresolved: { file: string; ref: ImportRef }[];
  files: string[];
}

/** Files whose imports are read. Anything else (images, data) is a target of an import, never a source. */
const SCANNABLE = /\.(?:[cm]?[jt]sx?|mdx|astro|vue|svelte|css|scss|sass|less)$/i;
const JS_FILE = /\.(?:[cm]?[jt]sx?|mdx|astro|vue|svelte)$/i;
const CSS_FILE = /\.(?:css|scss|sass|less)$/i;
/** Asset imports: an import of one of these is kind "asset", not a code dependency. */
const ASSET = /\.(?:avif|bmp|gif|glb|gltf|heic|ico|jpe?g|png|svg|tiff?|webp|mp3|mp4|m4a|m4v|mov|ogg|ogv|wav|webm|flac|aac|woff2?|ttf|otf|eot)$/i;
/** Extensions tried after an exact match, in this order, for an extensionless relative specifier. */
const PROBE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mdx", ".astro", ".vue", ".svelte", ".css", ".scss"];
/** The source extensions a compiled ".js" specifier may name in TypeScript. */
const TS_SOURCE_FOR_JS: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"] };
/** Keywords after which a "/" starts a regular expression rather than a division. */
const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

/** A token of source code. Strings and template text carry their contents; a template with ${} carries its text with ${} in place. */
interface Tok {
  t: "id" | "str" | "tpl" | "punct" | "num" | "re";
  v: string;
  line: number;
  /** For a template: the index of the first token after it, past the tokens of its ${} expressions. */
  end?: number;
}

interface LexOptions {
  /** Whether a "/" can start a regular expression (JavaScript only). */
  regex: boolean;
  /** Whether backticks start template literals (JavaScript only). */
  templates: boolean;
  /** Whether "//" starts a comment (JavaScript, SCSS, Sass, Less; not plain CSS). */
  lineComments: boolean;
}

const ID_START = /[A-Za-z_$\u0080-￿]/;
const ID_PART = /[A-Za-z0-9_$\u0080-￿]/;
const SPACE = /\s/;

/** Text with every character blanked except line breaks, so line numbers and columns still match the file. */
function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

/** The text with only the given [start, end) ranges kept; the rest is blanked. Ranges are sorted and do not overlap. */
function keepRanges(text: string, ranges: [number, number][]): string {
  let out = "";
  let at = 0;
  for (const [start, end] of ranges) {
    out += blank(text.slice(at, start)) + text.slice(start, end);
    at = end;
  }
  return out + blank(text.slice(at));
}

/** The frontmatter fence of an Astro file: the first "---" line through the closing "---" line, when the file starts with one. */
function astroFrontmatter(text: string): [number, number][] {
  const match = /^---[^\S\n]*\n[\s\S]*?^---[^\S\n]*$/m.exec(text);
  return match && match.index === 0 ? [[0, match[0].length]] : [];
}

/** The text of every <script> block (its content only, not the tags). */
function scriptBlocks(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const contentStart = match.index + match[0].indexOf(">") + 1;
    out.push([contentStart, contentStart + match[1].length]);
  }
  return out;
}

/**
 * The MDX lines that are JavaScript: an import or export line, and the lines after it up to a blank line (an ESM block).
 * Fenced code and prose are blanked.
 */
function mdxCode(text: string): string {
  let fenced = false;
  let block = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        block = false;
        return blank(line);
      }
      if (fenced || line.trim() === "") {
        block = false;
        return blank(line);
      }
      if (!block && /^(import|export)\b/.test(line)) block = true;
      return block ? line : blank(line);
    })
    .join("\n");
}

/** The code of a file, with everything that is not script blanked. Plain JavaScript and TypeScript are returned as they are. */
function codeOf(path: string, text: string): string {
  if (/\.astro$/i.test(path)) return keepRanges(text, [...astroFrontmatter(text), ...scriptBlocks(text)]);
  if (/\.(?:vue|svelte)$/i.test(path)) return keepRanges(text, scriptBlocks(text));
  if (/\.mdx$/i.test(path)) return mdxCode(text);
  return text;
}

/** Whether a path is a file whose imports are read (by extension). */
export function isScannable(path: string): boolean {
  return SCANNABLE.test(path);
}

/**
 * Splits source into tokens. Comments are dropped; strings end at a line break (an apostrophe in JSX text cannot swallow the
 * lines after it); a regular expression is recognised by the token before the "/"; template text is kept, and each ${ }
 * expression is lexed as code. Only the token kinds the scanner reads are distinguished.
 */
function lex(src: string, opts: LexOptions): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;

  const regexAllowed = (): boolean => {
    const prev = out[out.length - 1];
    if (!prev) return true;
    if (prev.t === "id") return REGEX_AFTER_WORD.has(prev.v);
    if (prev.t === "punct") return prev.v !== ")" && prev.v !== "]" && prev.v !== "}";
    return false;
  };

  const readString = (quote: string): string => {
    let value = "";
    i += 1;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\n") break;
      if (ch === "\\") {
        if (src[i + 1] === "\n") line += 1;
        value += src[i + 1] ?? "";
        i += 2;
        continue;
      }
      i += 1;
      if (ch === quote) return value;
      value += ch;
    }
    return value;
  };

  const skipBlockComment = () => {
    const end = src.indexOf("*/", i + 2);
    const stop = end === -1 ? src.length : end + 2;
    for (const ch of src.slice(i, stop)) if (ch === "\n") line += 1;
    i = stop;
  };

  const readRegex = () => {
    i += 1;
    let inClass = false;
    while (i < src.length && src[i] !== "\n") {
      const ch = src[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      i += 1;
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) break;
    }
    while (i < src.length && ID_PART.test(src[i])) i += 1;
  };

  const readTemplate = (tok: Tok) => {
    let text = "";
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        text += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        i += 1;
        break;
      }
      if (ch === "$" && src[i + 1] === "{") {
        i += 2;
        text += "${}";
        lexCode(true);
        continue;
      }
      if (ch === "\n") line += 1;
      text += ch;
      i += 1;
    }
    tok.v = text;
  };

  /** Lexes code until the end of the source, or, inside a template expression, until the brace that closes it. */
  const lexCode = (inExpr: boolean): void => {
    let depth = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\n") {
        line += 1;
        i += 1;
        continue;
      }
      if (SPACE.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        skipBlockComment();
        continue;
      }
      if (ch === "/" && src[i + 1] === "/" && opts.lineComments) {
        while (i < src.length && src[i] !== "\n") i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        out.push({ t: "str", v: readString(ch), line });
        continue;
      }
      if (ch === "`" && opts.templates) {
        const tok: Tok = { t: "tpl", v: "", line };
        out.push(tok);
        i += 1;
        readTemplate(tok);
        tok.end = out.length;
        continue;
      }
      if (ch === "/" && opts.regex && regexAllowed()) {
        readRegex();
        out.push({ t: "re", v: "", line });
        continue;
      }
      if (ID_START.test(ch)) {
        const start = i;
        while (i < src.length && ID_PART.test(src[i])) i += 1;
        out.push({ t: "id", v: src.slice(start, i), line });
        continue;
      }
      if (/[0-9]/.test(ch)) {
        const start = i;
        while (i < src.length && /[0-9A-Za-z_.]/.test(src[i])) i += 1;
        out.push({ t: "num", v: src.slice(start, i), line });
        continue;
      }
      if (ch === "{") depth += 1;
      if (ch === "}") {
        if (inExpr && depth === 0) {
          i += 1;
          return;
        }
        depth -= 1;
      }
      out.push({ t: "punct", v: ch, line });
      i += 1;
    }
  };

  lexCode(false);
  return out;
}

/**
 * The tokens of an import or re-export clause from `from` on: names, `*`, braces and commas, then `from` and a string. Any
 * other token ends the clause, so a statement that merely begins with the word is not read. Returns the source token.
 */
function clauseSource(toks: Tok[], from: number): Tok | undefined {
  for (let j = from; j < toks.length && j < from + 400; j++) {
    const t = toks[j];
    if (t.t === "id" && t.v === "from") {
      const source = toks[j + 1];
      return source?.t === "str" ? source : undefined;
    }
    const clauseToken = t.t === "id" || (t.t === "punct" && ",{}*".includes(t.v));
    if (!clauseToken) return undefined;
  }
  return undefined;
}

/** The text of a computed argument (everything up to the matching ")"), for listing it as unresolved. */
function computedText(toks: Tok[], from: number): string {
  const parts: string[] = [];
  let depth = 0;
  for (let j = from; j < toks.length && parts.length < 40; j++) {
    const t = toks[j];
    if (t.t === "punct" && t.v === "(") depth += 1;
    if (t.t === "punct" && t.v === ")") {
      if (depth === 0) break;
      depth -= 1;
    }
    parts.push(t.t === "str" ? `"${t.v}"` : t.t === "tpl" ? `\`${t.v}\`` : t.v);
  }
  return parts.join(" ").slice(0, 120);
}

/** The imports of a JavaScript or TypeScript token stream. */
function refsFromJs(toks: Tok[]): ImportRef[] {
  const refs: ImportRef[] = [];
  const add = (specifier: string, line: number, kind: ImportRef["kind"], resolvable: boolean) => {
    refs.push({ specifier, line, kind: ASSET.test(specifier) ? "asset" : kind, resolvable });
  };
  /** A call whose first argument is the specifier; `open` is the index of its "(". */
  const callArg = (open: number, kind: ImportRef["kind"]) => {
    const arg = toks[open + 1];
    if (!arg || (arg.t === "punct" && arg.v === ")")) return;
    const after = toks[arg.t === "tpl" && arg.end !== undefined ? arg.end : open + 2];
    const literal = after?.t === "punct" && (after.v === ")" || after.v === ",");
    if (arg.t === "str" && literal) add(arg.v, arg.line, kind, true);
    else if (arg.t === "tpl" && literal) add(arg.v, arg.line, kind, false);
    else add(computedText(toks, open + 1), arg.line, kind, false);
  };

  toks.forEach((tk, k) => {
    if (tk.t !== "id") return;
    const prev = toks[k - 1];
    if (prev?.t === "punct" && prev.v === ".") return;
    const next = toks[k + 1];
    if (tk.v === "import") {
      if (next?.t === "punct" && next.v === "(") {
        callArg(k + 1, "dynamic");
      } else if (next?.t === "str") {
        add(next.v, next.line, "static", true);
      } else {
        const source = clauseSource(toks, k + 1);
        if (source) add(source.v, source.line, "static", true);
      }
    } else if (tk.v === "export") {
      const typed = next?.t === "id" && next.v === "type" ? toks[k + 2] : undefined;
      const opens = (t: Tok | undefined) => t?.t === "punct" && (t.v === "{" || t.v === "*");
      if (opens(next) || opens(typed)) {
        const source = clauseSource(toks, k + 1);
        if (source) add(source.v, source.line, "static", true);
      }
    } else if (tk.v === "require" && next?.t === "punct" && next.v === "(" && prev?.v !== "function") {
      callArg(k + 1, "require");
    }
  });
  return refs;
}

/** The @import statements of a stylesheet: `@import "x"` and `@import url(x)`. url() in declarations is not an import. */
function refsFromCss(toks: Tok[]): ImportRef[] {
  const refs: ImportRef[] = [];
  toks.forEach((tk, k) => {
    const prev = toks[k - 1];
    if (tk.t !== "id" || tk.v !== "import" || prev?.t !== "punct" || prev.v !== "@") return;
    const next = toks[k + 1];
    if (next?.t === "str") {
      refs.push({ specifier: next.v, line: next.line, kind: "css", resolvable: true });
    } else if (next?.t === "id" && next.v === "url" && toks[k + 2]?.v === "(") {
      const arg = toks[k + 3];
      if (arg?.t === "str") {
        refs.push({ specifier: arg.v, line: arg.line, kind: "css", resolvable: true });
        return;
      }
      let text = "";
      for (let j = k + 3; j < toks.length && toks[j].v !== ")"; j++) text += toks[j].v;
      if (text !== "") refs.push({ specifier: text, line: arg?.line ?? tk.line, kind: "css", resolvable: true });
    }
  });
  return refs;
}

/**
 * The imports of one file, with their lines. Unknown extensions give nothing. The file's own text is read; no file is
 * opened here. Imports in comments, string contents and regular expressions are not reported.
 */
export function scanImports(path: string, text: string): ImportRef[] {
  const clean = text.replace(/^﻿/, "");
  if (CSS_FILE.test(path)) {
    return refsFromCss(lex(clean, { regex: false, templates: false, lineComments: !/\.css$/i.test(path) }));
  }
  if (!JS_FILE.test(path)) return [];
  return refsFromJs(lex(codeOf(path, clean), { regex: true, templates: true, lineComments: true }));
}

/** Whether a path is a file of the repo: the candidate itself, then with an extension, then as an index file. */
function probe(base: string, files: Set<string>): string | undefined {
  if (files.has(base)) return base;
  for (const ext of PROBE_EXTS) if (files.has(base + ext)) return base + ext;
  for (const ext of PROBE_EXTS) {
    const index = posix.join(base, `index${ext}`);
    if (files.has(index)) return index;
  }
  const esm = /\.(js|jsx)$/.exec(base);
  if (esm) {
    const stem = base.slice(0, -esm[0].length);
    for (const ext of TS_SOURCE_FOR_JS[`.${esm[1]}`] ?? []) if (files.has(stem + ext)) return stem + ext;
  }
  return undefined;
}

/** The tsconfig paths pattern that matches a specifier most specifically, with the text the wildcard captured. */
function matchPattern(spec: string, paths: Record<string, string[]>): { targets: string[]; captured: string } | undefined {
  let best: { targets: string[]; captured: string; score: number } | undefined;
  for (const [pattern, targets] of Object.entries(paths)) {
    const star = pattern.indexOf("*");
    if (star === -1) {
      if (spec === pattern && (!best || best.score < Infinity)) best = { targets, captured: "", score: Infinity };
      continue;
    }
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (spec.length < prefix.length + suffix.length || !spec.startsWith(prefix) || !spec.endsWith(suffix)) continue;
    const score = prefix.length;
    if (!best || (best.score !== Infinity && score > best.score)) {
      best = { targets, captured: spec.slice(prefix.length, spec.length - suffix.length), score };
    }
  }
  return best && { targets: best.targets, captured: best.captured };
}

/**
 * Maps specifiers to repo files. Relative specifiers resolve against the importing file. Other specifiers try tsconfig paths
 * (longest matching prefix, targets relative to baseUrl), then baseUrl. Anything that names no repo file, such as a package,
 * resolves to undefined. `root` is the repo root the files are relative to; resolution itself is in memory.
 */
export function makeResolver(_root: string, files: Set<string>, tsconfig?: TsconfigPaths): Resolver {
  const baseUrl = tsconfig?.baseUrl;
  const paths = tsconfig?.paths;
  return {
    resolve(spec: string, fromFile: string): string | undefined {
      if (/^\.{1,2}(\/|$)/.test(spec)) {
        return probe(posix.normalize(posix.join(posix.dirname(fromFile), spec)), files);
      }
      if (spec.startsWith("/")) return undefined;
      const matched = paths && matchPattern(spec, paths);
      if (matched) {
        for (const target of matched.targets) {
          const hit = probe(posix.normalize(posix.join(baseUrl ?? ".", target.replace("*", matched.captured))), files);
          if (hit !== undefined) return hit;
        }
      }
      if (baseUrl !== undefined) return probe(posix.normalize(posix.join(baseUrl, spec)), files);
      return undefined;
    },
  };
}

/**
 * Removes comments and trailing commas from a JSON-with-comments text (tsconfig style), leaving strings alone, and parses it.
 * Returns undefined when the text is not valid even then.
 */
function parseJsonc(text: string): unknown {
  let noComments = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      noComments += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      noComments += ch;
      i += 1;
    }
  }
  let clean = "";
  i = 0;
  while (i < noComments.length) {
    const ch = noComments[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < noComments.length && noComments[j] !== '"') j += noComments[j] === "\\" ? 2 : 1;
      clean += noComments.slice(i, j + 1);
      i = j + 1;
    } else if (ch === ",") {
      let j = i + 1;
      while (j < noComments.length && SPACE.test(noComments[j])) j += 1;
      if (noComments[j] !== "}" && noComments[j] !== "]") clean += ch;
      i += 1;
    } else {
      clean += ch;
      i += 1;
    }
  }
  try {
    return JSON.parse(clean);
  } catch {
    return undefined;
  }
}

interface LoadedConfig {
  baseUrl?: string;
  paths?: Record<string, string[]>;
  /** The folder of the config that set paths: their targets are relative to it when no baseUrl is set anywhere. */
  pathsDir?: string;
}

/** One config file (repo-relative), with its own baseUrl and paths, and the parent's when `extends` names a relative file. */
async function loadConfig(root: string, rel: string, followExtends: boolean): Promise<LoadedConfig | undefined> {
  let raw: string;
  try {
    raw = await readFile(join(root, rel), "utf8");
  } catch {
    return undefined;
  }
  const json = parseJsonc(raw.replace(/^﻿/, ""));
  if (typeof json !== "object" || json === null || Array.isArray(json)) return undefined;
  const record = json as Record<string, unknown>;
  const dir = posix.dirname(rel);
  const options = typeof record.compilerOptions === "object" && record.compilerOptions !== null ? (record.compilerOptions as Record<string, unknown>) : {};
  const own: LoadedConfig = {};
  if (typeof options.baseUrl === "string") own.baseUrl = posix.normalize(posix.join(dir, options.baseUrl));
  if (typeof options.paths === "object" && options.paths !== null) {
    own.paths = {};
    for (const [pattern, targets] of Object.entries(options.paths as Record<string, unknown>)) {
      if (Array.isArray(targets)) own.paths[pattern] = targets.filter((t): t is string => typeof t === "string");
    }
    own.pathsDir = dir;
  }
  let parent: LoadedConfig | undefined;
  if (followExtends && typeof record.extends === "string" && /^\.{1,2}\//.test(record.extends)) {
    parent = await loadConfig(root, posix.normalize(posix.join(dir, record.extends)), false);
  }
  return {
    baseUrl: own.baseUrl ?? parent?.baseUrl,
    paths: own.paths ?? parent?.paths,
    pathsDir: own.paths ? own.pathsDir : parent?.pathsDir,
  };
}

/**
 * The baseUrl and paths of the repo's tsconfig.json (or jsconfig.json when there is no tsconfig), with comments and trailing
 * commas tolerated and one level of a relative `extends`. baseUrl is repo-relative and is left unset when the config has none;
 * paths targets are then repo-relative too. Undefined when neither file exists or can be read.
 */
export async function readTsconfig(root: string): Promise<TsconfigPaths | undefined> {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const loaded = await loadConfig(root, name, true);
    if (!loaded) continue;
    if (loaded.baseUrl !== undefined || loaded.paths === undefined) return { baseUrl: loaded.baseUrl, paths: loaded.paths };
    // Without a baseUrl, paths are relative to the folder of the config that set them: rewrite the targets to be repo-relative,
    // and leave baseUrl unset, so bare names are not probed against the repo root.
    const dir = loaded.pathsDir ?? ".";
    const paths = Object.fromEntries(Object.entries(loaded.paths).map(([pattern, targets]) => [pattern, targets.map((t) => posix.normalize(posix.join(dir, t)))]));
    return { paths };
  }
  return undefined;
}

/**
 * The reverse import graph of the repo: each scannable file is read with `read`, its imports are resolved, and each resolved
 * target lists the files that import it. Imports that should resolve but do not (a missing relative file, a template or
 * computed path, an "@/" or "~/" alias that tsconfig does not map) are listed as unresolved. Bare package names are not
 * listed: they are not repo files. tsconfig defaults to readTsconfig(root).
 */
export async function buildReverseGraph(
  root: string,
  files: string[],
  read: (path: string) => Promise<string>,
  tsconfig?: TsconfigPaths,
): Promise<ReverseGraph> {
  const known = new Set(files);
  const resolver = makeResolver(root, known, tsconfig ?? (await readTsconfig(root)));
  const importers = new Map<string, Set<string>>();
  const unresolved: { file: string; ref: ImportRef }[] = [];
  const sources = files.filter(isScannable);
  for (let at = 0; at < sources.length; at += 64) {
    const chunk = sources.slice(at, at + 64);
    const scanned = await Promise.all(chunk.map(async (file) => ({ file, refs: scanImports(file, await read(file)) })));
    for (const { file, refs } of scanned) {
      for (const ref of refs) {
        const target = resolveRef(resolver, ref, file);
        if (target === undefined) {
          if (isLocalLooking(ref)) unresolved.push({ file, ref });
          continue;
        }
        let set = importers.get(target);
        if (!set) {
          set = new Set();
          importers.set(target, set);
        }
        set.add(file);
      }
    }
  }
  return { importers, unresolved, files: [...files] };
}

/**
 * The repo file an import names. A CSS @import is resolved against the importing file first (CSS reads it that way), then as
 * any other specifier, so a package name such as "tailwindcss" still resolves to nothing.
 */
function resolveRef(resolver: Resolver, ref: ImportRef, file: string): string | undefined {
  if (!ref.resolvable) return undefined;
  const bare = !/^\.{1,2}(\/|$)/.test(ref.specifier) && !ref.specifier.startsWith("/");
  if (ref.kind === "css" && bare) {
    const beside = resolver.resolve(`./${ref.specifier}`, file);
    if (beside !== undefined) return beside;
  }
  return resolver.resolve(ref.specifier, file);
}

/** An import that is meant to be a repo file: relative, an "@/" or "~/" alias, or a path that cannot be read statically. */
function isLocalLooking(ref: ImportRef): boolean {
  return !ref.resolvable || /^\.{1,2}(\/|$)/.test(ref.specifier) || /^(@|~)\//.test(ref.specifier);
}

/**
 * The files that reach `file` through imports, transitively: its importers, their importers, and so on. Cycle-safe. The file
 * itself is not in the result. A walk ends at a file that satisfies `stop`: that file is in the result, but its own importers
 * are not followed.
 */
export function importersOf(file: string, graph: ReverseGraph, stop?: (f: string) => boolean): Set<string> {
  const found = new Set<string>();
  const seen = new Set<string>([file]);
  const queue = [file];
  for (let at = 0; at < queue.length; at++) {
    for (const importer of graph.importers.get(queue[at]) ?? []) {
      if (seen.has(importer)) continue;
      seen.add(importer);
      found.add(importer);
      if (!stop?.(importer)) queue.push(importer);
    }
  }
  return found;
}

// Unminified JS and CSS: a cheap pre-filter (looksUnminified), a size estimate of the minified text (minifiedSize), and the
// verdict that decides whether a file is reported (minifyVerdict). esbuild is not a dependency of this package and is not in
// its lockfile, so the size is built in: comments and whitespace are removed (minifiedSize, the strip share), and the saved
// share is then calibrated against measured minifier output (calibratedSavedShare). A real minifier also mangles names and
// drops dead code, which the strip does not see, so the strip share alone is a floor (validation tldraw 1: 23% and 29% strip
// shares, measured 43% and 53% saved). Pure apart from the async signature, which a measured minifier would need.

/** A file smaller than this is never reported: the saving is too small to act on. */
export const MINIFY_MIN_BYTES = 5 * 1024;
/** A file is reported only when stripping comments and whitespace saves at least this share of its bytes (the raw strip share). */
export const MINIFY_MIN_SAVING = 0.2;
/**
 * The calibration: the saved share is the strip share times this multiplier, fitted on HELD-OUT files (none from the validation
 * apps). The data: 23 readable JavaScript files of 5 to 240 KB from imgtune's own pnpm store that the report gate would report
 * (strip share 0.20 or more), each minified with esbuild 0.25.0 (default minify). The basis is brotli-11 transfer, the basis the
 * finding applies it to. Fit: saved = min(cap, m x strip) with m = 1.31 and cap = 0.60, minimising the median error. Result on
 * that set: median error 12% per file, 80th percentile 40%. Out of sample, the two validation tldraw files (served compressed)
 * are under-predicted by about 30% (30% against 43%, 38% against 53%): a real app bundle is minified further than the fit says.
 * Read the estimate as roughly +-12% typically, and as much as 30 to 40% off for a bundle like tldraw. Data, script and fit
 * output: /mnt/ai_models/imgtune-work/val5b-calib (calib.mjs, calibration.json, fit-output.txt).
 */
export const MINIFY_SAVED_MULTIPLIER = 1.31;
/** The most a minifier is assumed to save on the calibrated estimate: the fitted cap (the held-out fit, see above). */
export const MINIFY_SAVED_CAP = 0.6;

/**
 * The version of the minify formula, in the cache key of a verdict. A verdict stored under an older formula (the strip share, or
 * an older calibration) is not read back: the key changes with the formula (val6 review 2).
 */
export const MINIFY_FORMULA = "calib-2";

/** The cache key of a file's minify verdict (its text digest and kind), under the current formula. */
export function minifyCacheKey(kind: "js" | "css", digest: string): string {
  return `js:minify:${MINIFY_FORMULA}:${kind}:${digest}`;
}

/**
 * The saved share of a file whose strip share (comments and whitespace only) is `stripShare`. The multiplier is fitted on JavaScript
 * only: a CSS minifier does more than strip comments and whitespace, but it mangles no names and drops no dead code the way a JS
 * one does, so CSS keeps the strip share (no calibration is measured for it).
 */
export function calibratedSavedShare(stripShare: number, kind: "js" | "css"): number {
  const strip = Math.max(0, stripShare);
  return kind === "js" ? Math.min(MINIFY_SAVED_CAP, strip * MINIFY_SAVED_MULTIPLIER) : strip;
}
/** Thresholds of looksUnminified: a file under AVG_LINE characters per line, over WHITESPACE of whitespace, or over COMMENT of
 * block comments, is unminified. These are a pre-filter, not a verdict: the measured saving decides the finding. */
export const UNMINIFIED = { averageLine: 100, whitespace: 0.2, comments: 0.02 } as const;

/** Block comments only. A `//` line comment is not matched: on a minified bundle it runs to the end of the (very long) line, so its
 * share reads the whole rest of the code as comment (val4 react-dev 3: a 577 KB bundle read as 13% comment, 0.005% block). */
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

/**
 * Whether a file looks unminified: its average line is under UNMINIFIED.averageLine characters, or more than UNMINIFIED.whitespace
 * of it is whitespace, or more than UNMINIFIED.comments of it is block-comment text. A minified bundle is a few very long lines with
 * little whitespace and no comments; a source file fails the first or second test.
 */
export function looksUnminified(text: string): boolean {
  if (text.length === 0) return false;
  const lines = text.split("\n").length;
  if (text.length / lines < UNMINIFIED.averageLine) return true;
  let whitespace = 0;
  for (let i = 0; i < text.length; i++) if (/\s/.test(text[i])) whitespace++;
  if (whitespace / text.length > UNMINIFIED.whitespace) return true;
  let comments = 0;
  for (const match of text.matchAll(BLOCK_COMMENT)) comments += match[0].length;
  return comments / text.length > UNMINIFIED.comments;
}

/** Identifiers after which a slash starts a regex literal, not a division. */
const REGEX_AFTER = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
const WORD_RUN = /[A-Za-z0-9_$\u0080-￿]+/y;

/** The index just past a quoted string starting at `start`; an unterminated string ends at its line. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  for (let k = start + 1; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === quote) return k + 1;
    else if (c === "\n") return k;
  }
  return text.length;
}

/**
 * The index just past a template literal starting at `start`. A `${` expression is copied as it is, nested strings and
 * templates included, so a comment inside it is kept (the estimate keeps bytes it is not sure of).
 */
function templateEnd(text: string, start: number): number {
  for (let k = start + 1; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") k++;
    else if (c === "`") return k + 1;
    else if (c === "$" && text[k + 1] === "{") {
      k = expressionEnd(text, k + 2) - 1;
    }
  }
  return text.length;
}

/** The index just past the `}` that closes a template expression, whose body starts at `start`. */
function expressionEnd(text: string, start: number): number {
  let depth = 1;
  for (let k = start; k < text.length; k++) {
    const c = text[k];
    if (c === "'" || c === '"') k = stringEnd(text, k) - 1;
    else if (c === "`") k = templateEnd(text, k) - 1;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return k + 1;
    }
  }
  return text.length;
}

/**
 * The end of a regex literal starting at `start` (a slash), or -1 when it does not close on its line (then the slash is a
 * division after all). A slash inside a [class] does not close the literal.
 */
function regexEnd(text: string, start: number): number {
  let inClass = false;
  for (let k = start + 1; k < text.length; k++) {
    const c = text[k];
    if (c === "\n" || c === "\r") return -1;
    if (c === "\\") k++;
    else if (inClass) {
      if (c === "]") inClass = false;
    } else if (c === "[") inClass = true;
    else if (c === "/") {
      let end = k + 1;
      while (end < text.length && /[A-Za-z]/.test(text[end])) end++;
      return end;
    }
  }
  return -1;
}

/**
 * The text with comments removed (a /*! banner is kept) and each run of whitespace outside strings, template literals and regex
 * literals reduced to one space; the ends are trimmed. A slash is read as a regex when the text before it does not end in a
 * value: when unsure it is a regex, since a regex is copied whole and that keeps bytes. CSS has no // comments and no regexes.
 */
function stripCode(text: string, kind: "js" | "css"): string {
  const out: string[] = [];
  let space = false;
  let prev = "";
  let word = "";
  const put = (chunk: string): void => {
    if (space && out.length > 0) out.push(" ");
    space = false;
    out.push(chunk);
    prev = chunk[chunk.length - 1];
    const tail = /[A-Za-z0-9_$\u0080-￿]+$/.exec(chunk);
    word = tail !== null && tail.index + tail[0].length === chunk.length ? tail[0] : "";
  };
  const regexAllowed = (): boolean => {
    if (prev === "") return true;
    if (word !== "") return REGEX_AFTER.has(word);
    return prev !== ")" && prev !== "]";
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f" || c === "\v") {
      space = true;
      i++;
    } else if (kind === "js" && c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      space = true;
      i = end < 0 ? text.length : end;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) {
        put(text.slice(i));
        break;
      }
      if (text[i + 2] === "!") put(text.slice(i, end + 2));
      else space = true;
      i = end + 2;
    } else if (kind === "js" && c === "/" && regexAllowed()) {
      const end = regexEnd(text, i);
      if (end > 0) {
        put(text.slice(i, end));
        i = end;
      } else {
        put(c);
        i++;
      }
    } else if (c === "'" || c === '"') {
      const end = stringEnd(text, i);
      put(text.slice(i, end));
      i = end;
    } else if (kind === "js" && c === "`") {
      const end = templateEnd(text, i);
      put(text.slice(i, end));
      i = end;
    } else if (/[A-Za-z0-9_$\u0080-￿]/.test(c)) {
      WORD_RUN.lastIndex = i;
      const run = WORD_RUN.exec(text);
      const end = run !== null ? i + run[0].length : i + 1;
      put(text.slice(i, end));
      i = end;
    } else {
      put(c);
      i++;
    }
  }
  return out.join("");
}

/**
 * The size, in UTF-8 bytes, of the text once comments are removed and whitespace is collapsed (an estimate of a minified
 * file; see the module comment). Undefined for an empty file. Async so a measured minifier can replace the estimate without a
 * caller change.
 */
export async function minifiedSize(text: string, kind: "js" | "css"): Promise<number | undefined> {
  if (text.length === 0) return undefined;
  return Buffer.byteLength(stripCode(text, kind), "utf8");
}

/** Whether a file of `bytes` that minifies to `minifiedBytes` is worth reporting: at least 5 KB, and saving at least 20%. */
export function minifyWorthReporting(bytes: number, minifiedBytes: number): boolean {
  if (bytes < MINIFY_MIN_BYTES) return false;
  return (bytes - minifiedBytes) / bytes >= MINIFY_MIN_SAVING;
}

/**
 * A file's minify result: its size, the estimated minified size (the calibrated one), the strip share the gate reads, and the
 * calibrated saved share the finding applies.
 */
export interface MinifyVerdict {
  bytes: number;
  minifiedBytes: number;
  strippedShare: number;
  savedShare: number;
}

/**
 * The minify verdict for one file, or undefined when it is not reported: the file must look unminified (looksUnminified), be
 * big enough and save enough on the raw strip share (minifyWorthReporting). The saving is the calibrated estimate.
 */
export async function minifyVerdict(text: string, kind: "js" | "css"): Promise<MinifyVerdict | undefined> {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes < MINIFY_MIN_BYTES || !looksUnminified(text)) return undefined;
  const strippedBytes = await minifiedSize(text, kind);
  if (strippedBytes === undefined || !minifyWorthReporting(bytes, strippedBytes)) return undefined;
  const strippedShare = (bytes - strippedBytes) / bytes;
  const savedShare = calibratedSavedShare(strippedShare, kind);
  return { bytes, minifiedBytes: Math.round(bytes * (1 - savedShare)), strippedShare, savedShare };
}

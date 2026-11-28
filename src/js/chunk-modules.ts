// The module ids a bundled chunk defines, read from its text without running it. Two bundler formats:
//   Turbopack: (globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push([<script>, 139269, (f,e,d)=>{...}, 32864, (f,e,d)=>{...}])
//     the ids are the bare numbers among the pushed array's top-level elements (each one is followed by its factory).
//   webpack: (self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[ids],{12345:function(e,t,n){...}, 678:(e,t,n)=>{...}}])
//     the ids are the keys of the object that is the array's second element.
// Only a push whose text just before it names the bundler is read, so an unrelated array push gives no ids. The scan is capped,
// and it never throws: anything it does not recognise gives no ids.

/** How far the scan of one bracketed group goes (characters). A chunk larger than this gives the ids it reached. */
const MAX_SCAN = 16 * 1024 * 1024;
/** Most module ids kept per chunk. */
export const MAX_CHUNK_IDS = 5000;
/** Most chunk registrations read per chunk. */
const MAX_PUSHES = 64;
/** The longest regex literal that is read (characters). A longer one is not a regex: the scan goes on after its `/`. */
const REGEX_MAX = 512;
/** How far before a `.push([` the bundler's name must be. */
const MARKER_WINDOW = 120;
const MARKER = /TURBOPACK|webpackChunk/;
const PUSH = ".push([";
/** A `/` starts a regex literal (not a division) after one of these: punctuation, or a keyword that takes an operand. */
const REGEX_AFTER = /(?:[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await))\s*$/;
/** A module id written in a chunk's text, after the separator before its factory (the fallback of moduleIdsOf). */
const BARE_ID_FACTORY = /[,[]\s*(\d{3,7}),\s*(?:\(|function\b|[A-Za-z_$][\w$]*=>)/g;

/**
 * The end offset (the closing `/`) of the regex literal that opens at `at`, or undefined when it does not close on its line. A class
 * `[...]` may hold a `/`; an escaped character is skipped.
 */
function regexEnd(text: string, at: number, limit: number): number | undefined {
  let inClass = false;
  for (let j = at + 1; j < limit; j++) {
    const c = text[j];
    if (c === "\n") return undefined;
    if (c === "\\") {
      j++;
    } else if (inClass) {
      if (c === "]") inClass = false;
    } else if (c === "[") {
      inClass = true;
    } else if (c === "/") {
      return j;
    }
  }
  return undefined;
}

/**
 * The top-level items of the group that opens at `open` (a `[` or `{`): the [start, end) offsets of the text between its commas.
 * Quoted strings are skipped. Undefined when the group does not close within MAX_SCAN characters.
 */
function topLevelItems(text: string, open: number): { items: [number, number][]; end: number } | undefined {
  const items: [number, number][] = [];
  const limit = Math.min(text.length, open + MAX_SCAN);
  // The characters the regex scans may read in this group: four times the text, at most MAX_SCAN. Real code reads far less, so a
  // pathological text cannot make the scan quadratic.
  let budget = Math.min(4 * text.length, MAX_SCAN);
  let depth = 0;
  let quote = "";
  let start = open + 1;
  for (let i = open; i < limit; i++) {
    const ch = text[i];
    if (quote !== "") {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "/" && REGEX_AFTER.test(text.slice(Math.max(0, i - 24), i))) {
      // A regex literal may hold brackets and quotes that are not code: it is skipped whole (its escaped \) is not a close).
      const regexLimit = Math.min(limit, i + REGEX_MAX);
      const end = regexEnd(text, i, regexLimit);
      budget -= (end ?? regexLimit) - i;
      if (budget <= 0) return undefined;
      if (end !== undefined) i = end;
    } else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) {
        items.push([start, i]);
        return { items, end: i };
      }
    } else if (ch === "," && depth === 1) {
      items.push([start, i]);
      start = i + 1;
    }
  }
  return undefined;
}

/** The text of an item with its surrounding whitespace removed, and the offset where that text starts. */
function trimmedAt(text: string, [start, end]: [number, number]): { value: string; at: number } {
  const raw = text.slice(start, end);
  const value = raw.trim();
  return { value, at: start + raw.indexOf(value) };
}

/** The numeric key of one entry of a webpack module object (`12345:function(){}` or `"678":(e)=>{}`), or undefined. */
function numericKeyOf(entry: string): string | undefined {
  const colon = entry.indexOf(":");
  if (colon <= 0) return undefined;
  const key = entry.slice(0, colon).trim().replace(/^["']|["']$/g, "");
  return /^\d+$/.test(key) ? key : undefined;
}

/** The module ids of one chunk text (see the file's comment). At most MAX_CHUNK_IDS, in the order the text gives them. */
export function moduleIdsOf(text: string): string[] {
  const ids: string[] = [];
  try {
    let at = text.indexOf(PUSH);
    for (let pushes = 0; at >= 0 && pushes < MAX_PUSHES && ids.length < MAX_CHUNK_IDS; pushes++) {
      const before = text.slice(Math.max(0, at - MARKER_WINDOW), at);
      const group = MARKER.test(before) ? topLevelItems(text, at + PUSH.length - 1) : undefined;
      if (group !== undefined) {
        for (const item of group.items) {
          const { value, at: valueAt } = trimmedAt(text, item);
          if (/^\d+$/.test(value)) {
            ids.push(value);
          } else if (value.startsWith("{")) {
            const object = topLevelItems(text, valueAt);
            for (const entry of object?.items ?? []) {
              const key = numericKeyOf(text.slice(entry[0], entry[1]));
              if (key !== undefined) ids.push(key);
            }
          }
          if (ids.length >= MAX_CHUNK_IDS) break;
        }
      }
      at = text.indexOf(PUSH, group?.end !== undefined ? group.end : at + 1);
    }
  } catch {
    // Unexpected text: the ids read so far stand (none is a claim without the manifest anyway).
  }
  // The fallback: when the group scan found fewer than two ids (a construct it could not follow), every bare id that starts a
  // factory in a bundler chunk counts. A false id only matters when the manifest names it.
  if (ids.length < 2 && MARKER.test(text)) {
    for (const match of text.matchAll(BARE_ID_FACTORY)) {
      if (ids.length >= MAX_CHUNK_IDS) break;
      if (!ids.includes(match[1])) ids.push(match[1]);
    }
  }
  return ids.slice(0, MAX_CHUNK_IDS);
}

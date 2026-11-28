// Names for the modules inside a chunk that has no source map, from a local Next.js build. The build's server folder holds one
// client-reference manifest per route (`.next/server/app/**/*client-reference-manifest.js`): each lists the client modules the
// route uses, with the module id the chunks define. The manifest is read as text and never run. Everything read is untrusted:
// names are length-capped and checked, and a missing or unreadable folder gives no names (the scan never fails for it).

import { readFile, readdir, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { basename, join, resolve } from "node:path";
import { MAX_SOURCE_NAME } from "../locate.js";
import { packageOf } from "./attribute.js";
import type { ModuleName } from "./findings.js";

/** The most names one chunk lists (project files first). */
export const NAMES_MAX = 8;
/** Caps on the manifest read: files visited, bytes read, one file's size, folder entries visited. */
export const MANIFEST_MAX_FILES = 2000;
export const MANIFEST_MAX_BYTES = 50 * 1024 * 1024;
const MANIFEST_MAX_FILE = 16 * 1024 * 1024;
const MAX_ENTRIES = 20000;
/** The longest span of one clientModules object that is read (characters). */
const MAX_BLOCK = 8 * 1024 * 1024;
const MAX_BLOCKS = 64;

/** One `"<path>": { "id": <id>` entry of a clientModules object. */
const ENTRY = /"((?:[^"\\]|\\.){1,1024})"\s*:\s*\{\s*"id"\s*:\s*(\d+|"(?:[^"\\]|\\.){1,256}")/g;
/** The part of a manifest key after the module path: " <module evaluation>", " [app-client] ...", " (ecmascript)". */
const KEY_SUFFIX = / (?:<|\[|\().*$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

/** The text of the balanced `{...}` that opens at `open`, string-aware. Undefined when it does not close within MAX_BLOCK. */
function balancedBlock(text: string, open: number): string | undefined {
  const limit = Math.min(text.length, open + MAX_BLOCK);
  let depth = 0;
  let quote = "";
  for (let i = open; i < limit; i++) {
    const ch = text[i];
    if (quote !== "") {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return undefined;
}

/**
 * The project path or package name of a manifest key, or undefined when the key is not a plain project file or a package.
 * `[project]/src/a.tsx <module evaluation>` gives `src/a.tsx`; a file under node_modules gives its package name.
 */
export function nameOfKey(key: string, root?: string): ModuleName | undefined {
  if (key.length > MAX_SOURCE_NAME || CONTROL.test(key)) return undefined;
  let rest = key;
  if (rest.startsWith("/")) {
    // An absolute path (a webpack build) names a file only inside the project root the build was read from.
    const base = root === undefined ? undefined : resolve(root);
    if (base === undefined || base === "/" || !rest.startsWith(`${base}/`)) return undefined;
    rest = rest.slice(base.length + 1);
  }
  const path = rest.replace(/^\[project\]\//, "").replace(KEY_SUFFIX, "");
  if (path === "" || path.startsWith("/") || path.startsWith("[") || path.split("/").includes("..")) return undefined;
  if (path.includes("node_modules/")) {
    const pkg = packageOf(path);
    return pkg === undefined ? undefined : { name: pkg.name, project: false };
  }
  return { name: path, project: true };
}

/** The `"chunks"` key of one entry, and an empty `[]` value right after it. The entry's text is capped and cut at its `}`. */
const CHUNKS_KEY = /"chunks"\s*:/;
const EMPTY_CHUNKS = /^"chunks"\s*:\s*\[\s*\]/;
const ENTRY_SPAN = 4096;

/**
 * The module id → name map of one manifest's text, and the names a route actually loads. A webpack build lists a module in every
 * route's manifest, with `"chunks":[]` on the routes that do not load it; so a name is listed only by an entry whose chunks array is not
 * empty. An entry with no `chunks` key at all counts as listed (an unknown format keeps the old behavior).
 */
export function scanClientManifest(text: string, root?: string): { names: Map<string, ModuleName>; listed: Set<string> } {
  const names = new Map<string, ModuleName>();
  const listed = new Set<string>();
  try {
    let from = 0;
    for (let block = 0; block < MAX_BLOCKS; block++) {
      const at = text.indexOf('"clientModules"', from);
      if (at < 0) break;
      const open = text.indexOf("{", at);
      const body = open < 0 ? undefined : balancedBlock(text, open);
      if (body === undefined) break;
      for (const match of body.matchAll(ENTRY)) {
        let key: string;
        let id: string;
        try {
          key = JSON.parse(`"${match[1]}"`) as string;
          id = match[2].startsWith('"') ? (JSON.parse(match[2]) as string) : match[2];
        } catch {
          continue;
        }
        const name = nameOfKey(key, root);
        if (name === undefined) continue;
        if (!names.has(id)) names.set(id, name);
        // The entry's own fields: from the end of its id to its first `}`, at most ENTRY_SPAN characters.
        const start = match.index + match[0].length;
        const fields = body.slice(start, Math.min(body.length, start + ENTRY_SPAN));
        const close = fields.indexOf("}");
        const own = close < 0 ? fields : fields.slice(0, close);
        const chunksKey = CHUNKS_KEY.exec(own);
        if (chunksKey === null || !EMPTY_CHUNKS.test(own.slice(chunksKey.index))) listed.add(name.name);
      }
      from = open + body.length;
    }
  } catch {
    // A manifest that does not parse gives the names read so far.
  }
  return { names, listed };
}

/** The module id → name map of one manifest's text. Only the clientModules objects are read; the first id wins. */
export function parseClientManifest(text: string, root?: string): Map<string, ModuleName> {
  return scanClientManifest(text, root).names;
}

/** What a project's Next.js build gives: the module names by id, and the file names of its client chunks. */
export interface NextBuild {
  names: Map<string, ModuleName>;
  chunkFiles: Set<string>;
}

/** The files under `dir` whose names match, at most `limit` folder entries visited. Errors give what was listed so far. */
async function filesUnder(dir: string, match: (name: string) => boolean, limit: number): Promise<string[]> {
  const found: string[] = [];
  let entries = 0;
  const walk = async (folder: string): Promise<void> => {
    const listed = await readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []);
    for (const entry of listed) {
      if (entries++ >= limit) return;
      const full = join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && match(entry.name)) found.push(full);
    }
  };
  await walk(dir);
  return found;
}

/**
 * The module names and the client chunk file names of a project's Next.js build, read once per run. Undefined when the folder has no
 * `.next/BUILD_ID` (no build, or not one `next build` wrote): then nothing is named. A served chunk is named only when its file name
 * is one of these chunk files (see namesOfChunk), so a stale build does not name another build's chunks.
 */
export async function readNextBuild(root: string): Promise<NextBuild | undefined> {
  try {
    if (!(await stat(join(root, ".next", "BUILD_ID"))).isFile()) return undefined;
  } catch {
    return undefined;
  }
  const names = new Map<string, ModuleName>();
  // Each route's manifest lists the modules the route uses: the count per module name, and the manifests read (the routes).
  const listedBy = new Map<string, number>();
  let routes = 0;
  let bytes = 0;
  try {
    const manifests = await filesUnder(join(root, ".next", "server", "app"), (name) => name.endsWith("client-reference-manifest.js"), MANIFEST_MAX_FILES * 2);
    for (const file of manifests.slice(0, MANIFEST_MAX_FILES)) {
      try {
        const size = (await stat(file)).size;
        if (size > MANIFEST_MAX_FILE || bytes + size > MANIFEST_MAX_BYTES) continue;
        bytes += size;
        const scan = scanClientManifest(await readFile(file, "utf8"), root);
        routes++;
        for (const [id, name] of scan.names) if (!names.has(id)) names.set(id, name);
        for (const listed of scan.listed) listedBy.set(listed, (listedBy.get(listed) ?? 0) + 1);
      } catch {
        // An unreadable manifest gives no names; the scan goes on.
      }
    }
  } catch {
    // No server folder: no names from manifests.
  }
  const withRoutes = new Map([...names].map(([id, m]) => [id, routes === 0 ? m : { ...m, routes: { listed: listedBy.get(m.name) ?? 0, of: routes } }] as const));
  const chunks = await filesUnder(join(root, ".next", "static", "chunks"), (name) => name.endsWith(".js"), MAX_ENTRIES).catch((): string[] => []);
  return { names: withRoutes, chunkFiles: new Set(chunks.map((file) => basename(file))) };
}

/** The file name a served URL names (its last path segment, decoded), or undefined when there is none. */
export function servedNameOf(url: string): string | undefined {
  try {
    const last = new URL(url).pathname.split("/").filter((part) => part !== "").pop();
    return last === undefined ? undefined : decodeURIComponent(last);
  } catch {
    return undefined;
  }
}

/**
 * The names of a served chunk: its module ids named from the build, but only when the chunk's file name is one of the build's
 * chunk files. A chunk the build does not hold (another build, a renamed file) gets no names.
 */
export function namesOfChunk(url: string, ids: readonly string[], build: NextBuild): ModuleName[] | undefined {
  const served = servedNameOf(url);
  if (served === undefined || !build.chunkFiles.has(served)) return undefined;
  return namesFor(ids, build.names);
}

/**
 * The folder whose build names the modules of a run, from its options: the given --root (or the cwd when only --dev is given), resolved
 * against the cwd. Undefined when neither flag is given: then nothing is named.
 */
export function moduleRootOf(opts: { dev?: string; root?: string }, cwd: string): string | undefined {
  if (opts.dev === undefined && opts.root === undefined) return undefined;
  return resolve(cwd, opts.root ?? ".");
}

/** The names of the module ids a chunk defines, project files first, each once, at most NAMES_MAX. Undefined when none is known. */
export function namesFor(ids: readonly string[], names: ReadonlyMap<string, ModuleName>): ModuleName[] | undefined {
  const found: ModuleName[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const hit = names.get(id);
    if (hit === undefined || seen.has(hit.name)) continue;
    seen.add(hit.name);
    found.push(hit);
  }
  if (found.length === 0) return undefined;
  found.sort((a, b) => Number(b.project) - Number(a.project));
  return found.slice(0, NAMES_MAX);
}

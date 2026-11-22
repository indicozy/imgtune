// Names for the modules inside a chunk that has no source map, from a local Next.js build. The build's server folder holds one
// client-reference manifest per route (`.next/server/app/**/*client-reference-manifest.js`): each lists the client modules the
// route uses, with the module id the chunks define. The manifest is read as text and never run. Everything read is untrusted:
// names are length-capped and checked, and a missing or unreadable folder gives no names (the scan never fails for it).

import { readFile, readdir, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { join } from "node:path";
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
export function nameOfKey(key: string): ModuleName | undefined {
  if (key.length > MAX_SOURCE_NAME || CONTROL.test(key)) return undefined;
  const path = key.replace(/^\[project\]\//, "").replace(KEY_SUFFIX, "");
  if (path === "" || path.startsWith("/") || path.startsWith("[") || path.split("/").includes("..")) return undefined;
  if (path.includes("node_modules/")) {
    const pkg = packageOf(path);
    return pkg === undefined ? undefined : { name: pkg.name, project: false };
  }
  return { name: path, project: true };
}

/** The module id → name map of one manifest's text. Only the clientModules objects are read; the first id wins. */
export function parseClientManifest(text: string): Map<string, ModuleName> {
  const out = new Map<string, ModuleName>();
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
        const name = nameOfKey(key);
        if (name !== undefined && !out.has(id)) out.set(id, name);
      }
      from = open + body.length;
    }
  } catch {
    // A manifest that does not parse gives the names read so far.
  }
  return out;
}

/** The module names of a project's Next.js build (`.next/server/app`), read once per run. Empty when there is no build. */
export async function readNextModules(root: string): Promise<Map<string, ModuleName>> {
  const out = new Map<string, ModuleName>();
  let files = 0;
  let bytes = 0;
  let entries = 0;
  const walk = async (dir: string): Promise<void> => {
    const listed = await readdir(dir, { withFileTypes: true }).catch((): Dirent[] => []);
    for (const entry of listed) {
      if (files >= MANIFEST_MAX_FILES || bytes >= MANIFEST_MAX_BYTES || entries++ >= MAX_ENTRIES) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith("client-reference-manifest.js")) {
        files++;
        try {
          const size = (await stat(full)).size;
          if (size > MANIFEST_MAX_FILE || bytes + size > MANIFEST_MAX_BYTES) continue;
          bytes += size;
          for (const [id, name] of parseClientManifest(await readFile(full, "utf8"))) if (!out.has(id)) out.set(id, name);
        } catch {
          // An unreadable manifest gives no names; the scan goes on.
        }
      }
    }
  };
  try {
    await walk(join(root, ".next", "server", "app"));
  } catch {
    // No build folder: no names.
  }
  return out;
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

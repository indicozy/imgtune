/// <reference lib="dom" />
// The dev-server index's per-page reads (6.3). The browser side (readOwnerFilesInPage) runs once per view, after the scan's own
// reads: it walks every element with a box (capped), and reads each framework's dev metadata: React fibers (the owner chain of
// each element, with the frames of its _debugStack), Astro's data-astro-source-file attributes, Vue's __vueParentComponent chain
// (type.__file), and Svelte's __svelte_meta.loc.file up the parents. Each owner is kept once. The Node side resolves the owners
// (their frames through the source maps, the chunk maps of the page's scripts and styles) and returns the project files of one
// page. The page script is self-contained: Playwright serialises the function, so it names no import.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { join, posix, relative } from "node:path";
import { ownerSourceOf, projectSourcePath, type OwnerTrace, type SourceMapData, type StackFrame } from "../locate.js";

/** Elements with a box that the owner read visits per view (the cap of 6.3). */
export const INDEX_ELEMENT_CAP = 5000;
/** Distinct owners kept per view (the chain of each element is kept once). */
export const INDEX_OWNER_CAP = 2000;
/** Chunk URLs kept per view. */
export const INDEX_CHUNK_CAP = 500;

/** One view's raw reads: the React owners, the Astro/Vue/Svelte file strings, and the script and style URLs the page loaded. */
export interface PageOwnerRead {
  owners: OwnerTrace[];
  files: string[];
  chunks: string[];
  /** Elements with a box that were visited (at most INDEX_ELEMENT_CAP). */
  elements: number;
}

/**
 * The browser side of the owner read: one call per view. Self-contained (Playwright serialises the function), so nothing it uses
 * may come from outside its body. It returns plain data only.
 */
export function readOwnerFilesInPage(caps: { elements: number; owners: number; chunks: number }): PageOwnerRead {
  const NOT_APP = /node_modules|react-dom|react-server|react\/jsx|next[\/_.-]dist|scheduler|webpack\/runtime|turbopack/i;
  const FRAME = /((?:https?|file|webpack-internal|turbopack):\/\/[^\s)]+?):(\d+):(\d+)/g;
  const appFrames = (stack: string | undefined): { url: string; line: number; col: number }[] => {
    const out: { url: string; line: number; col: number }[] = [];
    for (const m of (stack ?? "").matchAll(FRAME)) {
      if (NOT_APP.test(m[1])) continue;
      out.push({ url: m[1], line: Number(m[2]), col: Number(m[3]) });
      if (out.length === 4) break;
    }
    return out;
  };
  interface Fiber {
    type?: unknown;
    return?: Fiber | null;
    _debugOwner?: Fiber | null;
    _debugStack?: { stack?: string } | null;
    _debugSource?: { fileName?: string; lineNumber?: number } | null;
  }
  const typeName = (t: unknown): string | undefined => {
    if (!t || typeof t === "string") return undefined;
    if (typeof t === "function") return (t as { displayName?: string }).displayName || (t as { name?: string }).name || undefined;
    const o = t as { displayName?: string; render?: unknown; type?: unknown };
    if (o.displayName) return o.displayName;
    if (typeof o.render === "function") return (o.render as { name?: string }).name || undefined;
    return typeof o.type === "function" ? (o.type as { name?: string }).name || undefined : undefined;
  };
  const stackName = (stack: string | undefined): string | undefined => /\n\s+at ([A-Z][\w$]*) \(/.exec(stack ?? "")?.[1];

  const owners: OwnerTrace[] = [];
  const ownerKeys = new Set<string>();
  const fibers = new WeakSet<object>();
  const files = new Set<string>();
  const vueSeen = new WeakSet<object>();
  const svelteSeen = new WeakSet<object>();
  const chunks = new Set<string>();
  let elements = 0;

  for (const el of Array.from(document.querySelectorAll("*"))) {
    if (elements >= caps.elements) break;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    elements++;

    // Astro (dev): the source file of each component that rendered the element.
    const astro = el.getAttribute("data-astro-source-file");
    if (astro) files.add(astro);

    // Vue (dev): the component instances above the element, nearest first; each instance is walked once.
    let inst = (el as unknown as { __vueParentComponent?: { type?: { __file?: string }; parent?: unknown } }).__vueParentComponent;
    for (let hops = 0; inst && !vueSeen.has(inst) && hops < 200; hops++) {
      vueSeen.add(inst);
      if (typeof inst.type?.__file === "string") files.add(inst.type.__file);
      inst = inst.parent as typeof inst;
    }

    // Svelte (dev): the element's own loc, then its parents' (each element is walked once).
    let node: Element | null = el;
    for (let hops = 0; node && !svelteSeen.has(node) && hops < 200; hops++) {
      svelteSeen.add(node);
      const file = (node as unknown as { __svelte_meta?: { loc?: { file?: unknown } } }).__svelte_meta?.loc?.file;
      if (typeof file === "string") files.add(file);
      node = node.parentElement;
    }

    // React: the element's fiber, then each owner up the chain. A fiber already walked stops the walk (its owners are kept).
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let cur = key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
    for (let hops = 0; cur && !fibers.has(cur) && hops < 200; hops++) {
      fibers.add(cur);
      const name = typeName(cur.type) ?? stackName(cur._debugStack?.stack);
      const component = name !== undefined && /^[A-Z]/.test(name) ? name : undefined;
      const frames = appFrames(cur._debugStack?.stack);
      const src = cur._debugSource;
      const source = src?.fileName ? { file: src.fileName, line: src.lineNumber ?? 0 } : undefined;
      if ((component !== undefined || frames.length > 0 || source !== undefined) && owners.length < caps.owners) {
        const ownerKey = JSON.stringify([component ?? null, source ?? null, frames]);
        if (!ownerKeys.has(ownerKey)) {
          ownerKeys.add(ownerKey);
          owners.push({ name: component, source, frames });
        }
      }
      cur = cur._debugOwner ?? cur.return ?? null;
    }
  }

  // The scripts and styles the page loaded (every initiator: the bundle, its lazy chunks, the stylesheets).
  // A dev server's module URL (src/Header.astro?astro&type=script) is a script whose name is no .js: its initiator says so.
  for (const entry of performance.getEntriesByType("resource")) {
    if (chunks.size >= caps.chunks) break;
    const initiator = (entry as PerformanceResourceTiming).initiatorType;
    if (initiator === "script" || /\.(?:m?js|css)(?:[?#]|$)/i.test(entry.name)) chunks.add(entry.name);
  }

  return { owners, files: [...files], chunks: [...chunks], elements };
}

/** The browser caps the owner read takes (INDEX_ELEMENT_CAP and the rest). */
export const INDEX_CAPS = { elements: INDEX_ELEMENT_CAP, owners: INDEX_OWNER_CAP, chunks: INDEX_CHUNK_CAP };

/**
 * A framework's file string (an absolute path, a file: URL, or a project-relative one) as a project path. An absolute path under
 * the project folder is taken relative to it; any other absolute path keeps only its part from an app folder on (projectSourcePath).
 */
export function projectFileOf(raw: string, projectDir: string | undefined): string | undefined {
  if (raw.startsWith("/") && projectDir !== undefined && raw.startsWith(`${projectDir}/`)) {
    return projectSourcePath(relative(projectDir, raw));
  }
  return projectSourcePath(raw.startsWith("/") ? `file://${raw}` : raw);
}

/**
 * The project file a dev server serves at a same-origin module URL: Vite (and Astro, Nuxt and SvelteKit dev on Vite) serve each
 * module at its path from the project root, so `/src/Header.astro?astro&type=script` is `src/Header.astro`. There is no source
 * map to read for these, so the URL itself is the source. Undefined for another origin, a virtual or dependency module, or a file
 * that is not source.
 */
export function moduleFileOf(url: string, origin: string, projectDir?: string, exists?: (rel: string) => boolean): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.origin !== origin) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  // A file outside the app folder is served at /@fs/<absolute path> (Nuxt under its /_nuxt/ prefix): its path from the app folder
  // (it may climb to the repository).
  const fsPath = path.replace(/^\/_nuxt(?=\/@fs\/)/, "");
  if (fsPath.startsWith("/@fs/")) return projectDir === undefined ? undefined : fromAbsolute(fsPath.slice("/@fs".length), projectDir);
  if (!path.startsWith("/") || /^\/(?:@|__|node_modules\/|_next\/|_astro\/)/.test(path)) return undefined;
  if (exists === undefined) return projectSourcePath(path.slice(1));
  // With the disk to check: the URL's path, or Nuxt's /_nuxt/ path under app/ (or src/), that is a file of the project. A folder
  // a tool generates (a dot folder such as .nuxt/) is not a source.
  const rel = path.slice(1).replace(/^_nuxt\//, "");
  if (rel.split("/").some((part) => part.startsWith("."))) return undefined;
  for (const candidate of [rel, `app/${rel}`, `src/${rel}`]) {
    if (exists(candidate)) return projectSourcePath(candidate);
  }
  return undefined;
}

/** A source file's name from an absolute path, relative to the app folder (it may start with "../" for a file beside it). */
function fromAbsolute(absolute: string, projectDir: string): string | undefined {
  if (!absolute.startsWith("/") || absolute.includes("/node_modules/") || !SOURCE_NAME.test(absolute)) return undefined;
  const rel = posix.relative(projectDir, absolute);
  if (rel === "" || rel.includes("node_modules") || rel.split("/").some((part) => part.startsWith(".") && part !== "..")) return undefined;
  return rel;
}

/** The file names a bundle's map may name: scripts, styles and component formats. */
const SOURCE_NAME = /\.(?:[cm]?[jt]sx?|mdx?|css|scss|sass|less|vue|svelte|astro)$/i;
/** A source name with a scheme (webpack://, turbopack://, file:, ...). */
const SCHEMED = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The project file a map's source names, read the way a source map reads it: a source with a scheme is kept as the scheme's
 * project path (webpack:// and file: names); any other source is relative to the map's own URL (Vite writes `reactUtils.ts` for a
 * module served at /@fs/…/packages/ui/reactUtils.ts.map). Undefined for a file outside the origin of the map.
 */
export function sourceFileOf(source: string, mapUrl: string, projectDir?: string): string | undefined {
  const schemed = SCHEMED.test(source);
  let resolved: URL;
  try {
    resolved = schemed ? new URL(source) : new URL(source, mapUrl);
  } catch {
    return undefined;
  }
  if (resolved.protocol === "file:") return fileSourceOf(resolved.href, projectDir);
  if (schemed && !/^https?:/i.test(source)) return projectSourcePath(source);
  return moduleFileOf(resolved.href, new URL(mapUrl).origin, projectDir);
}

/**
 * A file: source's project path: from the project folder when the file is under it (so the folder's own name is not read as an
 * app folder), else by projectSourcePath's app-folder rule.
 */
function fileSourceOf(href: string, projectDir?: string): string | undefined {
  if (projectDir !== undefined) {
    let absolute: string;
    try {
      absolute = fileURLToPath(href);
    } catch {
      return undefined;
    }
    if (absolute.startsWith(`${projectDir}/`)) return projectSourcePath(posix.relative(projectDir, absolute));
  }
  return projectSourcePath(href);
}

/**
 * Project files of one view's owners (through their frames and source maps, or, for a dev server's module frames, through the
 * module URL) and of its framework file strings, distinct.
 */
export async function ownerFilesOf(
  read: PageOwnerRead,
  loadMap: (chunk: string) => Promise<SourceMapData | undefined>,
  projectDir?: string,
  origin?: string,
  exists?: (rel: string) => boolean,
): Promise<string[]> {
  const out = new Set<string>();
  for (const owner of read.owners) {
    const found = await ownerSourceOf(owner, loadMap);
    if (found) {
      out.add(found.file);
      continue;
    }
    if (origin === undefined) continue;
    for (const frame of owner.frames) {
      const file = moduleFileOf(frame.url, origin, projectDir, exists);
      if (file !== undefined) {
        out.add(file);
        break;
      }
    }
  }
  for (const raw of read.files) {
    const file = projectFileOf(raw, projectDir);
    if (file !== undefined) out.add(file);
  }
  return [...out];
}

/** The namespace of a webpack source name (`webpack://<package>/...`): a scoped package keeps its scope. */
const WEBPACK_NAMESPACE = /^webpack(?:-internal)?:\/\/((?:@[^/]+\/)?[^/]+)\//;

/**
 * The names of the packages a project depends on (its package.json's dependency maps). A bundle names a dependency's own files
 * `webpack://<package>/...` (Next's devtools are `webpack://next/...`), which carries no node_modules folder: these are dropped.
 */
export async function dependencyNamesOf(root: string): Promise<Set<string>> {
  const names = new Set<string>();
  try {
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as Record<string, unknown>;
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const map = manifest[key];
      if (map !== null && typeof map === "object") for (const name of Object.keys(map)) names.add(name);
    }
  } catch {
    // No readable package.json: no dependency is known, so none is dropped by name.
  }
  return names;
}

/**
 * The project files of the chunks a page loaded: the sources of each chunk's map (the chunk's own map, through loadMap). A
 * runtime module, a virtual module, a node_modules file and a file of a declared dependency are dropped. `mapped` counts the
 * chunks whose map was read (the sources flag of the index).
 */
export async function chunkFilesOf(
  chunks: string[],
  loadMap: (chunk: string) => Promise<SourceMapData | undefined>,
  options: { origin?: string; projectDir?: string; dependencies?: ReadonlySet<string>; exists?: (rel: string) => boolean } = {},
): Promise<{ files: string[]; mapped: number }> {
  const { origin, projectDir, dependencies = new Set<string>(), exists } = options;
  const out = new Set<string>();
  let mapped = 0;
  for (const chunk of chunks) {
    const map = await loadMap(chunk);
    if (map === undefined) {
      // A dev server's module with no map is its own source: its URL is its path (see moduleFileOf). A module with a map is named by
      // the map, which is the authority: a dev server may serve a directory under a prefix (Nuxt's /_nuxt/ for app/).
      const module = origin === undefined ? undefined : moduleFileOf(chunk, origin, projectDir, exists);
      if (module !== undefined) out.add(module);
      continue;
    }
    mapped++;
    for (const source of map.sources) {
      const namespace = WEBPACK_NAMESPACE.exec(source)?.[1];
      if (namespace !== undefined && dependencies.has(namespace)) continue;
      const file = sourceFileOf(source, chunk, projectDir);
      if (file !== undefined) out.add(file);
    }
  }
  return { files: [...out], mapped };
}

/** The index's read of one page: its project files and the body digests (sha256) of the images, media and fonts it loaded. */
export interface PageIndex {
  owners: string[];
  chunks: string[];
  digests: string[];
  sources: { owners: boolean; chunkMaps: boolean };
}

/** The sha256 (hex) of a response body: the digest the asset join matches against the repository's files. */
export function digestOfBody(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

/** A font response (by its content type or its file name): read for its digest only. */
export function isFontResponse(url: string, contentType: string | undefined): boolean {
  if ((contentType ?? "").toLowerCase().startsWith("font/")) return true;
  if (/^application\/(?:x-font-[\w-]+|font-woff2?|vnd\.ms-fontobject)/i.test(contentType ?? "")) return true;
  return /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(url);
}

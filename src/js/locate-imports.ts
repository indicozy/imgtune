// The import locators of the JS and CSS findings (audit and check runs with a project root): a never-runs module gets the
// first static importer of that module in the project, and a never-runs package the first project file that imports it, each
// with the line of that import. Source files are read from the project root only, and only files the import graph reads.

import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { buildReverseGraph, isScannable, makeResolver, readTsconfig, scanImports, type ImportRef, type ReverseGraph } from "../diff/imports.js";
import type { ResourceFinding } from "../resources/types.js";

/** Folders that hold no project source (build output, dependencies, caches, version control). */
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", ".next", ".turbo", ".cache", "coverage", "vendor"]);
/** Largest source file read for an import: a bigger one is skipped (its imports are not located). */
const MAX_READ = 2 * 1024 * 1024;
/** Most files listed under the root: a project beyond this is located from the first ones listed. */
const MAX_FILES = 50_000;

/** The scannable source files under `root`, as POSIX paths relative to it, sorted. */
export async function listSourceFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    if (found.length >= MAX_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= MAX_FILES) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full);
      } else if (entry.isFile() && isScannable(entry.name)) {
        found.push(relative(root, full).split(sep).join("/"));
      }
    }
  };
  await walk(root);
  return found.sort();
}

/** A file's text, or "" when it is missing, too large, or unreadable (its imports are then not located). */
async function textOf(root: string, file: string): Promise<string> {
  try {
    const path = join(root, file);
    if ((await stat(path)).size > MAX_READ) return "";
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

/** The package a specifier names (`chart.js/auto` names `chart.js`), or undefined for a relative or absolute path. */
function packageOfSpecifier(specifier: string): string | undefined {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return undefined;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/**
 * Fills the `locator` of the never-runs findings in place, when the project has the file or package. Module findings (a project
 * path) use the first direct static importer that resolves to the module; package findings use the first project file with a
 * static import of the package. A finding with no import found keeps no locator.
 */
export async function locateImports(findings: ResourceFinding[], root: string): Promise<void> {
  const never = findings.filter((f) => f.id.startsWith("js:never:"));
  if (never.length === 0) return;
  const files = await listSourceFiles(root);
  const known = new Set(files);
  const tsconfig = await readTsconfig(root);
  const resolver = makeResolver(root, known, tsconfig);
  const refsCache = new Map<string, Promise<ImportRef[]>>();
  const refsOf = (file: string): Promise<ImportRef[]> => {
    let pending = refsCache.get(file);
    if (pending === undefined) {
      pending = textOf(root, file).then((text) => scanImports(file, text));
      refsCache.set(file, pending);
    }
    return pending;
  };
  let graph: ReverseGraph | undefined;
  for (const finding of never) {
    const pkg = typeof finding.details?.package === "string" ? finding.details.package : undefined;
    if (pkg !== undefined) {
      for (const file of files) {
        const ref = (await refsOf(file)).find((r) => r.kind === "static" && packageOfSpecifier(r.specifier) === pkg);
        if (ref !== undefined) {
          finding.locator = { file, line: ref.line };
          break;
        }
      }
      continue;
    }
    const module = typeof finding.details?.module === "string" ? finding.details.module : undefined;
    if (module === undefined || module.startsWith("pkg:") || !known.has(module)) continue;
    graph ??= await buildReverseGraph(root, files, (file) => textOf(root, file), tsconfig);
    const direct = [...(graph.importers.get(module) ?? [])].sort();
    for (const importer of direct) {
      const ref = (await refsOf(importer)).find((r) => r.kind === "static" && resolver.resolve(r.specifier, importer) === module);
      if (ref !== undefined) {
        finding.locator = { file: importer, line: ref.line };
        break;
      }
    }
  }
}

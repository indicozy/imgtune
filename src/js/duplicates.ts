// Duplicate code on one page: a package at two or more versions (across the page's chunks), or the same module in two or
// more chunks. The saving is the bytes of every copy except the largest, since one copy would serve all of them. Pure.

import type { ModuleUnused } from "./attribute.js";

/** One copy of a module: the chunk it is in, its version when known, and its bytes in that chunk. */
export interface DuplicateCopy {
  chunkUrl: string;
  version?: string;
  totalBytes: number;
}

export interface Duplicate {
  /** "versions": one package at two or more versions on the page. "chunks": the same module in two or more chunks. */
  kind: "versions" | "chunks";
  /** The module name: "pkg:<name>" for a package, the project path for a project file. */
  module: string;
  package?: string;
  /** The distinct versions, sorted (kind "versions"). */
  versions?: string[];
  /** The distinct chunks the copies are in, in the order they were given. */
  chunks: string[];
  copies: DuplicateCopy[];
  /** The bytes of all copies except the largest. */
  savedBytes: number;
}

/**
 * The duplicates of one page. Copies are grouped by module name, so a package's versions meet in one group. A group with two
 * or more distinct versions of one package is "versions"; otherwise a group in two or more chunks is "chunks". The findings
 * are sorted by the bytes they save.
 */
export function duplicatePackages(modulesPerChunk: { chunkUrl: string; modules: ModuleUnused[] }[]): Duplicate[] {
  const groups = new Map<string, { module: ModuleUnused; copies: DuplicateCopy[] }>();
  for (const { chunkUrl, modules } of modulesPerChunk) {
    for (const entry of modules) {
      const group = groups.get(entry.module) ?? { module: entry, copies: [] };
      group.copies.push({
        chunkUrl,
        ...(entry.version !== undefined ? { version: entry.version } : {}),
        totalBytes: entry.totalBytes,
      });
      groups.set(entry.module, group);
    }
  }
  const found: Duplicate[] = [];
  for (const [module, { module: sample, copies }] of groups) {
    const chunks = [...new Set(copies.map((c) => c.chunkUrl))];
    const versions = [...new Set(copies.flatMap((c) => (c.version !== undefined ? [c.version] : [])))].sort();
    const kind = sample.package !== undefined && versions.length >= 2 ? "versions" : chunks.length >= 2 ? "chunks" : undefined;
    if (kind === undefined) continue;
    const sizes = copies.map((c) => c.totalBytes);
    const total = sizes.reduce((sum, bytes) => sum + bytes, 0);
    found.push({
      kind,
      module,
      ...(sample.package !== undefined ? { package: sample.package } : {}),
      ...(kind === "versions" ? { versions } : {}),
      chunks,
      copies,
      savedBytes: total - Math.max(...sizes),
    });
  }
  return found.sort((a, b) => b.savedBytes - a.savedBytes || a.module.localeCompare(b.module));
}

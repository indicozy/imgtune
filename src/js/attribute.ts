// Module attribution for unused JS and CSS: each file's unused ranges, mapped through the file's source map, name the
// module the bytes came from (a project file, or a package at its version), so a finding can name it. Pure: the caller
// reads the text and the map. Without a map the file is one module. Source names come from the scanned site, so a package
// name or version that is not a plain npm one is not trusted: those bytes go to the file's own bucket.

import { MAX_SOURCE_NAME, originalPosition, projectPath, type SourceMapData } from "../locate.js";
import type { FileCoverage } from "./coverage.js";

/** Bytes of one source module in one file: all of its bytes and the unused ones. */
export interface ModuleUnused {
  /** A project path (projectPath), "pkg:<name>" for a package in node_modules, or the file URL for bytes with no module. */
  module: string;
  totalBytes: number;
  unusedBytes: number;
  package?: string;
  version?: string;
}

/** A package a source name belongs to, with its version when pnpm's .pnpm folder gives one. */
export interface PackageRef {
  name: string;
  version?: string;
}

/** The longest package name npm allows. */
const MAX_NAME = 214;
const MAX_VERSION = 64;
/** An npm package name: optionally scoped (@scope/name), lowercase letters are the norm but legacy names may have capitals. */
const NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
/** A plain semver (x.y.z with an optional pre-release or build tag). Ranges and tags such as "latest" are not versions. */
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9a-z.+-]+)?$/i;
/** The folder pnpm writes for a package: `name@version` (a scope as `@scope+name`), then `_peer@version` suffixes. */
const PNPM_DIR = /^(@[^+/@]+\+)?([^@/]+)@([^_/]+)/;

const validName = (name: string): boolean => name.length <= MAX_NAME && NAME.test(name);
const validVersion = (version: string): boolean => version.length <= MAX_VERSION && VERSION.test(version);

/**
 * The package a source name is in: the segment after its innermost node_modules folder (two segments for a scope). The
 * version comes from the `.pnpm/<name>@<version>` folder right above it, when that folder is for the same package. Undefined
 * when the source is not in node_modules or its name is not a plain npm name.
 */
export function packageOf(source: string): PackageRef | undefined {
  const segments = source.split("/");
  let at = -1;
  for (let i = segments.length - 2; i >= 0; i--) {
    if (segments[i] === "node_modules") {
      at = i;
      break;
    }
  }
  if (at < 0) return undefined;
  const rest = segments.slice(at + 1);
  const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1] ?? ""}` : rest[0];
  if (!validName(name)) return undefined;
  const version = pnpmVersion(segments, at, name);
  return version === undefined ? { name } : { name, version };
}

/** The version in the pnpm folder above a node_modules package, when that folder names the same package. */
function pnpmVersion(segments: string[], at: number, name: string): string | undefined {
  if (at < 2 || segments[at - 2] !== ".pnpm") return undefined;
  const match = PNPM_DIR.exec(segments[at - 1]);
  if (match === null) return undefined;
  const dirName = match[1] !== undefined ? `${match[1].slice(0, -1)}/${match[2]}` : match[2];
  if (dirName !== name || !validVersion(match[3])) return undefined;
  return match[3];
}

/** Where a source name's bytes go: the key that groups them, the module name, and the package and version. */
export interface ModuleRef {
  key: string;
  module: string;
  package?: string;
  version?: string;
}

/**
 * The module a source name belongs to: a package (at its version, so two versions stay apart), or a project file (its
 * projectPath). Undefined for anything else (a bundler runtime, a CSS source, an invalid package path): those bytes are
 * the file's own.
 */
export function moduleOf(source: string): ModuleRef | undefined {
  if (source.length > MAX_SOURCE_NAME) return undefined;
  const pkg = packageOf(source);
  if (pkg !== undefined) {
    return {
      key: `pkg:${pkg.name}@${pkg.version ?? ""}`,
      module: `pkg:${pkg.name}`,
      package: pkg.name,
      ...(pkg.version !== undefined ? { version: pkg.version } : {}),
    };
  }
  if (source.includes("node_modules")) return undefined;
  const path = projectPath(source);
  return path === undefined ? undefined : { key: `src:${path}`, module: path };
}

/** The per-module running totals while the file is walked. */
interface Tally extends ModuleUnused {
  key: string;
}

/**
 * The bytes of one file per source module, with the unused share. Without a map the whole file is one entry (module = the
 * file URL). With a map each generated line is walked once: a sourced segment covers the code units up to the next sourced
 * segment on the same line (the same rule as originalPosition, where a segment with no source does not end the span), and
 * bytes before the first sourced segment, or on a line with none, are the file's own. Nothing carries across lines.
 * Unused ranges are matched with one pointer, since the walk visits the code units in order.
 */
export function attributeUnused(file: FileCoverage, source: string, map: SourceMapData | undefined): ModuleUnused[] {
  if (map === undefined) {
    return [{ module: file.url, totalBytes: file.totalBytes, unusedBytes: Math.max(0, file.totalBytes - file.usedBytes) }];
  }
  const gaps = [...file.unusedRanges].sort((a, b) => a.start - b.start);
  const tallies = new Map<string, Tally>();
  const refBySource = new Map<number, ModuleRef | undefined>();
  let gap = 0;

  const unusedWithin = (start: number, end: number): number => {
    while (gap < gaps.length && gaps[gap].end <= start) gap++;
    let sum = 0;
    for (let k = gap; k < gaps.length && gaps[k].start < end; k++) {
      sum += Math.min(end, gaps[k].end) - Math.max(start, gaps[k].start);
    }
    return sum;
  };
  const count = (sourceIndex: number | undefined, start: number, end: number): void => {
    if (end <= start) return;
    let ref: ModuleRef | undefined;
    if (sourceIndex !== undefined) {
      if (!refBySource.has(sourceIndex)) refBySource.set(sourceIndex, moduleOf(map.sources[sourceIndex] ?? ""));
      ref = refBySource.get(sourceIndex);
    }
    const fileTally: ModuleRef = { key: `file:${file.url}`, module: file.url };
    const target = ref ?? fileTally;
    const tally = tallies.get(target.key) ?? { ...target, totalBytes: 0, unusedBytes: 0 };
    tally.totalBytes += end - start;
    tally.unusedBytes += unusedWithin(start, end);
    tallies.set(target.key, tally);
  };

  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
  starts.forEach((lineStart, line) => {
    const lineEnd = line + 1 < starts.length ? starts[line + 1] : source.length;
    const at = (column: number): number => lineStart + Math.min(column, lineEnd - lineStart);
    const sourced = (map.lines.lineAt(line) ?? []).filter((s) => s.length >= 4).sort((a, b) => a[0] - b[0]);
    if (sourced.length === 0) {
      count(undefined, lineStart, lineEnd);
      return;
    }
    count(undefined, lineStart, at(sourced[0][0]));
    sourced.forEach((segment, j) => {
      const end = j + 1 < sourced.length ? at(sourced[j + 1][0]) : lineEnd;
      count(segment[1], at(segment[0]), end);
    });
  });

  return [...tallies.values()]
    .filter((t) => t.totalBytes > 0)
    .map(({ key: _key, ...entry }) => entry)
    .sort((a, b) => b.unusedBytes - a.unusedBytes || a.module.localeCompare(b.module));
}

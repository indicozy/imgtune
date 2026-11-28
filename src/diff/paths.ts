// The one place the diff check normalises a path (paths.ts). Every path the diff compares is repo-relative (the git top level is
// the base): git's changed files, the tracked files, the import graph, and the index's keys and the scanned items' files once they
// are mapped here. A project in a sub-folder (a monorepo app in docs/) names its files relative to its own folder (the dev server
// serves src/x.svelte), so the app folder (`appDir`) joins them to the repo base. appDir is "" when the project is the repository.
// Pure functions over strings and the tracked set.
import { posix, relative, sep } from "node:path";
import type { ProjectIndex } from "./index-file.js";

/** How many index keys inferAppDir samples (the rest add no evidence). */
const INFER_SAMPLE = 300;

/** A repo-relative path with no leading "./" and no "..", or the same path when it cannot be normalised. */
function cleanOf(path: string): string {
  return path.replace(/^\.\//, "").replace(/\/+$/, "");
}

/**
 * The app-relative path of a repo-relative file, or undefined when the file is not inside the app folder. With appDir "" every
 * file is inside, and the path is returned as it is.
 */
export function appPathOf(repoPath: string, appDir: string): string | undefined {
  if (appDir === "") return repoPath;
  if (repoPath === appDir) return undefined;
  return repoPath.startsWith(`${appDir}/`) ? repoPath.slice(appDir.length + 1) : undefined;
}

/**
 * The repo-relative path of a name that a project (an index key, an item's file, a changed path) gives. The name is taken as it is
 * when it is a tracked file, or already starts with the app folder. Otherwise it is joined to the app folder when that joined path is
 * tracked, or when `app` says a project-relative name is the default (an index key or a source name of an app's dev server). With
 * `keep`, a name that is no tracked file is kept as it is (a changed file deleted in the change, or a file outside the app). Undefined
 * when the joined name climbs above the repo.
 */
export function repoPathOf(name: string, appDir: string, tracked: ReadonlySet<string>, unknown: "keep" | "app"): string | undefined {
  if (appDir === "") return name;
  const clean = cleanOf(name);
  if (tracked.has(clean)) return clean;
  if (clean === appDir || clean.startsWith(`${appDir}/`)) return clean;
  const joined = posix.join(appDir, clean);
  if (joined === ".." || joined.startsWith("../") || posix.isAbsolute(joined)) return unknown === "keep" ? clean : undefined;
  if (tracked.has(joined) || unknown === "app") return joined;
  return clean;
}

/** The app folder of the cwd, relative to the repo top (posix). "" when the cwd is the top or not inside it. */
export function appDirOfCwd(root: string, cwd: string): string {
  const rel = relative(root, cwd);
  if (rel === "" || rel.startsWith("..") || rel.startsWith(sep) || posix.isAbsolute(rel)) return "";
  return rel.split(sep).join("/");
}

/**
 * The app folder that the names of a project fit: the folder under which most of the names are tracked files (the names are
 * project-relative, so `src/lib/a.svelte` fits `docs/` when `docs/src/lib/a.svelte` is tracked). Each sampled name votes for every
 * folder it fits; the folder with the most votes wins, the shorter one on a tie. "" when no name fits a tracked file.
 */
export function inferAppDir(names: readonly string[], tracked: ReadonlySet<string>): string {
  const byBase = new Map<string, string[]>();
  for (const file of tracked) {
    const base = posix.basename(file);
    const list = byBase.get(base);
    if (list) list.push(file);
    else byBase.set(base, [file]);
  }
  const votes = new Map<string, number>();
  let sampled = 0;
  for (const name of new Set(names)) {
    if (sampled >= INFER_SAMPLE) break;
    if (name === "" || name.startsWith("/") || name.startsWith("../")) continue;
    sampled++;
    for (const file of byBase.get(posix.basename(name)) ?? []) {
      if (file === name) {
        votes.set("", (votes.get("") ?? 0) + 1);
      } else if (file.endsWith(`/${name}`)) {
        const folder = file.slice(0, file.length - name.length - 1);
        votes.set(folder, (votes.get(folder) ?? 0) + 1);
      }
    }
  }
  let best = "";
  let bestVotes = 0;
  for (const [folder, count] of votes) {
    const depth = folder === "" ? 0 : folder.split("/").length;
    const bestDepth = best === "" ? 0 : best.split("/").length;
    if (count > bestVotes || (count === bestVotes && depth < bestDepth)) {
      best = folder;
      bestVotes = count;
    }
  }
  return bestVotes > 0 ? best : "";
}

/**
 * The app folder of a diff run, in order: the cwd below the repo top, the index's recorded root, and for an index without one (written
 * before the root was recorded) the folder its keys fit. "" when none gives one (the run is from the top of a repository whose app is
 * the repository).
 */
export function resolveAppDir(input: { root: string; cwd: string; index?: ProjectIndex; tracked: ReadonlySet<string> }): string {
  const fromCwd = appDirOfCwd(input.root, input.cwd);
  if (fromCwd !== "") return fromCwd;
  if (input.index?.root !== undefined) return input.index.root;
  if (input.index !== undefined) {
    const names = [...Object.keys(input.index.files), ...Object.values(input.index.pages).flatMap((p) => [...p.owners, ...p.chunks])];
    return inferAppDir(names, input.tracked);
  }
  return "";
}

/**
 * An index with its keys in the repo base. An index that records its root already has them there (the writer named them so). An
 * older index keys its files relative to the app folder: they are mapped here, and the keys that map nowhere are dropped.
 */
export function indexInRepoBase(index: ProjectIndex, appDir: string, tracked: ReadonlySet<string>): ProjectIndex {
  if (index.root !== undefined) return index;
  const mapName = (name: string) => repoPathOf(name, appDir, tracked, "app");
  const pages: ProjectIndex["pages"] = {};
  for (const [url, page] of Object.entries(index.pages)) {
    const owners = [...new Set(page.owners.map(mapName).filter((f): f is string => f !== undefined))].sort();
    const chunks = [...new Set(page.chunks.map(mapName).filter((f): f is string => f !== undefined))].sort();
    pages[url] = { ...page, owners, chunks };
  }
  const files: Record<string, string[]> = {};
  for (const [file, urls] of Object.entries(index.files)) {
    const mapped = mapName(file);
    if (mapped === undefined) continue;
    files[mapped] = [...new Set([...(files[mapped] ?? []), ...urls])].sort();
  }
  return { ...index, root: appDir, pages, files };
}

// The findings of a page as the diff check counts them (items.ts): each image, video and resource finding of a measured page
// becomes one DiffItem, keyed so that the same finding on the base and the head pairs up. Images use the join key of the
// locate step (joinKeyOfRecord); videos use their URL; resources use their kind and URL, with the finding's id suffix when a URL
// has several. An image or resource whose URL is a file under public/ names that file, so a change to the file marks it
// touched. The rendered lines (the hint or the resource text) travel with the item for the report. Pure functions.
import { posix } from "node:path";
import { joinKeyOfRecord } from "../locate-join.js";
import { hintsOf, renderHint, videoLines, videoSavingOf } from "../hints.js";
import type { ImageRecord } from "../images.js";
import type { PageResult } from "../remote.js";
import type { ResourceFinding } from "../resources/types.js";
import type { DiffItem } from "./classify.js";
import { isGroupFinding } from "./drift.js";
import { repoPathOf } from "./paths.js";

/** The mean bytes per view of an image or video: the measured viewports' served bytes, averaged (0 when none). */
function meanOf(values: number[]): number {
  const kept = values.filter((v) => v > 0);
  return kept.length === 0 ? 0 : kept.reduce((sum, v) => sum + v, 0) / kept.length;
}

/**
 * The public/ file a URL names, in the repo base, when the repo has it (the URL's path under the site root, as the file under public/
 * of the app folder).
 */
function assetPathOf(url: string | undefined, pageUrl: string, repoFiles: ReadonlySet<string>, appDir: string): string | undefined {
  if (url === undefined || url === "") return undefined;
  let path: string;
  try {
    path = new URL(url, pageUrl).pathname;
  } catch {
    return undefined;
  }
  const candidate = appDir === "" ? `public${decodeURI(path)}` : posix.join(appDir, `public${decodeURI(path)}`);
  return repoFiles.has(candidate) ? candidate : undefined;
}

/**
 * The source file a same-host URL names, in the repo base: its path (percent-decoded, query dropped) under the app folder, when the
 * repo has that file. A dev server serves each source module under its own path (`/src/lib/a.svelte?x=y`), so this is the file the
 * module is built from. Another host's URL names no file of the repo.
 */
function sourceAssetOf(url: string | undefined, pageUrl: string, repoFiles: ReadonlySet<string>, appDir: string): string | undefined {
  if (url === undefined || url === "") return undefined;
  let resolved: URL;
  let page: URL;
  try {
    resolved = new URL(url, pageUrl);
    page = new URL(pageUrl);
  } catch {
    return undefined;
  }
  if (resolved.host !== page.host) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(resolved.pathname);
  } catch {
    return undefined;
  }
  const candidate = posix.join(appDir, path.slice(1));
  return path.length > 1 && repoFiles.has(candidate) ? candidate : undefined;
}

/** A source file a dev server names (app-relative) in the repo base, or undefined. */
function repoFileOf(file: string | undefined, appDir: string, repoFiles: ReadonlySet<string>): string | undefined {
  return file === undefined ? undefined : (repoPathOf(file, appDir, repoFiles, "app") ?? undefined);
}

/**
 * The key of an image finding. Its join key when it has one. An image with no URL (no src, srcset or URL pattern) has the empty
 * join key, and every such image would join the first base one, so it is keyed by its file and line instead (the same place in
 * the base and the head). With neither, the key is "": the item is unjoinable (see classifyFindings) and pairs with nothing.
 */
export function imageKeyOf(record: ImageRecord): string {
  const joined = joinKeyOfRecord(record);
  if (joined !== "") return joined;
  const { file, line } = record.locator;
  return file !== undefined && line !== undefined ? `at:${file}:${line}` : "";
}

/**
 * A finding the whole run judges, over the pages it scanned: "never runs" (`js:never:`, once per route type) and "loaded on all N
 * pages" (`js:unused:` with a page count). Its verdict depends on the set of pages, so a diff that scanned fewer pages than the
 * base cannot judge it (see classifyFindings).
 */
export function isRunLevel(finding: ResourceFinding): boolean {
  if (finding.id.startsWith("js:never:")) return true;
  return finding.id.startsWith("js:unused:") && finding.details?.pages !== undefined;
}

/**
 * The key of a resource finding: its kind and URL, with the id suffix when the URL has several findings. Two kinds have no URL
 * identity. An aggregate over several files (a font family, id `font:<hash>-family`) has the origin of its files with the family as
 * the fragment (font.ts), which is no file's URL: it is keyed by its id. A run-level finding (see isRunLevel) is keyed by its module identity (the
 * id hashes it) and its route type, not by the chunk file it came from: a rebuilt chunk has another URL and the same module.
 */
export function resourceKeyOf(finding: ResourceFinding): string {
  if (finding.id.endsWith("-family")) return `${finding.kind}:${finding.id}`;
  if (isRunLevel(finding)) return `${finding.kind}:${finding.id}|${String(finding.details?.routeType ?? "")}`;
  return `${finding.kind}:${finding.url}${suffixOf(finding.id)}`;
}

/**
 * The content of a resource finding for pairing (its alt): its kind and title, with every chunk file name in the title replaced by
 * `<chunk>`. A rebuilt chunk ("src_0il2s5b._.js: 33% unused") then has the same content as the chunk it replaced.
 */
export function resourceAltOf(finding: ResourceFinding): string {
  return `${finding.kind}:${finding.title.replace(/\S+\.(?:js|css)\b/g, "<chunk>")}`;
}

/** The part of a resource id after its kind and hash (`:2` for the second finding of a URL), or "". */
function suffixOf(id: string): string {
  const parts = id.split(":");
  return parts.length > 2 ? `:${parts.slice(2).join(":")}` : "";
}

export interface ItemContext {
  /** The page URL the items are reported under (the head URL, also for a base page). */
  page: string;
  /** The repo's files (repo-relative), to name a public/ asset. */
  repoFiles: ReadonlySet<string>;
  /** The app folder the sources are named under (repo-relative, "" for the repository): the locator's files are app-relative. */
  appDir?: string;
}

/** The diff items of one measured page. Pages that did not measure (broken, failed) have none. */
export function diffItemsOf(result: PageResult, ctx: ItemContext): DiffItem[] {
  if (result.status !== "ok") return [];
  const appDir = ctx.appDir ?? "";
  const items: DiffItem[] = [];
  const hints = new Map(hintsOf(result).map((h) => [h.id, h] as const));

  for (const record of result.images ?? []) {
    if (record.poster === true) continue;
    const hint = hints.get(record.id);
    const served = record.perViewport.filter((p) => p.skipped === undefined).map((p) => p.servedBytes);
    const key = imageKeyOf(record);
    items.push({
      key,
      ...(key === "" ? { unjoinable: true } : {}),
      page: ctx.page,
      bytesPerView: meanOf(served),
      saving: record.fix.bytes.saved,
      file: repoFileOf(record.locator.file, appDir, ctx.repoFiles),
      line: record.locator.line,
      assetPath: assetPathOf(record.current.src, result.url, ctx.repoFiles, appDir),
      detail: hint === undefined ? undefined : renderHint(hint, 1),
    });
  }

  for (const video of result.videos ?? []) {
    items.push({
      key: video.src ? `video:${video.src}` : "",
      ...(video.src ? {} : { unjoinable: true }),
      page: ctx.page,
      bytesPerView: video.bytes.perView,
      saving: videoSavingOf(video).view,
      file: repoFileOf(video.locator.file, appDir, ctx.repoFiles),
      line: video.locator.line,
      assetPath: assetPathOf(video.src, result.url, ctx.repoFiles, appDir),
      detail: videoLines(video, 1),
    });
  }

  for (const finding of result.resources ?? []) {
    items.push({
      key: resourceKeyOf(finding),
      page: ctx.page,
      bytesPerView: finding.bytes,
      saving: finding.savedBytes,
      noClaim: finding.savedBytes <= 0,
      file: repoFileOf(finding.locator?.file, appDir, ctx.repoFiles),
      line: finding.locator?.line,
      assetPath: assetPathOf(finding.url, result.url, ctx.repoFiles, appDir) ?? sourceAssetOf(finding.url, result.url, ctx.repoFiles, appDir),
      detail: [finding.title, ...finding.fix],
      alt: resourceAltOf(finding),
      ...(isRunLevel(finding) ? { runLevel: true } : {}),
      resource: { kind: finding.kind, url: finding.url, group: isGroupFinding(finding) },
    });
  }
  return items;
}

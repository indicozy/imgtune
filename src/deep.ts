// Deep-page selection: which survey pages get the full scan. Each route type that has images contributes its heaviest page
// (image KB per view, exact KB only as the tie-break: a page whose images have no srcset has no exact saving, and the
// estimate is what finds it). The types are taken heaviest first by their total KB per view (pages x mean), and the count
// caps how many. Pure functions over the survey results and the route grouping.
import type { PageResult } from "./remote.js";
import type { RouteGrouping } from "./routes.js";
import { candidatesOf, type Candidate } from "./worst.js";

/** The deep page of one route type. */
export interface DeepPick {
  url: string;
  type: string;
  /** The survey pages of the type that were measured. */
  typePages: number;
  /** The deep page's image KB per view in the survey. */
  kbPerView: number;
  /** Total image KB per view of the type's measured pages (the order of the picks). */
  typeKbPerView: number;
  /** js: picked so the JS check has two pages. The type has no images (kbPerView 0). */
  reason?: "js";
}

/** A route type that was not deep-scanned, and why. */
export interface LeftOutType {
  type: string;
  pages: number;
  typeKbPerView: number;
  /** cap: the --deep count was reached. no-images: none of its pages has an image. */
  reason: "cap" | "no-images";
}

export interface DeepSelection {
  picks: DeepPick[];
  leftOut: LeftOutType[];
}

/** The order of the candidates: heaviest first by image KB per view, then exact KB, then URL. */
function heavier(a: Candidate, b: Candidate): number {
  return b.kbPerView - a.kbPerView || b.exactKB - a.exactKB || a.url.localeCompare(b.url);
}

/** The heaviest page of a route type: image KB per view, then exact KB, then URL. */
function heaviest(members: Candidate[]): Candidate {
  return [...members].sort(heavier)[0];
}

/** A deep page that failed (the browser could not load it), and the page the run scanned in its place. */
export interface DeepRetry {
  type: string;
  /** The deep page that failed. */
  failed: string;
  /** The next-heaviest measured page of the same route type, scanned in its place (one retry). */
  replacement: string;
}

/**
 * One retry per failed deep page: the next-heaviest measured survey page of its route type that is not already picked, with
 * images. A type with no such page gets no retry (the failed page stays failed, and the report says so).
 */
export function deepRetries(failed: string[], survey: PageResult[], routes: RouteGrouping, picked: string[]): DeepRetry[] {
  const byType = new Map<string, Candidate[]>();
  for (const candidate of candidatesOf(survey, routes.typeOf)) {
    const list = byType.get(candidate.pattern);
    if (list) list.push(candidate);
    else byType.set(candidate.pattern, [candidate]);
  }
  const used = new Set(picked);
  const retries: DeepRetry[] = [];
  for (const url of failed) {
    const type = routes.typeOf(url);
    const next = [...(byType.get(type) ?? [])].sort(heavier).find((c) => !used.has(c.url) && c.kbPerView > 0);
    if (next === undefined) continue;
    used.add(next.url);
    retries.push({ type, failed: url, replacement: next.url });
  }
  return retries;
}

/**
 * The deep pages of a survey: at most `count` route types, each with its heaviest measured page. Route types with no image
 * are left out (reason no-images); the ones after the cap are left out with reason cap, so the output can say what was not
 * scanned. Picks are worst first. With fewer than two picks, no-image types are picked after them (reason js) so the JS check
 * has two pages.
 */
export function selectDeepPages(results: PageResult[], routes: RouteGrouping, count: number): DeepSelection {
  const byType = new Map<string, Candidate[]>();
  for (const candidate of candidatesOf(results, routes.typeOf)) {
    const list = byType.get(candidate.pattern);
    if (list) list.push(candidate);
    else byType.set(candidate.pattern, [candidate]);
  }
  // A page whose two loads differ (variesBetweenLoads) is not the type's deep page while another page of the type is stable.
  const varying = new Set(results.filter((r) => r.variesBetweenLoads !== undefined).map((r) => r.url));
  const ranked = [...byType.entries()]
    .map(([type, members]) => {
      const stable = members.filter((c) => !varying.has(c.url));
      return {
        type,
        members,
        typeKbPerView: members.reduce((sum, c) => sum + c.kbPerView, 0),
        worst: heaviest(stable.length > 0 ? stable : members),
      };
    })
    .sort((a, b) => b.typeKbPerView - a.typeKbPerView || a.type.localeCompare(b.type));
  const picks: DeepPick[] = [];
  const leftOut: LeftOutType[] = [];
  const noImages: (typeof ranked)[number][] = [];
  for (const entry of ranked) {
    const base = { type: entry.type, pages: entry.members.length, typeKbPerView: entry.typeKbPerView };
    if (entry.worst.kbPerView <= 0) {
      noImages.push(entry);
      leftOut.push({ ...base, reason: "no-images" });
    } else if (picks.length >= count) leftOut.push({ ...base, reason: "cap" });
    else {
      picks.push({
        url: entry.worst.url,
        type: entry.type,
        typePages: entry.members.length,
        kbPerView: entry.worst.kbPerView,
        typeKbPerView: entry.typeKbPerView,
      });
    }
  }
  // The JS check judges chunks across the deep pages and needs two. When the images give fewer, the no-image types with the
  // most pages are picked too, one page each (the stable one first), marked reason "js". A site with one route type has nothing to add.
  if (count >= 2 && ranked.length >= 2) {
    const byPages = [...noImages].sort((a, b) => b.members.length - a.members.length || a.type.localeCompare(b.type));
    for (const entry of byPages) {
      if (picks.length >= 2) break;
      const page = entry.members.find((c) => !varying.has(c.url)) ?? entry.members[0];
      picks.push({
        url: page.url,
        type: entry.type,
        typePages: entry.members.length,
        kbPerView: page.kbPerView,
        typeKbPerView: entry.typeKbPerView,
        reason: "js",
      });
      leftOut.splice(
        leftOut.findIndex((t) => t.type === entry.type),
        1,
      );
    }
  }
  return { picks, leftOut };
}

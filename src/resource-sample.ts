// `imgtune run --resource-sample <N>`: which survey pages capture resources (JavaScript, CSS, fonts, favicons, compression...).
// Capturing them on every page made a 299-page survey take 630 s against 372 s without them, so the survey takes them on a
// sample: up to N pages per route type, spread over the type. The rest are surveyed without resources and say so in their
// record (`options.resources: false`). The deep phase always captures them (it is a separate scan of the heaviest pages).
// Findings that are judged over several pages say how many of the pages were sampled (see withSampleBasis).
import type { PageResult } from "./remote.js";

/** Pages per route type whose survey captures resources, when --resource-sample is not given. */
export const DEFAULT_RESOURCE_SAMPLE = 3;
/** The most --resource-sample accepts: far above any route type's page count, and a bound on a typo. */
export const MAX_RESOURCE_SAMPLE = 1000;

/** Indexes of `n` picks out of a list of `len`: the first, the last and the evenly spaced ones between (none when n is 0). */
export function sampleIndexes(len: number, n: number): number[] {
  const k = Math.min(n, len);
  if (k <= 0) return [];
  if (k === 1) return [0];
  const picked = new Set<number>();
  for (let i = 0; i < k; i++) picked.add(Math.round((i * (len - 1)) / (k - 1)));
  return [...picked].sort((a, b) => a - b);
}

/**
 * The URLs whose survey captures resources: up to `n` per route type. Each type's URLs are sorted first, so the pick does not
 * depend on the order the URLs were given in.
 */
export function resourceSampleOf(urls: string[], typeOf: (url: string) => string, n: number): Set<string> {
  const byType = new Map<string, string[]>();
  for (const url of [...new Set(urls)].sort()) {
    const type = typeOf(url);
    byType.set(type, [...(byType.get(type) ?? []), url]);
  }
  const sampled = new Set<string>();
  for (const list of byType.values()) for (const index of sampleIndexes(list.length, n)) sampled.add(list[index]);
  return sampled;
}

/** The survey's page count per route type, and the number of its pages with resources, for the basis of a finding. */
function countsOf(urls: string[], typeOf: (url: string) => string, sampled: ReadonlySet<string>) {
  const perType = new Map<string, { surveyed: number; sampled: number }>();
  for (const url of urls) {
    const type = typeOf(url);
    const count = perType.get(type) ?? { surveyed: 0, sampled: 0 };
    count.surveyed++;
    if (sampled.has(url)) count.sampled++;
    perType.set(type, count);
  }
  return perType;
}

/**
 * The survey pages with the basis of their run-level and route-level resource findings added to the title, where the findings
 * rest on a sample: a route type with unsampled pages ("based on 3 of 40 pages of this type"), and the site-wide JavaScript
 * findings when some pages were not sampled ("based on 3 sampled of 299 pages"). Pages and findings with no such basis are
 * returned as they are.
 */
export function withSampleBasis(pages: PageResult[], urls: string[], typeOf: (url: string) => string, sampled: ReadonlySet<string>): PageResult[] {
  const perType = countsOf(urls, typeOf, sampled);
  const surveyed = urls.length;
  const siteSampled = [...new Set(urls)].filter((url) => sampled.has(url)).length;
  const siteIsSampled = siteSampled < surveyed;
  return pages.map((page) => {
    if (page.resources === undefined || page.resources.length === 0) return page;
    let changed = false;
    const resources = page.resources.map((finding) => {
      if (finding.id.startsWith("js:never:") && typeof finding.details?.routeType === "string") {
        const type = perType.get(finding.details.routeType);
        if (type === undefined || type.sampled >= type.surveyed) return finding;
        const basis = `based on ${type.sampled} of ${type.surveyed} pages of this type`;
        changed = true;
        return { ...finding, title: `${finding.title} (${basis})` };
      }
      if ((finding.id.startsWith("js:unused:") || finding.id.startsWith("js:vendor:")) && siteIsSampled) {
        changed = true;
        return { ...finding, title: `${finding.title} (based on ${siteSampled} sampled of ${surveyed} pages)` };
      }
      return finding;
    });
    return changed ? { ...page, resources } : page;
  });
}


// `imgtune run --resource-sample`: which survey pages capture resources. The pick is deterministic and spread over each route
// type, and a survey page that captured none says so in its record (see resource-sample.ts).
import { describe, expect, it } from "vitest";
import { DEFAULT_RESOURCE_SAMPLE, resourceSampleOf, sampleIndexes, withSampleBasis } from "../src/resource-sample.js";
import type { PageResult } from "../src/remote.js";

const SITE = "https://shop.example";
const typeOf = (url: string) => (url.includes("/p/") ? "/p/*" : "/c/*");

describe("sampleIndexes", () => {
  it("takes the first, the middle and the last of a list for three picks", () => {
    expect(sampleIndexes(5, 3)).toEqual([0, 2, 4]);
    expect(sampleIndexes(10, 3)).toEqual([0, 5, 9]);
  });

  it("takes every page when the list is no longer than the sample, and none for a sample of 0", () => {
    expect(sampleIndexes(2, 3)).toEqual([0, 1]);
    expect(sampleIndexes(4, 4)).toEqual([0, 1, 2, 3]);
    expect(sampleIndexes(4, 0)).toEqual([]);
    expect(sampleIndexes(0, 3)).toEqual([]);
  });

  it("takes the first page for a sample of one", () => {
    expect(sampleIndexes(7, 1)).toEqual([0]);
  });
});

describe("resourceSampleOf", () => {
  const urls = Array.from({ length: 6 }, (_, i) => `${SITE}/p/${i}`).concat(`${SITE}/c/a`, `${SITE}/c/b`);

  it("picks up to the sample size per route type, spread over the type", () => {
    const picked = resourceSampleOf(urls, typeOf, DEFAULT_RESOURCE_SAMPLE);
    expect([...picked].filter((u) => u.includes("/p/")).sort()).toEqual([`${SITE}/p/0`, `${SITE}/p/3`, `${SITE}/p/5`]);
    expect([...picked].filter((u) => u.includes("/c/")).sort()).toEqual([`${SITE}/c/a`, `${SITE}/c/b`]);
  });

  it("does not depend on the order the URLs were given in", () => {
    const reversed = [...urls].reverse();
    expect([...resourceSampleOf(reversed, typeOf, 3)].sort()).toEqual([...resourceSampleOf(urls, typeOf, 3)].sort());
  });

  it("picks nothing for a sample of 0", () => {
    expect(resourceSampleOf(urls, typeOf, 0).size).toBe(0);
  });
});

/** A measured survey page with the given image bytes per view, and its images (one viewport). */
function page(url: string, bytes: number, images: { url: string; bytes: number }[] = [{ url: `${url}.jpg`, bytes }]): PageResult {
  return {
    url,
    status: "ok",
    page: { meanImageBytes: bytes, exactPct: 0, exactEstPct: 0, fixablePct: 0, sharpnessKB: 0 },
    perViewport: { desktop: { imageBytes: bytes, images: images.map((i) => ({ ...i, kind: "plain" })) } },
    resources: [{ id: "js:never:1", kind: "js", url: `${url}.js`, title: "x is loaded on /p/* and did not run during load", details: { routeType: "/p/*", routePages: 2 } }],
  } as unknown as PageResult;
}

describe("withSampleBasis", () => {
  it("says on a route-level finding how many of its type's pages it rests on, when the type has unsampled pages", () => {
    const urls = [`${SITE}/p/1`, `${SITE}/p/2`, `${SITE}/p/3`, `${SITE}/p/4`];
    const sampled = new Set([`${SITE}/p/1`, `${SITE}/p/4`]);
    const [first, second] = withSampleBasis([page(`${SITE}/p/1`, 1), page(`${SITE}/p/2`, 1)], urls, typeOf, sampled);
    expect(first.resources?.[0].title).toBe("x is loaded on /p/* and did not run during load (based on 2 of 4 pages of this type)");
    expect(second.resources?.[0].title).toBe("x is loaded on /p/* and did not run during load (based on 2 of 4 pages of this type)");
  });

  it("leaves a finding alone when every page of its type was sampled, and a page without resources as it is", () => {
    const urls = [`${SITE}/p/1`, `${SITE}/p/2`];
    const sampled = new Set(urls);
    const input = [page(`${SITE}/p/1`, 1)];
    const [out] = withSampleBasis(input, urls, typeOf, sampled);
    expect(out).toBe(input[0]);
    const bare = { url: `${SITE}/c/x`, status: "ok" } as unknown as PageResult;
    expect(withSampleBasis([bare], [`${SITE}/c/x`], typeOf, new Set())[0]).toBe(bare);
  });

  it("says that the site-wide JavaScript findings rest on the sampled pages", () => {
    const urls = [`${SITE}/p/1`, `${SITE}/p/2`, `${SITE}/p/3`];
    const unused = { ...page(`${SITE}/p/1`, 1), resources: [{ id: "js:unused:ab", kind: "js", url: `${SITE}/a.js`, title: "a.js is loaded on all 2 pages and 40% used", details: {} }] };
    const [out] = withSampleBasis([unused as unknown as PageResult], urls, typeOf, new Set([`${SITE}/p/1`, `${SITE}/p/2`]));
    expect(out.resources?.[0].title).toBe("a.js is loaded on all 2 pages and 40% used (based on 2 sampled of 3 pages)");
  });
});

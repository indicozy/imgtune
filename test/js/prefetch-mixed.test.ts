import { describe, expect, it } from "vitest";
import { folderOf, jsCssFindings, mixedChunks, type ChunkInput, type PageJsCss } from "../../src/js/findings.js";
import { loadTimingOf, markupOf, pageJsCssInput, type ViewEvidence } from "../../src/js/page-input.js";
import { jsCssLinesOf } from "../../src/js/run-level.js";
import type { ResourceFinding } from "../../src/resources/types.js";

const SITE = "https://www.site.test";
const APP = `${SITE}/_next/static/chunks/app.js`;
const ROUTE = `${SITE}/_next/static/chunks/cart-route.js`;

function chunk(over: Partial<ChunkInput> = {}): ChunkInput {
  return { url: APP, kind: "js", totalBytes: 1000, usedBytes: 1000, transferBytes: 400, modules: [], hasMap: false, ...over };
}
const page = (path: string, chunks: ChunkInput[], routeType = "home"): PageJsCss => ({ pageUrl: `${SITE}${path}`, routeType, afterScroll: true, chunks });
const idOf = (findings: ResourceFinding[], prefix: string): ResourceFinding | undefined => findings.find((f) => f.id.startsWith(prefix));

describe("prefetch: route code the markup does not name", () => {
  it("keeps a markup-named file that never runs as a waste finding", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: APP, usedBytes: 0, markupNamed: true, maxViewUsedShare: 0 })])]))[0].findings;
    expect(found.savedBytes).toBeGreaterThan(0);
    expect(found.details?.prefetch).toBeUndefined();
  });

  it("turns a file the markup does not name, that never ran, into a prefetch line with no saving", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 0, markupNamed: false, maxViewUsedShare: 0, transferBytes: 4096 })])]))[0].findings;
    expect(found.savedBytes).toBe(0);
    expect(found.details?.prefetch).toBe(true);
    expect(found.title).toBe("cart-route.js is prefetched route code (loaded by the page's scripts, never run here): 4.0 KB");
    expect(found.fix[0]).toBe("prefetching code for linked pages is normal; turn it off only for links people rarely click (Next.js: <Link prefetch={false}>)");
  });

  it("names the modules of a prefetched chunk when the build gives them", async () => {
    const names = [{ name: "src/cart/Cart.jsx", project: true }];
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 0, markupNamed: false, maxViewUsedShare: 0, transferBytes: 4096, names })])]))[0].findings;
    expect(found.title).toBe("cart-route.js (src/cart/Cart.jsx) is prefetched route code (loaded by the page's scripts, never run here): 4.0 KB");
    expect(found.details?.modules).toEqual(["src/cart/Cart.jsx"]);
  });

  it("keeps a file the markup does not name that ran above the threshold as a normal lazy chunk", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 400, markupNamed: false, maxViewUsedShare: 0.4 })])]))[0].findings;
    expect(found.details?.prefetch).toBeUndefined();
    expect(found.savedBytes).toBeCloseTo(0.6 * 400, 6);
    expect(found.fix[0]).toBe("split or lazy-load: cart-route.js uses 40% on this page");
  });

  it("uses the largest share over the views, so a file that ran on one view is not prefetch", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 0, markupNamed: false, maxViewUsedShare: 0.5 })])]))[0].findings;
    expect(found.details?.prefetch).toBeUndefined();
  });

  it("changes nothing without the page's requested data (markupNamed undefined)", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 0 })])]))[0].findings;
    expect(found.details?.prefetch).toBeUndefined();
    expect(found.savedBytes).toBe(400);
  });

  it("skips a prefetched file in the cross-page finding, on every page it is prefetched", async () => {
    const chunks = [chunk({ url: ROUTE, usedBytes: 0, markupNamed: false, maxViewUsedShare: 0 })];
    const perPage = await jsCssFindings([page("/", chunks), page("/cart", chunks, "cart")]);
    for (const p of perPage) {
      expect(idOf(p.findings, "js:unused:")).toBeUndefined();
      expect(p.findings.filter((f) => f.details?.prefetch === true)).toHaveLength(1);
    }
  });

  it("still reports a markup-named file loaded on all pages and unused", async () => {
    const chunks = [chunk({ url: APP, usedBytes: 0, markupNamed: true, maxViewUsedShare: 0 })];
    const perPage = await jsCssFindings([page("/", chunks), page("/cart", chunks, "cart")]);
    expect(idOf(perPage[0].findings, "js:unused:")?.title).toMatch(/is loaded on all 2 pages and 0% used$/);
  });

  it("lists prefetched files in their own group, with the total, outside the JS savings rows", () => {
    const prefetch: ResourceFinding = {
      id: "js:prefetch:x", kind: "js", url: ROUTE, bytes: 2048, savedBytes: 0, estimate: true, title: "cart-route.js is prefetched route code", fix: ["prefetching code ..."], details: { prefetch: true },
    };
    const lines = jsCssLinesOf([prefetch], (t) => t);
    expect(lines[0]).toBe("  JavaScript and CSS");
    expect(lines[1]).toBe("  prefetched route code, not a saving: 2 KB in 1 file(s) (loaded for links, never run on this page)");
    expect(lines.some((l) => l.startsWith("    js: cart-route.js is prefetched route code"))).toBe(true);
  });
});

describe("markupOf", () => {
  it("is undefined without the served document's scripts, and is the served list otherwise", () => {
    expect(markupOf(undefined)).toBeUndefined();
    expect(markupOf({ timing: [] } as never)).toBeUndefined();
    // The live DOM (requested) is not the markup: a loader-inserted chunk is in requested.scripts only.
    expect(markupOf({ requested: { scripts: [APP, ROUTE], stylesheets: [] } } as never)).toBeUndefined();
    expect(markupOf({ requested: { scripts: [APP, ROUTE], stylesheets: [] }, servedScripts: [APP] } as never)).toEqual([APP]);
  });
});

describe("markupNamed from the served document", () => {
  const ctx = (servedScripts: string[] | undefined, live: string[] = []) => ({
    requested: { scripts: live, stylesheets: [] },
    ...(servedScripts === undefined ? {} : { servedScripts }),
  });
  // A view whose coverage runs nothing of the given files (no function ever executed): 0% used.
  const view = (urls: string[], markup: string[] | undefined): ViewEvidence => ({
    coverage: { js: urls.map((url) => ({ url, text: "function unused() { return 1; }\n".repeat(20), functions: [] })), css: [] } as never,
    resources: [],
    ...(markup === undefined ? {} : { markup }),
  });
  const inputOf = (views: ViewEvidence[]) => pageJsCssInput(`${SITE}/`, views, async () => undefined, async (_key, compute) => compute());
  const flags = async (views: ViewEvidence[]) => (await inputOf(views))?.chunks.map((c) => [c.url, c.markupNamed]);

  it("marks a loader-inserted chunk the served HTML does not name as not named, so it is prefetch", async () => {
    const views = [view([APP, ROUTE], markupOf(ctx([APP], [APP, ROUTE]) as never))];
    expect(await flags(views)).toEqual([[APP, true], [ROUTE, false]]);
    const input = await inputOf(views);
    const [found] = (await jsCssFindings([{ ...input!, routeType: "home" }]))[0].findings.filter((f) => f.url === ROUTE);
    expect(found.details?.prefetch).toBe(true);
    expect(found.savedBytes).toBe(0);
  });

  it("keeps a chunk the served HTML names as a waste finding, and it can be mixed", async () => {
    const views = [view([ROUTE], markupOf(ctx([ROUTE]) as never))];
    expect(await flags(views)).toEqual([[ROUTE, true]]);
    const input = await inputOf(views);
    const [found] = (await jsCssFindings([{ ...input!, routeType: "home" }]))[0].findings;
    expect(found.details?.prefetch).toBeUndefined();
    expect(found.savedBytes).toBeGreaterThan(0);
  });

  it("leaves markupNamed undefined when no view has served scripts (old scan, light read)", async () => {
    const views = [view([ROUTE], markupOf(ctx(undefined, [ROUTE]) as never))];
    expect(await flags(views)).toEqual([[ROUTE, undefined]]);
  });

  it("compares by the normalised URL: fragment dropped, query kept", async () => {
    const withQuery = `${SITE}/_next/static/chunks/cart-route.js?dpl=abc`;
    expect(await flags([view([withQuery], [`${SITE}/_next/static/chunks/cart-route.js?dpl=abc#x`])])).toEqual([[withQuery, true]]);
    expect(await flags([view([withQuery], [`${SITE}/_next/static/chunks/cart-route.js?dpl=other`])])).toEqual([[withQuery, false]]);
  });
});

describe("module names: folders and mixed chunks", () => {
  const named = (...names: string[]) => names.map((name) => ({ name, project: true }));

  it("takes the first two folders below src/", () => {
    expect(folderOf("src/customComponents/footer/Footer.tsx")).toBe("customComponents/footer");
    expect(folderOf("src/components/Button.tsx")).toBe("components");
    expect(folderOf("Root.tsx")).toBeUndefined();
  });

  it("names a chunk with no source map in its title and details, and shows the names in the fix line", async () => {
    const pages = [page("/", [chunk({ url: ROUTE, usedBytes: 300, markupNamed: true, names: named("src/x/Cart.jsx", "src/x/Item.jsx") })])];
    const [found] = (await jsCssFindings(pages))[0].findings;
    expect(found.title).toMatch(/^cart-route\.js \(src\/x\/Cart\.jsx, src\/x\/Item\.jsx\): 70% unused/);
    expect(found.details?.modules).toEqual(["src/x/Cart.jsx", "src/x/Item.jsx"]);
    expect(found.fix[0]).toBe("split or lazy-load: cart-route.js (src/x/Cart.jsx, src/x/Item.jsx) uses 30% on this page");
  });

  it("keeps the title unchanged without names", async () => {
    const [found] = (await jsCssFindings([page("/", [chunk({ url: ROUTE, usedBytes: 300, markupNamed: true })])]))[0].findings;
    expect(found.title).toMatch(/^cart-route\.js: 70% unused/);
    expect(found.details?.modules).toBeUndefined();
  });

  it("flags a named chunk that holds two folders, loaded on 4 of 5 pages and nearly unused", async () => {
    const mixed = chunk({ url: ROUTE, usedBytes: 0, markupNamed: true, names: named("src/customComponents/footer/Footer.tsx", "src/customComponents/pdp/Pdp.tsx") });
    const pages = [0, 1, 2, 3].map((i) => page(`/p${i}`, [mixed])).concat([page("/other", [])]);
    expect(mixedChunks(pages).get(ROUTE)).toEqual(["customComponents/footer", "customComponents/pdp"]);
    const [found] = (await jsCssFindings(pages))[0].findings;
    expect(found.details?.mixed).toBe(true);
    expect(found.savedBytes).toBe(400);
    expect(found.fix[0]).toBe(
      "this chunk bundles customComponents/footer with customComponents/pdp; every page downloads both. Import customComponents/pdp only where it is used (or with next/dynamic) so the bundler can split it.",
    );
  });

  it("flags the same chunk on every page through the unused-everywhere finding", async () => {
    const mixed = chunk({ url: ROUTE, usedBytes: 0, markupNamed: true, names: named("src/a/One.tsx", "src/b/Two.tsx") });
    const pages = [page("/", [mixed]), page("/cart", [mixed], "cart"), page("/help", [mixed], "help")];
    const found = idOf((await jsCssFindings(pages))[0].findings, "js:unused:");
    expect(found?.details?.mixed).toBe(true);
    expect(found?.fix[0]).toMatch(/^this chunk bundles a with b;/);
  });

  it("does nothing for one folder, a chunk not named by the markup, or a chunk used above 2%", async () => {
    const one = chunk({ url: ROUTE, usedBytes: 0, markupNamed: true, names: named("src/a/One.tsx", "src/a/Two.tsx") });
    const lazy = chunk({ url: ROUTE, usedBytes: 0, markupNamed: false, names: named("src/a/One.tsx", "src/b/Two.tsx") });
    const busy = chunk({ url: ROUTE, usedBytes: 500, markupNamed: true, names: named("src/a/One.tsx", "src/b/Two.tsx") });
    for (const c of [one, lazy, busy]) {
      const pages = [0, 1, 2, 3].map((i) => page(`/p${i}`, [c]));
      expect(mixedChunks(pages).size).toBe(0);
    }
  });
});

describe("loaded during page load but never run (lazyUnrun)", () => {
  const EARLY = { requestedEarly: true, markupNamed: false, maxViewUsedShare: 0, usedBytes: 0 };
  const lazyChunk = (over: Partial<ChunkInput> = {}) => chunk({ url: ROUTE, transferBytes: 4096, ...EARLY, ...over });

  it("is a waste finding with its saving, not a prefetch line", async () => {
    const [found] = (await jsCssFindings([page("/", [lazyChunk()])]))[0].findings;
    expect(found.details?.prefetch).toBeUndefined();
    expect(found.details?.lazyUnrun).toBe(true);
    expect(found.savedBytes).toBeGreaterThan(0);
    expect(found.title).toBe("cart-route.js is loaded while the page loads but never runs here: 4.0 KB");
    expect(found.fix[0]).toMatch(/^the page's own scripts fetch this file during load .* load it only when it is shown$/);
  });

  it("names the modules in the title when the build gives them", async () => {
    const names = [{ name: "src/cart/Cart.jsx", project: true }];
    const [found] = (await jsCssFindings([page("/", [lazyChunk({ names })])]))[0].findings;
    expect(found.title).toBe("cart-route.js (src/cart/Cart.jsx) is loaded while the page loads but never runs here: 4.0 KB");
  });

  it("is included in the cross-page finding, like a markup-named file", async () => {
    const chunks = [lazyChunk()];
    const perPage = await jsCssFindings([page("/", chunks), page("/cart", chunks, "cart")]);
    for (const p of perPage) expect(idOf(p.findings, "js:unused:")?.title).toMatch(/is loaded on all 2 pages and 0% used$/);
  });

  it("is not lazyUnrun when the page runs more than 2% of it", async () => {
    const [found] = (await jsCssFindings([page("/", [lazyChunk({ usedBytes: 400, maxViewUsedShare: 0.4 })])]))[0].findings;
    expect(found.details?.lazyUnrun).toBeUndefined();
    expect(found.fix[0]).toBe("split or lazy-load: cart-route.js uses 40% on this page");
  });

  it("is mixed when it holds two folders, on every page, with the loaded-up-front rule", () => {
    const names = [{ name: "src/cart/Cart.jsx", project: true }, { name: "src/footer/Footer.jsx", project: true }];
    const pages = [page("/", [lazyChunk({ names })]), page("/cart", [lazyChunk({ names })], "cart")];
    expect(mixedChunks(pages).get(ROUTE)).toEqual(["cart", "footer"]);
  });
});

describe("request timing and load time (the prefetch split)", () => {
  const ctx = (timing: { url: string; initiator: string; start: number; end: number }[] | undefined, loadEventMs?: number) =>
    ({ requested: { scripts: [], stylesheets: [] }, servedScripts: [APP], ...(timing === undefined ? {} : { timing }), ...(loadEventMs === undefined ? {} : { loadEventMs }) }) as never;
  const view = (urls: string[], context: unknown): ViewEvidence => ({
    coverage: { js: urls.map((url) => ({ url, text: "function unused() { return 1; }\n".repeat(20), functions: [] })), css: [] } as never,
    resources: [],
    markup: markupOf(context as never),
    ...loadTimingOf(context as never),
  });
  const inputOf = (views: ViewEvidence[]) => pageJsCssInput(`${SITE}/`, views, async () => undefined, async (_key, compute) => compute());
  const routeOf = async (views: ViewEvidence[]) => (await inputOf(views))?.chunks.find((c) => c.url === ROUTE);
  const script = (url: string, start: number) => ({ url, initiator: "script", start, end: start + 10 });

  it("marks a file requested before the load event as requestedEarly, and one after it as prefetch", async () => {
    const early = await routeOf([view([APP, ROUTE], ctx([script(ROUTE, 500)], 1000))]);
    expect(early?.requestedEarly).toBe(true);
    const late = await routeOf([view([APP, ROUTE], ctx([script(ROUTE, 1900)], 1000))]);
    expect(late?.requestedEarly).toBeUndefined();
    expect(late?.markupNamed).toBe(false);
  });

  it("counts a file early on one view and late on another as requestedEarly", async () => {
    const found = await routeOf([view([ROUTE], ctx([script(ROUTE, 1900)], 1000)), view([ROUTE], ctx([script(ROUTE, 300)], 1000))]);
    expect(found?.requestedEarly).toBe(true);
  });

  it("falls back to prefetch when the timing or the load time is missing", async () => {
    expect((await routeOf([view([ROUTE], ctx(undefined, 1000))]))?.requestedEarly).toBeUndefined();
    expect((await routeOf([view([ROUTE], ctx([script(ROUTE, 300)]))]))?.requestedEarly).toBeUndefined();
    const [found] = (await jsCssFindings([{ ...(await inputOf([view([ROUTE], ctx([], undefined))]))!, routeType: "home" }]))[0].findings;
    expect(found.details?.prefetch).toBe(true);
  });

  it("matches the request to the file by the normalised URL", async () => {
    const withHash = `${ROUTE}#x`;
    expect((await routeOf([view([ROUTE], ctx([script(withHash, 300)], 1000))]))?.requestedEarly).toBe(true);
  });

  it("keeps only script requests in the view's timing, and omits a missing load time", () => {
    const context = { timing: [{ url: ROUTE, initiator: "script", start: 1, end: 2 }, { url: `${SITE}/a.png`, initiator: "img", start: 1, end: 2 }] };
    expect(loadTimingOf(context as never)).toEqual({ timing: [{ url: ROUTE, start: 1 }] });
    expect(loadTimingOf({ loadEventMs: 900 } as never)).toEqual({ loadEventMs: 900 });
    expect(loadTimingOf(undefined)).toEqual({});
  });
});

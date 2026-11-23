// The page picker (pick.ts) on in-memory trees: a Next-style app (routes, layouts, shared components, public assets, cycles,
// the cap) and a Vite-style app (an index and no routes). The graph is built from the same in-memory texts.
import { describe, expect, it } from "vitest";
import type { ChangedFile } from "../../src/diff/git-diff.js";
import { buildReverseGraph, type ReverseGraph } from "../../src/diff/imports.js";
import { pickPages, type PickInput } from "../../src/diff/pick.js";
import { routesFromFiles } from "../../src/app-routes.js";

const ORIGIN = "https://shop.example";
const URLS = [`${ORIGIN}/`, `${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`, `${ORIGIN}/legacy`];

const nextTexts: Record<string, string> = {
  "app/layout.tsx": 'import "./globals.css";\nexport default function L({ children }) { return <html><img src="/logo.svg" />{children}</html>; }',
  "app/globals.css": "body { margin: 0; }",
  "app/page.tsx": 'import Hero from "../components/hero";\nexport default () => <img src="/hero.jpg" />;',
  "app/about/page.tsx": 'import Card from "../../components/card";\nimport "../../components/b";\nexport default () => <Card />;',
  "app/blog/layout.tsx": "export default (p) => p.children;",
  "app/blog/[slug]/page.tsx": 'import Card from "../../../components/card";\nexport default () => <Card />;',
  "app/products/[id]/page.tsx": "export default () => null;",
  "app/api/hello/route.ts": "export const GET = () => new Response('x');",
  "pages/legacy.tsx": "export default () => null;",
  "components/card.tsx": 'import { format } from "../lib/format";\nimport s from "./card.module.css";\nimport { missing } from "../lib/missing";\nexport default () => <img src="/badge.svg" />;',
  "components/card.module.css": ".card { color: red; }",
  "app/about/page.test.tsx": 'const fixture = "/unused-test.svg";',
  "components/hero.tsx": 'import "./bg.png";\nexport default () => null;',
  "components/a.tsx": 'import { b } from "./b";\nexport const a = b;',
  "components/b.tsx": 'import { a } from "./a";\nexport const b = a;',
  "components/orphan.tsx": "export default () => null;",
  // An alias import nothing reaches: unmapped, and its unresolved import is the one reason it is listed for.
  "components/stray.tsx": 'import { x } from "@/nowhere";\nexport default () => null;',
  "lib/format.ts": 'import { money } from "./money";\nexport const format = () => money;',
  "lib/money.ts": "export const money = 1;",
  "lib/orphan.ts": "export const x = 1;",
  "lib/actions.ts": '"use server";\nexport async function save() {}',
  // A binary file imported by the home page's hero: its bytes happen to contain the logo's path, so it is not a referrer.
  "components/bg.png": "/logo.svg",
};
const nextFiles = [...Object.keys(nextTexts), "public/hero.jpg", "public/logo.svg", "public/badge.svg", "public/unused.png", "public/unused-test.svg", "docs/guide.md", "package.json"];

let nextGraph: ReverseGraph;
const routes = routesFromFiles(nextFiles);

async function buildNext(): Promise<void> {
  if (!nextGraph) nextGraph = await buildReverseGraph("/fake-next", nextFiles, async (p) => nextTexts[p] ?? "", {});
}

const readNext = async (p: string) => nextTexts[p] ?? "";

function changedOf(paths: string[]): ChangedFile[] {
  return paths.map((path) => ({ path, status: "modified", binary: false, ranges: [{ start: 1, end: Infinity }] }));
}

async function runNext(changed: string[], extra: Partial<PickInput> = {}) {
  await buildNext();
  return pickPages({
    changed: changedOf(changed),
    ignore: [],
    graph: nextGraph,
    routes,
    urls: URLS,
    samplePerPattern: 2,
    ...extra,
  });
}

describe("pickPages on a Next-style app", () => {
  it("maps a changed page to its own route", async () => {
    const r = await runNext(["app/about/page.tsx"]);
    expect(r.pages).toEqual([{ url: `${ORIGIN}/about`, reasons: ["route file app/about/page.tsx"] }]);
    expect(r.siteWide).toEqual([]);
    expect(r.unmapped).toEqual([]);
  });

  it("maps a changed layout to every route below it", async () => {
    const r = await runNext(["app/blog/layout.tsx"]);
    expect(r.pages).toEqual([
      { url: `${ORIGIN}/blog/a`, reasons: ["app/blog/layout.tsx covers route file app/blog/[slug]/page.tsx"] },
      { url: `${ORIGIN}/blog/b`, reasons: ["app/blog/layout.tsx covers route file app/blog/[slug]/page.tsx"] },
    ]);
  });

  it("maps a shared component to every page that reaches it, and reports its unresolved import", async () => {
    const r = await runNext(["components/card.tsx"]);
    expect(r.pages).toEqual([
      { url: `${ORIGIN}/about`, reasons: ["imports components/card.tsx via app/about/page.tsx"] },
      { url: `${ORIGIN}/blog/a`, reasons: ["imports components/card.tsx via app/blog/[slug]/page.tsx"] },
      { url: `${ORIGIN}/blog/b`, reasons: ["imports components/card.tsx via app/blog/[slug]/page.tsx"] },
    ]);
    // Mapped by the picker to three pages: an alias import it could not resolve does not make it unmapped.
    expect(r.unmapped).toEqual([]);
  });

  it("lists an unmapped file with an unresolved import once, with that reason", async () => {
    const r = await runNext(["components/stray.tsx"]);
    expect(r.pages).toEqual([]);
    expect(r.unmapped).toEqual([{ file: "components/stray.tsx", why: "unresolved import" }]);
  });

  it("walks a util through two hops to the pages that reach it", async () => {
    const r = await runNext(["lib/money.ts"]);
    expect(r.pages.map((p) => [p.url, p.reasons])).toEqual([
      [`${ORIGIN}/about`, ["imports lib/money.ts via app/about/page.tsx"]],
      [`${ORIGIN}/blog/a`, ["imports lib/money.ts via app/blog/[slug]/page.tsx"]],
      [`${ORIGIN}/blog/b`, ["imports lib/money.ts via app/blog/[slug]/page.tsx"]],
    ]);
  });

  it("maps a public asset through the base scan when there is one", async () => {
    const r = await runNext(["public/hero.jpg"], { baseAssets: new Map([["/hero.jpg", new Set([`${ORIGIN}/`])]]) });
    expect(r.pages).toEqual([{ url: `${ORIGIN}/`, reasons: ["asset /hero.jpg loaded by the base scan"] }]);
  });

  it("maps a public asset without a base to the files that reference it, and walks from each one", async () => {
    const r = await runNext(["public/hero.jpg"], { readFile: readNext });
    expect(r.pages).toEqual([{ url: `${ORIGIN}/`, reasons: ["references /hero.jpg in app/page.tsx"] }]);
  });

  it("finds a logo referenced in a layout and a badge referenced in a component, and walks from each", async () => {
    const logo = await runNext(["public/logo.svg"], { readFile: readNext });
    expect(logo.pages).toEqual([
      { url: `${ORIGIN}/`, reasons: ["references /logo.svg in app/layout.tsx"] },
      { url: `${ORIGIN}/about`, reasons: ["references /logo.svg in app/layout.tsx"] },
      { url: `${ORIGIN}/blog/a`, reasons: ["references /logo.svg in app/layout.tsx"] },
      { url: `${ORIGIN}/blog/b`, reasons: ["references /logo.svg in app/layout.tsx"] },
    ]);
    const badge = await runNext(["public/badge.svg"], { readFile: readNext });
    expect(badge.pages).toEqual([
      { url: `${ORIGIN}/about`, reasons: ["references /badge.svg in components/card.tsx"] },
      { url: `${ORIGIN}/blog/a`, reasons: ["references /badge.svg in components/card.tsx"] },
      { url: `${ORIGIN}/blog/b`, reasons: ["references /badge.svg in components/card.tsx"] },
    ]);
  });

  it("reads only text files for a reference: a binary file that contains the path is not a referrer", async () => {
    const r = await runNext(["public/logo.svg"], { readFile: readNext });
    expect(r.pages.map((p) => p.reasons)).toEqual([
      ["references /logo.svg in app/layout.tsx"],
      ["references /logo.svg in app/layout.tsx"],
      ["references /logo.svg in app/layout.tsx"],
      ["references /logo.svg in app/layout.tsx"],
    ]);
  });

  it("ignores a reference in an ignored file, and lists an asset nothing references as no page", async () => {
    const onlyTest = await runNext(["public/unused-test.svg"], { readFile: readNext });
    expect(onlyTest.pages).toEqual([]);
    expect(onlyTest.unmapped).toEqual([{ file: "public/unused-test.svg", why: "no page" }]);
    const unused = await runNext(["public/unused.png"], { readFile: readNext });
    expect(unused.unmapped).toEqual([{ file: "public/unused.png", why: "no page" }]);
  });

  it("lists a public asset as no page when neither a base nor a source reader can find it", async () => {
    const r = await runNext(["public/hero.jpg"], { baseAssets: new Map() });
    expect(r.pages).toEqual([]);
    expect(r.unmapped).toEqual([{ file: "public/hero.jpg", why: "no page" }]);
    const noBase = await runNext(["public/hero.jpg"]);
    expect(noBase.unmapped).toEqual([{ file: "public/hero.jpg", why: "no page" }]);
  });

  it("makes a global CSS file site-wide when a root layout reaches it", async () => {
    const r = await runNext(["app/globals.css"]);
    expect(r.siteWide).toEqual([{ file: "app/globals.css", reason: "global CSS imported by root layout app/layout.tsx" }]);
    expect(r.pages).toEqual([]);
  });

  it("keeps a component stylesheet on the pages that reach it, not site-wide", async () => {
    const r = await runNext(["components/card.module.css"]);
    expect(r.siteWide).toEqual([]);
    expect(r.pages.map((p) => p.url)).toEqual([`${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`]);
  });

  it("samples a dynamic route's URLs, and maps a dynamic route with no URL to unmapped", async () => {
    const sampled = await runNext(["app/blog/[slug]/page.tsx"], { samplePerPattern: 1 });
    expect(sampled.pages).toEqual([{ url: `${ORIGIN}/blog/a`, reasons: ["route file app/blog/[slug]/page.tsx"] }]);
    const none = await runNext(["app/products/[id]/page.tsx"]);
    expect(none.pages).toEqual([]);
    expect(none.unmapped).toEqual([{ file: "app/products/[id]/page.tsx", why: "dynamic route, no known URL" }]);
  });

  it("lists an API route and a server-only file as not a page file", async () => {
    const api = await runNext(["app/api/hello/route.ts"]);
    expect(api.unmapped).toEqual([{ file: "app/api/hello/route.ts", why: "not a page file" }]);
    const action = await runNext(["lib/actions.ts"], { readFile: readNext });
    expect(action.unmapped).toEqual([{ file: "lib/actions.ts", why: "not a page file" }]);
  });

  it("lists an unreached component as no page, and an unreached util as not a page file", async () => {
    const component = await runNext(["components/orphan.tsx"]);
    expect(component.unmapped).toEqual([{ file: "components/orphan.tsx", why: "no page" }]);
    const util = await runNext(["lib/orphan.ts"]);
    expect(util.unmapped).toEqual([{ file: "lib/orphan.ts", why: "not a page file" }]);
  });

  it("drops ignored files, and sends the root layout and package.json to site-wide", async () => {
    const r = await runNext(["app/about/page.test.tsx", "docs/guide.md", "package.json", "app/layout.tsx"]);
    expect(r.pages).toEqual([]);
    expect(r.unmapped).toEqual([]);
    expect(r.siteWide).toEqual([
      { file: "package.json", reason: "package.json" },
      { file: "app/layout.tsx", reason: "root layout" },
    ]);
  });

  it("terminates on an import cycle and still reaches the page at its edge", async () => {
    const r = await runNext(["components/a.tsx"]);
    expect(r.pages).toEqual([{ url: `${ORIGIN}/about`, reasons: ["imports components/a.tsx via app/about/page.tsx"] }]);
  });

  it("caps at maxPages, one URL per route type first, then the heaviest; the rest go to capped", async () => {
    const baseBytes = new Map([
      [`${ORIGIN}/about`, 100],
      [`${ORIGIN}/blog/a`, 900],
      [`${ORIGIN}/blog/b`, 800],
    ]);
    const r = await runNext(["components/card.tsx"], { maxPages: 2, baseBytes });
    expect(r.pages.map((p) => p.url)).toEqual([`${ORIGIN}/about`, `${ORIGIN}/blog/a`]);
    expect(r.capped.map((p) => p.url)).toEqual([`${ORIGIN}/blog/b`]);
    const one = await runNext(["components/card.tsx"], { maxPages: 1, baseBytes });
    expect(one.pages.map((p) => p.url)).toEqual([`${ORIGIN}/blog/a`]);
    expect(one.capped.map((p) => p.url)).toEqual([`${ORIGIN}/about`, `${ORIGIN}/blog/b`]);
  });

  it("diffs the site-wide sample with the site-wide reason, and picks nothing for a site-wide file without a sample", async () => {
    const sampled = await runNext(["package.json"], { siteSample: [`${ORIGIN}/`, `${ORIGIN}/about`] });
    expect(sampled.siteWide).toEqual([{ file: "package.json", reason: "package.json" }]);
    expect(sampled.pages).toEqual([
      { url: `${ORIGIN}/`, reasons: ["site-wide sample (package.json)"] },
      { url: `${ORIGIN}/about`, reasons: ["site-wide sample (package.json)"] },
    ]);
    const none = await runNext(["package.json"]);
    expect(none.pages).toEqual([]);
  });

  it("caps the site-wide sample at maxPages the same way as the picked pages", async () => {
    const baseBytes = new Map([
      [`${ORIGIN}/about`, 100],
      [`${ORIGIN}/blog/a`, 900],
      [`${ORIGIN}/blog/b`, 800],
    ]);
    const r = await runNext(["package.json"], { siteSample: [`${ORIGIN}/about`, `${ORIGIN}/blog/a`, `${ORIGIN}/blog/b`], maxPages: 2, baseBytes });
    expect(r.pages.map((p) => p.url)).toEqual([`${ORIGIN}/about`, `${ORIGIN}/blog/a`]);
    expect(r.capped.map((p) => p.url)).toEqual([`${ORIGIN}/blog/b`]);
  });
});

describe("pickPages on a Vite-style app with an index and no routes", () => {
  const viteFiles = [
    "src/main.tsx",
    "src/pages/Home.tsx",
    "src/pages/About.tsx",
    "src/components/Hero.tsx",
    "src/lib/fmt.ts",
    "src/lib/orphan.ts",
    "src/shell.tsx",
    "src/rare.tsx",
  ];
  const viteTexts: Record<string, string> = {
    "src/components/Hero.tsx": 'import { fmt } from "../lib/fmt";\nexport default () => fmt;',
    "src/lib/fmt.ts": "export const fmt = 1;",
    "src/lib/orphan.ts": "export const x = 1;",
  };
  const viteUrls = [`${ORIGIN}/`, `${ORIGIN}/about`];
  const pages = (n: number) => Array.from({ length: n }, (_, i) => `${ORIGIN}/p${i}`);

  it("maps indexed files, walks to indexed importers, and does not make a file site-wide below 10 indexed pages", async () => {
    const index = new Map<string, Set<string>>([
      ["src/main.tsx", new Set([`${ORIGIN}/`, `${ORIGIN}/about`])],
      ["src/pages/Home.tsx", new Set([`${ORIGIN}/`])],
      ["src/pages/About.tsx", new Set([`${ORIGIN}/about`])],
      ["src/components/Hero.tsx", new Set([`${ORIGIN}/`])],
    ]);
    const graph = await buildReverseGraph("/fake-vite", viteFiles, async (p) => viteTexts[p] ?? "", {});
    const run = (changed: string[]) =>
      pickPages({ changed: changedOf(changed), ignore: [], graph, routes: [], urls: viteUrls, index, samplePerPattern: 2, maxPages: 30 });

    const hero = await run(["src/components/Hero.tsx"]);
    expect(hero.pages).toEqual([{ url: `${ORIGIN}/`, reasons: ["indexed file src/components/Hero.tsx"] }]);

    const fmt = await run(["src/lib/fmt.ts"]);
    expect(fmt.pages).toEqual([{ url: `${ORIGIN}/`, reasons: ["imports src/lib/fmt.ts via src/components/Hero.tsx"] }]);

    const main = await run(["src/main.tsx"]);
    expect(main.siteWide).toEqual([]);
    expect(main.pages.map((p) => p.url)).toEqual([`${ORIGIN}/`, `${ORIGIN}/about`]);

    const orphan = await run(["src/lib/orphan.ts"]);
    expect(orphan.unmapped).toEqual([{ file: "src/lib/orphan.ts", why: "not a page file" }]);
  });

  it("never applies the 90% rule to fewer than 10 indexed pages, even a file in every one of them", async () => {
    const index = new Map<string, Set<string>>([["src/shell.tsx", new Set(pages(9))]]);
    const graph = await buildReverseGraph("/fake-vite", viteFiles, async () => "", {});
    const r = await pickPages({ changed: changedOf(["src/shell.tsx"]), ignore: [], graph, routes: [], urls: pages(9), index, samplePerPattern: 2, maxPages: 30 });
    expect(r.siteWide).toEqual([]);
    expect(r.pages.map((p) => p.url)).toEqual(pages(9));
  });

  it("applies the 90% rule at the boundary: nine of ten pages is site-wide, eight is not", async () => {
    const index = new Map<string, Set<string>>([
      ["src/shell.tsx", new Set(pages(10).slice(0, 9))],
      ["src/rare.tsx", new Set(pages(10).slice(0, 8))],
      ["src/only-last.tsx", new Set([pages(10)[9]])],
    ]);
    const graph = await buildReverseGraph("/fake-vite", viteFiles, async () => "", {});
    const run = (changed: string[]) =>
      pickPages({ changed: changedOf(changed), ignore: [], graph, routes: [], urls: pages(10), index, samplePerPattern: 2, maxPages: 30 });

    const shell = await run(["src/shell.tsx"]);
    expect(shell.siteWide).toEqual([{ file: "src/shell.tsx", reason: "in 90% of indexed pages" }]);

    const rare = await run(["src/rare.tsx"]);
    expect(rare.siteWide).toEqual([]);
    expect(rare.pages.map((p) => p.url)).toEqual(pages(10).slice(0, 8));
  });

  it("makes a data module site-wide when its importers reach nine of ten indexed pages, and not when they reach eight", async () => {
    // src/data/logos.ts is imported by a shared component that every page imports (the astro-docs logo case): the walk reaches
    // the pages through "imports ... via", and that is labelled site-wide, not a scan of each page.
    const pageFile = (i: number) => `src/pages/P${i}.tsx`;
    const urlOf = (i: number) => `${ORIGIN}/p${i}`;
    const index = new Map<string, Set<string>>(Array.from({ length: 10 }, (_, i) => [pageFile(i), new Set([urlOf(i)])] as const));
    const texts = (pagesUsingNav: number): Record<string, string> => {
      const out: Record<string, string> = { "src/data/logos.ts": "export const logos = [];", "src/shared/nav.tsx": 'import { logos } from "../data/logos";\nexport default () => logos;' };
      for (let i = 0; i < 10; i++) out[pageFile(i)] = i < pagesUsingNav ? 'import Nav from "../shared/nav";\nexport default () => Nav;' : "export default () => null;";
      return out;
    };
    const run = async (pagesUsingNav: number, changed: string) => {
      const t = texts(pagesUsingNav);
      const graph = await buildReverseGraph("/fake-vite", Object.keys(t), async (p) => t[p] ?? "", {});
      return pickPages({ changed: changedOf([changed]), ignore: [], graph, routes: [], urls: Array.from({ length: 10 }, (_, i) => urlOf(i)), index, samplePerPattern: 2, maxPages: 30 });
    };

    const everyPage = await run(10, "src/data/logos.ts");
    expect(everyPage.siteWide).toEqual([{ file: "src/data/logos.ts", reason: "in 100% of indexed pages through its importers" }]);
    expect(everyPage.pages).toEqual([]);

    const eightPages = await run(8, "src/data/logos.ts");
    expect(eightPages.siteWide).toEqual([]);
    expect(eightPages.pages.map((p) => p.url)).toEqual(Array.from({ length: 8 }, (_, i) => urlOf(i)));
  });

  it("never applies the fan-out rule below ten indexed pages", async () => {
    const pageFile = (i: number) => `src/pages/P${i}.tsx`;
    const index = new Map<string, Set<string>>(Array.from({ length: 9 }, (_, i) => [pageFile(i), new Set([`${ORIGIN}/p${i}`])] as const));
    const t: Record<string, string> = { "src/data/logos.ts": "export const logos = [];", "src/shared/nav.tsx": 'import { logos } from "../data/logos";\nexport default () => logos;' };
    for (let i = 0; i < 9; i++) t[pageFile(i)] = 'import Nav from "../shared/nav";\nexport default () => Nav;';
    const graph = await buildReverseGraph("/fake-vite", Object.keys(t), async (p) => t[p] ?? "", {});
    const r = await pickPages({ changed: changedOf(["src/data/logos.ts"]), ignore: [], graph, routes: [], urls: Array.from({ length: 9 }, (_, i) => `${ORIGIN}/p${i}`), index, samplePerPattern: 2, maxPages: 30 });
    expect(r.siteWide).toEqual([]);
    expect(r.pages).toHaveLength(9);
  });
});

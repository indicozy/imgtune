// The Node side of the owner read (diff/index-read.ts) and the chunk map loader it relies on (remote.ts loadSourceMap): the file
// names a framework gives, the dependencies a bundle names, the owners resolved through their frames, and the dev endpoint that
// serves a Next.js server chunk's map. The fetcher is a fake, so no server is needed.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SourceMapData } from "../../src/locate.js";
import { SegmentTable } from "../../src/segment-table.js";
import { chunkFilesOf, dependencyNamesOf, moduleFileOf, ownerFilesOf, projectFileOf, sourceFileOf, type PageOwnerRead } from "../../src/diff/index-read.js";
import { loadSourceMap } from "../../src/remote.js";

const MAP: SourceMapData = { sources: ["file:///proj/components/Card.tsx"], lines: SegmentTable.fromNested([]) };

describe("projectFileOf", () => {
  it("takes an absolute path under the project folder relative to it", () => {
    expect(projectFileOf("/proj/src/components/Hero.astro", "/proj")).toBe("src/components/Hero.astro");
    expect(projectFileOf("src/App.svelte", "/proj")).toBe("src/App.svelte");
  });

  it("keeps only the app-folder part of an absolute path outside the project folder", () => {
    expect(projectFileOf("/elsewhere/shop/src/App.vue", "/proj")).toBe("src/App.vue");
    expect(projectFileOf("/elsewhere/tools/App.vue", "/proj")).toBeUndefined();
  });

  it("refuses node_modules, runtime modules and a path that climbs out", () => {
    expect(projectFileOf("/proj/node_modules/pkg/Card.vue", "/proj")).toBeUndefined();
    expect(projectFileOf("../secret/Card.vue", "/proj")).toBeUndefined();
  });
});

describe("chunkFilesOf and dependencyNamesOf", () => {
  it("takes the project sources of each chunk's map, and drops runtime, virtual and dependency sources", async () => {
    const maps: Record<string, SourceMapData> = {
      "https://s.test/a.js": {
        sources: [
          "webpack://shop/./components/Card.tsx",
          "webpack://next/./src/next-devtools/global.css",
          "turbopack:///[turbopack]/runtime.js",
          "file:///x/node_modules/react/index.js",
          "webpack://@scope/ui/./src/Button.tsx",
        ],
        lines: SegmentTable.fromNested([]),
      },
      "https://s.test/b.css": { sources: ["webpack://shop/./app/globals.css"], lines: SegmentTable.fromNested([]) },
    };
    const loadMap = async (chunk: string) => maps[chunk];
    const out = await chunkFilesOf(["https://s.test/a.js", "https://s.test/b.css", "https://s.test/none.js"], loadMap, { dependencies: new Set(["next", "@scope/ui"]) });
    expect(out.mapped).toBe(2);
    expect(out.files.sort()).toEqual(["app/globals.css", "components/Card.tsx"]);
  });

  it("reads a project's dependency names from its package.json, and none from a missing one", async () => {
    await mkdir(resolve(".imgtune/test-repos"), { recursive: true });
    const dir = await mkdtemp(resolve(".imgtune/test-repos/deps-"));
    try {
      await writeFile(join(dir, "package.json"), JSON.stringify({ dependencies: { next: "1" }, devDependencies: { "@scope/ui": "1" } }));
      expect([...(await dependencyNamesOf(dir))].sort()).toEqual(["@scope/ui", "next"]);
      expect((await dependencyNamesOf(join(dir, "missing"))).size).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ownerFilesOf", () => {
  it("resolves each owner through its frames, and adds the framework file strings", async () => {
    const maps: Record<string, SourceMapData> = {
      "file:///proj/.next/server/card.js": {
        sources: ["file:///proj/components/Card.tsx"],
        lines: SegmentTable.fromNested([[[0, 0, 4, 0]]]),
      },
    };
    const read: PageOwnerRead = {
      owners: [
        { name: "Card", frames: [{ url: "file:///proj/.next/server/card.js", line: 1, col: 1 }] },
        { name: "Unknown", frames: [] },
      ],
      files: ["/proj/src/Hero.astro", "/proj/src/Hero.astro"],
      chunks: [],
      elements: 2,
    };
    const loadMap = async (chunk: string) => maps[chunk.split("?")[0]];
    const files = await ownerFilesOf(read, loadMap, "/proj");
    expect(files.sort()).toEqual(["components/Card.tsx", "src/Hero.astro"]);
  });
});

describe("loadSourceMap", () => {
  const calls: string[] = [];
  let mapBody: Buffer;
  const fetcher = {
    get: async (url: string) => {
      calls.push(url);
      return mapBody;
    },
  };

  beforeAll(() => {
    mapBody = Buffer.from(JSON.stringify({ version: 3, sources: ["file:///proj/components/Card.tsx"], names: [], mappings: "" }));
  });

  afterAll(() => {
    calls.length = 0;
  });

  it("reads a same-origin chunk's map at <chunk>.map, with the query and hash left out of the key", async () => {
    const ctx = { pageUrl: "https://shop.test/p", allowPrivate: false, fetcher: fetcher as never, sourceMaps: new Map() };
    const map = await loadSourceMap(ctx, "https://shop.test/_next/a.js?v=2#x");
    expect(map?.sources).toEqual(["file:///proj/components/Card.tsx"]);
    expect(calls.at(-1)).toBe("https://shop.test/_next/a.js.map");
    await loadSourceMap(ctx, "https://shop.test/_next/a.js");
    expect(calls.length).toBe(1);
  });

  it("reads a server chunk's map from the dev endpoint, for a local target and a file inside the project", async () => {
    const ctx = { pageUrl: "http://127.0.0.1:3137/p", allowPrivate: true, projectDir: "/proj", fetcher: fetcher as never, sourceMaps: new Map() };
    await loadSourceMap(ctx, "file:///proj/.next/dev/server/chunks/ssr/page.js?4");
    expect(calls.at(-1)).toBe(`http://127.0.0.1:3137/__nextjs_source-map?filename=${encodeURIComponent("/proj/.next/dev/server/chunks/ssr/page.js")}`);
  });

  it("does not read a file outside the project, nor any file on a public page", async () => {
    const before = calls.length;
    const local = { pageUrl: "http://127.0.0.1:3137/p", allowPrivate: true, projectDir: "/proj", fetcher: fetcher as never, sourceMaps: new Map() };
    expect(await loadSourceMap(local, "file:///etc/passwd.js")).toBeUndefined();
    const remote = { pageUrl: "https://shop.test/p", allowPrivate: false, projectDir: "/proj", fetcher: fetcher as never, sourceMaps: new Map() };
    expect(await loadSourceMap(remote, "file:///proj/.next/x.js")).toBeUndefined();
    expect(calls.length).toBe(before);
  });

  it("stops at the map cap of its context", async () => {
    const ctx = { pageUrl: "https://shop.test/p", allowPrivate: false, fetcher: fetcher as never, sourceMaps: new Map(), sourceMapCap: 1 };
    await loadSourceMap(ctx, "https://shop.test/a.js");
    expect(await loadSourceMap(ctx, "https://shop.test/b.js")).toBeUndefined();
  });
});

describe("dev module URLs (Vite, Astro dev: no source map is served)", () => {
  const ORIGIN = "http://dev.test";

  it("maps a same-origin module URL to the project file it serves, query and all", () => {
    expect(moduleFileOf(`${ORIGIN}/src/components/Header.astro?astro&type=script&index=0&lang.ts`, ORIGIN)).toBe("src/components/Header.astro");
    expect(moduleFileOf(`${ORIGIN}/src/assets/styles/tailwind.css`, ORIGIN)).toBe("src/assets/styles/tailwind.css");
  });

  it("refuses another origin, a virtual or dependency module, and a file that is not source", () => {
    expect(moduleFileOf("http://other.test/src/a.tsx", ORIGIN)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/@id/astro/runtime/client.js`, ORIGIN)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/@fs/home/x/src/a.tsx`, ORIGIN)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/node_modules/react/index.js`, ORIGIN)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/src/logo.png`, ORIGIN)).toBeUndefined();
  });

  it("maps a /@fs/ module (a file outside the app folder) to its path from the app folder", () => {
    expect(moduleFileOf(`${ORIGIN}/@fs/home/x/repo/packages/ui/Button.tsx?t=1`, ORIGIN, "/home/x/repo/app")).toBe("../packages/ui/Button.tsx");
    expect(moduleFileOf(`${ORIGIN}/@fs/home/x/repo/packages/ui/node_modules/a.tsx`, ORIGIN, "/home/x/repo/app")).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/@fs/home/x/repo/packages/ui/Button.tsx`, ORIGIN)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/@fs/home/x/repo/app/.nuxt/nuxt-fonts-global.css`, ORIGIN, "/home/x/repo/app")).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/_nuxt/@fs/home/x/repo/app/shared/utils/pull.ts`, ORIGIN, "/home/x/repo/app")).toBe("shared/utils/pull.ts");
  });

  it("a module URL without a map is looked for on disk: a /_nuxt/ path is an app/ file, a generated folder is not a source", () => {
    const onDisk = new Set(["app/pages/blog/[slug].vue", "app/components/x.vue"]);
    const exists = (rel: string) => onDisk.has(rel);
    expect(moduleFileOf(`${ORIGIN}/_nuxt/pages/blog/[slug].vue`, ORIGIN, "/home/x/repo/app", exists)).toBe("app/pages/blog/[slug].vue");
    expect(moduleFileOf(`${ORIGIN}/_nuxt/plugins/missing.ts`, ORIGIN, "/home/x/repo/app", exists)).toBeUndefined();
    expect(moduleFileOf(`${ORIGIN}/.nuxt/nuxt-fonts-global.css`, ORIGIN, "/home/x/repo/app", () => true)).toBeUndefined();
  });

  it("resolves a source named relative to its map's URL, the way Vite writes module maps", () => {
    const map = `${ORIGIN}/@fs/home/x/repo/packages/ui/reactUtils.ts.map`;
    expect(sourceFileOf("reactUtils.ts", map, "/home/x/repo/app")).toBe("../packages/ui/reactUtils.ts");
    expect(sourceFileOf("App.tsx", `${ORIGIN}/App.tsx.map`, "/home/x/repo/app")).toBe("App.tsx");
    expect(sourceFileOf("file:///home/x/repo/app/components/Card.tsx", map, "/home/x/repo/app")).toBe("components/Card.tsx");
    expect(sourceFileOf("webpack://shop/./components/Hero.tsx", map, "/home/x/repo/app")).toBe("components/Hero.tsx");
    expect(sourceFileOf("../../node_modules/react/index.js", map, "/home/x/repo/app")).toBeUndefined();
  });

  it("a module with a map is named by its map's sources, not by its URL (Nuxt serves app/ under /_nuxt/)", async () => {
    const chunk = `${ORIGIN}/_nuxt/pages/admin/index.vue`;
    const out = await chunkFilesOf([chunk], async () => ({ sources: ["../../../app/pages/admin/index.vue"], lines: SegmentTable.fromNested([]) }), { origin: ORIGIN, projectDir: "/home/x/repo/app" });
    expect(out.files).toEqual(["app/pages/admin/index.vue"]);
  });

  it("chunk files of a map with relative sources are the files those sources name", async () => {
    const chunk = `${ORIGIN}/@fs/home/x/repo/packages/ui/reactUtils.ts`;
    const out = await chunkFilesOf([chunk], async () => ({ sources: ["reactUtils.ts"], lines: SegmentTable.fromNested([]) }), { origin: ORIGIN, projectDir: "/home/x/repo/app" });
    expect(out.mapped).toBe(1);
    expect(out.files).toEqual(["../packages/ui/reactUtils.ts"]);
  });

  it("chunk files take the module URLs of a page that has no source map", async () => {
    const out = await chunkFilesOf([`${ORIGIN}/src/components/Header.astro?astro&type=script&index=0&lang.ts`, `${ORIGIN}/src/assets/styles/tailwind.css`], async () => undefined, {
      origin: ORIGIN,
    });
    expect(out.mapped).toBe(0);
    expect(out.files.sort()).toEqual(["src/assets/styles/tailwind.css", "src/components/Header.astro"]);
  });

  it("an owner whose frames are dev module URLs resolves to that module's file", async () => {
    const read: PageOwnerRead = {
      owners: [{ name: "Card", frames: [{ url: `${ORIGIN}/src/components/Card.tsx?t=1`, line: 4, col: 2 }] }],
      files: [],
      chunks: [],
      elements: 1,
    };
    expect(await ownerFilesOf(read, async () => undefined, "/proj", ORIGIN)).toEqual(["src/components/Card.tsx"]);
    expect(await ownerFilesOf(read, async () => undefined, "/proj")).toEqual([]);
  });
});

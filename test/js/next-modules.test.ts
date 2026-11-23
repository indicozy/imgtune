import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moduleRootOf, namesOfChunk, readNextBuild, servedNameOf, namesFor, nameOfKey, NAMES_MAX, parseClientManifest, scanClientManifest, type NextBuild } from "../../src/js/next-modules.js";
import { runJsCssFindings } from "../../src/js/run-level.js";
import type { PageJsCssInput } from "../../src/js/page-input.js";

const MANIFEST = `globalThis.__RSC_MANIFEST["/cart"] = {"clientModules":{` +
  `"[project]/src/customComponents/cart/Cart.jsx":{"id":123,"chunks":["static/chunks/a.js"]},` +
  `"[project]/src/customComponents/cart/Cart.jsx <module evaluation>":{"id":124,"chunks":[]},` +
  `"[project]/node_modules/.pnpm/framer-motion@11.0.0/node_modules/framer-motion/dist/index.mjs":{"id":"abc","chunks":[]}},` +
  `"entryCSSFiles":{}};`;

describe("parseClientManifest", () => {
  it("maps each module id to its project path (module evaluation suffix dropped) or package name", () => {
    const names = parseClientManifest(MANIFEST);
    expect(names.get("123")).toEqual({ name: "src/customComponents/cart/Cart.jsx", project: true });
    expect(names.get("124")).toEqual({ name: "src/customComponents/cart/Cart.jsx", project: true });
    expect(names.get("abc")).toEqual({ name: "framer-motion", project: false });
    expect(names.has("999")).toBe(false);
  });

  it("gives nothing for text with no client modules", () => {
    expect(parseClientManifest('{"entryCSSFiles":{}}').size).toBe(0);
    expect(parseClientManifest("not a manifest {{{").size).toBe(0);
  });
});

describe("scanClientManifest: a name counts as listed only when its chunks are not empty", () => {
  it("names both modules, but lists only the one with chunks", () => {
    const text = `{"clientModules":{` +
      `"[project]/src/a/ModA.jsx":{"id":1,"name":"*","chunks":[],"async":false},` +
      `"[project]/src/b/ModB.jsx":{"id":2,"name":"*","chunks":["x.js"],"async":false}}}`;
    const scan = scanClientManifest(text);
    expect(scan.names.get("1")).toEqual({ name: "src/a/ModA.jsx", project: true });
    expect(scan.names.get("2")).toEqual({ name: "src/b/ModB.jsx", project: true });
    expect([...scan.listed]).toEqual(["src/b/ModB.jsx"]);
  });

  it("counts an entry with no chunks key as listed (the old behavior)", () => {
    const text = `{"clientModules":{"[project]/src/c/ModC.jsx":{"id":3,"name":"*"}}}`;
    expect([...scanClientManifest(text).listed]).toEqual(["src/c/ModC.jsx"]);
  });

  it("does not let one entry's chunks key bleed into the next entry", () => {
    const text = `{"clientModules":{` +
      `"[project]/src/d/ModD.jsx":{"id":4,"name":"*","chunks":[]},` +
      `"[project]/src/e/ModE.jsx":{"id":5,"name":"*","chunks":["y.js"]}}}`;
    expect([...scanClientManifest(text).listed]).toEqual(["src/e/ModE.jsx"]);
  });

  it("keeps parseClientManifest's id to name map unchanged", () => {
    const text = `{"clientModules":{"[project]/src/f/ModF.jsx":{"id":6,"name":"*","chunks":[]}}}`;
    expect(parseClientManifest(text).get("6")).toEqual({ name: "src/f/ModF.jsx", project: true });
  });
});

describe("readNextBuild counts a module as listed by the routes that load it", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "imgtune-next-listed-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("gives routes.listed 1 of 2 for a module used by one of two routes", async () => {
    const used = `{"clientModules":{"[project]/src/cart/CartDrawer.jsx":{"id":9,"name":"*","chunks":["cart.js"],"async":false}}}`;
    const unused = `{"clientModules":{"[project]/src/cart/CartDrawer.jsx":{"id":9,"name":"*","chunks":[],"async":false}}}`;
    for (const [route, text] of [["home", unused], ["checkout", used]] as const) {
      const dir = join(root, ".next", "server", "app", route);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "page_client-reference-manifest.js"), text);
    }
    await mkdir(join(root, ".next", "static", "chunks"), { recursive: true });
    await writeFile(join(root, ".next", "BUILD_ID"), "build-2");
    const build = await readNextBuild(root);
    expect(build?.names.get("9")?.name).toBe("src/cart/CartDrawer.jsx");
    expect(build?.names.get("9")?.routes).toEqual({ listed: 1, of: 2 });
  });
});

describe("nameOfKey", () => {
  it("rejects keys that are not plain project files or packages", () => {
    expect(nameOfKey("[project]/../../etc/passwd")).toBeUndefined();
    expect(nameOfKey("[externals]/next/dist/x.js")).toBeUndefined();
    expect(nameOfKey("[project]/src/a\u0007.tsx")).toBeUndefined();
    expect(nameOfKey(`[project]/${"a".repeat(2000)}`)).toBeUndefined();
  });

  it("keeps a project path with spaces whole", () => {
    expect(nameOfKey("[project]/src/my app/Cart.jsx")).toEqual({ name: "src/my app/Cart.jsx", project: true });
  });
});

describe("namesFor", () => {
  it("lists project files first, each once, at most NAMES_MAX", () => {
    const names = new Map<string, { name: string; project: boolean }>([
      ["1", { name: "framer-motion", project: false }],
      ...Array.from({ length: 12 }, (_, i) => [String(i + 2), { name: `src/f/F${i}.tsx`, project: true }] as const),
    ]);
    const found = namesFor(["1", "2", "2", "3", "999"], names);
    expect(found?.map((m) => m.name)).toEqual(["src/f/F0.tsx", "src/f/F1.tsx", "framer-motion"]);
    expect(namesFor(Array.from(names.keys()), names)).toHaveLength(NAMES_MAX);
    expect(namesFor(["999"], names)).toBeUndefined();
  });
});

describe("readNextBuild and the chunk guard", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "imgtune-next-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function fixtureBuild(buildId: boolean, chunk = "abc123.js"): Promise<void> {
    const app = join(root, ".next", "server", "app", "cart");
    await mkdir(app, { recursive: true });
    await writeFile(join(app, "page_client-reference-manifest.js"), MANIFEST);
    await mkdir(join(root, ".next", "static", "chunks"), { recursive: true });
    await writeFile(join(root, ".next", "static", "chunks", chunk), "");
    if (buildId) await writeFile(join(root, ".next", "BUILD_ID"), "build-1");
  }

  it("reads the names and the chunk files when .next/BUILD_ID exists", async () => {
    await fixtureBuild(true);
    const build = await readNextBuild(root);
    expect(build?.names.get("123")?.name).toBe("src/customComponents/cart/Cart.jsx");
    expect(build?.chunkFiles.has("abc123.js")).toBe(true);
  });

  it("gives no build without .next/BUILD_ID, so nothing is named", async () => {
    await fixtureBuild(false);
    expect(await readNextBuild(root)).toBeUndefined();
    expect(await readNextBuild(join(root, "missing"))).toBeUndefined();
  });

  it("names a served chunk only when its file name is one of the build's chunk files", async () => {
    await fixtureBuild(true);
    const build = (await readNextBuild(root)) as NextBuild;
    expect(namesOfChunk("https://shop.example/_next/static/chunks/abc123.js", ["123"], build)?.[0]?.name).toBe(
      "src/customComponents/cart/Cart.jsx",
    );
    // A chunk the build does not hold (another build, a renamed file) is not named, even with a matching module id.
    expect(namesOfChunk("https://shop.example/_next/static/chunks/other999.js", ["123"], build)).toBeUndefined();
    expect(namesOfChunk("not a url", ["123"], build)).toBeUndefined();
  });

  it("compares the decoded last path segment of the served URL", () => {
    expect(servedNameOf("https://shop.example/_next/static/chunks/a%20b.js?v=2")).toBe("a b.js");
  });

  it("does not name a mismatched chunk in a run (the guard reaches the findings)", async () => {
    await fixtureBuild(true);
    const build = (await readNextBuild(root)) as NextBuild;
    const chunk = (url: string) => ({
      url,
      kind: "js" as const,
      totalBytes: 1000,
      usedBytes: 0,
      transferBytes: 400,
      modules: [],
      hasMap: false,
      markupNamed: true,
      moduleIds: ["123"],
    });
    const page = (url: string): PageJsCssInput => ({ pageUrl: "https://shop.example/cart", afterScroll: true, chunks: [chunk(url)] });
    const [named, unnamed] = [
      await runJsCssFindings([page("https://shop.example/_next/static/chunks/abc123.js")], () => "cart", undefined, build),
      await runJsCssFindings([page("https://shop.example/_next/static/chunks/other999.js")], () => "cart", undefined, build),
    ];
    expect(named.get("https://shop.example/cart")?.findings[0].details?.modules).toEqual(["src/customComponents/cart/Cart.jsx"]);
    expect(unnamed.get("https://shop.example/cart")?.findings[0].details?.modules).toBeUndefined();
  });
});

describe("moduleRootOf: which runs name the modules", () => {
  const cwd = "/work/app";
  it("names nothing without --dev or --root", () => {
    expect(moduleRootOf({}, cwd)).toBeUndefined();
  });

  it("uses the cwd for --dev alone, and --root (resolved against the cwd) when it is given", () => {
    expect(moduleRootOf({ dev: "http://localhost:3000" }, cwd)).toBe(resolve(cwd));
    expect(moduleRootOf({ dev: "http://localhost:3000", root: "web" }, cwd)).toBe(join(cwd, "web"));
    expect(moduleRootOf({ root: "/abs/app" }, cwd)).toBe("/abs/app");
  });
});

describe("absolute manifest keys (a webpack build)", () => {
  const manifest = (key: string) => `{"clientModules":{"${key}":{"id":7,"chunks":[]}}}`;

  it("names a file inside the project root by its path relative to the root", () => {
    expect(parseClientManifest(manifest("/srv/shop/src/cart/Cart.jsx <module evaluation>"), "/srv/shop").get("7")).toEqual({ name: "src/cart/Cart.jsx", project: true });
    expect(nameOfKey("/srv/shop/src/cart/Cart.jsx", "/srv/shop")).toEqual({ name: "src/cart/Cart.jsx", project: true });
  });

  it("names nothing outside the root, a sibling folder with the same prefix, or a key with '..'", () => {
    expect(parseClientManifest(manifest("/etc/passwd.js"), "/srv/shop").size).toBe(0);
    expect(parseClientManifest(manifest("/srv/shopping/x.js"), "/srv/shop").size).toBe(0);
    expect(parseClientManifest(manifest("/srv/shop/../etc/x.js"), "/srv/shop").size).toBe(0);
  });

  it("names nothing without a root", () => {
    expect(nameOfKey("/srv/shop/src/cart/Cart.jsx")).toBeUndefined();
  });
});


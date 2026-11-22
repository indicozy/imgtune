import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { namesFor, nameOfKey, NAMES_MAX, parseClientManifest, readNextModules } from "../../src/js/next-modules.js";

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

describe("readNextModules", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "imgtune-next-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reads the client-reference manifests under .next/server/app", async () => {
    const dir = join(root, ".next", "server", "app", "cart");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "page_client-reference-manifest.js"), MANIFEST);
    const names = await readNextModules(root);
    expect(names.get("123")?.name).toBe("src/customComponents/cart/Cart.jsx");
    expect(names.get("abc")?.name).toBe("framer-motion");
  });

  it("gives no names, and does not fail, without a build folder", async () => {
    expect((await readNextModules(root)).size).toBe(0);
  });
});

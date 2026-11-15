// The import scanner and resolver (imports.ts): what a source file imports (scanImports), where a specifier points
// (makeResolver, readTsconfig), and the reverse graph from changed files to the files that reach them (buildReverseGraph,
// importersOf). Tests use fixed text and a fake reader; readTsconfig is tested on a throwaway folder under .imgtune.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildReverseGraph, importersOf, makeResolver, readTsconfig, scanImports } from "../../src/diff/imports.js";

const refsOf = (path: string, text: string) => scanImports(path, text).map((r) => [r.kind, r.specifier, r.line, r.resolvable]);

describe("scanImports: JavaScript and TypeScript", () => {
  it("finds the static import and export forms with their lines", () => {
    const text = [
      'import React from "react";',
      'import { a, b as c } from "./ab";',
      'import * as ns from "./ns";',
      'import "./side-effect.css";',
      'import type { T } from "./types";',
      'export { x } from "./x";',
      'export * from "./star";',
      'export * as all from "./all";',
      "export const local = 1;",
      "export function f() { return 2; }",
    ].join("\n");
    expect(refsOf("src/a.tsx", text)).toEqual([
      ["static", "react", 1, true],
      ["static", "./ab", 2, true],
      ["static", "./ns", 3, true],
      ["static", "./side-effect.css", 4, true],
      ["static", "./types", 5, true],
      ["static", "./x", 6, true],
      ["static", "./star", 7, true],
      ["static", "./all", 8, true],
    ]);
  });

  it("finds dynamic import() and require() calls", () => {
    const text = ['const page = await import("./pages/home");', 'const fs = require("node:fs");', "const m = require('./m');"].join("\n");
    expect(refsOf("src/a.js", text)).toEqual([
      ["dynamic", "./pages/home", 1, true],
      ["require", "node:fs", 2, true],
      ["require", "./m", 3, true],
    ]);
  });

  it("ignores import text in line and block comments, and in string contents", () => {
    const text = [
      '// import x from "./no1";',
      '/* import y from "./no2"; */',
      "/**",
      ' * require("./no3")',
      " */",
      'const s = "import z from \'./no4\'";',
      "const t = 'require(\"./no5\")';",
      'const u = `import("./no6")`;',
      'import real from "./real";',
    ].join("\n");
    expect(refsOf("src/a.ts", text)).toEqual([["static", "./real", 9, true]]);
  });

  it("keeps a JSX text apostrophe from hiding the imports after it", () => {
    const text = ["const a = <p>Don't stop</p>;", 'import real from "./real";'].join("\n");
    expect(refsOf("app/page.tsx", text)).toEqual([["static", "./real", 2, true]]);
  });

  it("keeps regular expressions with quotes or comment markers from breaking the scan", () => {
    const text = ["const r = /[\"'//]+/g;", 'const q = /\\/\\//;', 'import a from "./a";'].join("\n");
    expect(refsOf("src/a.ts", text)).toEqual([["static", "./a", 3, true]]);
  });

  it("lists computed and template-literal dynamic imports as unresolvable, and never guesses them", () => {
    const text = ["const p = import(`./pages/${name}.tsx`);", 'const q = import("./plain" + suffix);', 'const r = import(`./fixed`);'].join("\n");
    const refs = scanImports("src/a.ts", text);
    expect(refs.map((r) => [r.kind, r.line, r.resolvable])).toEqual([
      ["dynamic", 1, false],
      ["dynamic", 2, false],
      ["dynamic", 3, false],
    ]);
    expect(refs[0].specifier).toContain("./pages/");
  });

  it("ignores property calls such as obj.import(...) and import.meta, and TypeScript import aliases resolve through require", () => {
    const text = ['loader.import("./no");', 'cache.require("./no2");', 'const u = import.meta.glob("./no3/*");', 'import x = require("./alias");'].join("\n");
    expect(refsOf("src/a.ts", text)).toEqual([["require", "./alias", 4, true]]);
  });

  it("reads image and media imports as assets, and CSS module imports as static", () => {
    const text = ['import hero from "./hero.jpg";', 'import logo from "./logo.svg";', 'import styles from "./button.module.css";', 'const w = import("./poster.webp");'].join("\n");
    expect(refsOf("src/a.tsx", text)).toEqual([
      ["asset", "./hero.jpg", 1, true],
      ["asset", "./logo.svg", 2, true],
      ["static", "./button.module.css", 3, true],
      ["asset", "./poster.webp", 4, true],
    ]);
  });

  it("reads .mjs, .cjs and .mdx-free JS the same way, and returns nothing for unknown extensions", () => {
    expect(refsOf("lib/a.mjs", 'import a from "./a";')).toEqual([["static", "./a", 1, true]]);
    expect(refsOf("lib/a.cjs", 'const a = require("./a");')).toEqual([["require", "./a", 1, true]]);
    expect(refsOf("notes.txt", 'import a from "./a";')).toEqual([]);
  });
});

describe("scanImports: CSS and SCSS", () => {
  it("reads @import in CSS (plain and url() forms), and not url() in declarations", () => {
    const text = ['@import "./base.css";', '@import url("./reset.css") screen;', ".hero { background: url(./hero.png); }", "/* @import \"./commented.css\"; */"].join("\n");
    expect(refsOf("styles/main.css", text)).toEqual([
      ["css", "./base.css", 1, true],
      ["css", "./reset.css", 2, true],
    ]);
  });

  it("ignores // comments in SCSS imports but keeps the imports on other lines", () => {
    const text = ['// @import "./old";', '@import "./theme";'].join("\n");
    expect(refsOf("styles/main.scss", text)).toEqual([["css", "./theme", 2, true]]);
  });
});

describe("scanImports: framework files read only in their script parts", () => {
  it("reads the Astro frontmatter and <script> blocks, not the markup", () => {
    const text = [
      "---",
      'import Layout from "../layouts/Layout.astro";',
      "const title = 'x';",
      "---",
      "<Layout>",
      '  <p>import Nope from "./nope";</p>',
      "</Layout>",
      "<script>",
      '  import tick from "./tick";',
      "</script>",
    ].join("\n");
    expect(refsOf("src/pages/index.astro", text)).toEqual([
      ["static", "../layouts/Layout.astro", 2, true],
      ["static", "./tick", 9, true],
    ]);
  });

  it("reads Vue and Svelte script blocks only", () => {
    const vue = ['<template><p>import no from "./no"</p></template>', '<script setup lang="ts">', 'import A from "./A.vue";', "</script>", "<style>@import \"./no.css\";</style>"].join("\n");
    expect(refsOf("src/App.vue", vue)).toEqual([["static", "./A.vue", 3, true]]);
    const svelte = ["<script>", '  import B from "./B.svelte";', "</script>", "<p>require('./no')</p>"].join("\n");
    expect(refsOf("src/App.svelte", svelte)).toEqual([["static", "./B.svelte", 2, true]]);
  });

  it("reads MDX import and export blocks, not prose or fenced code", () => {
    const text = [
      'import Chart from "./Chart";',
      "",
      "import the data from here, that is prose.",
      "",
      "```js",
      'import fenced from "./fenced";',
      "```",
      "",
      'export const meta = { title: "x" };',
      "",
      'export { Btn } from "./Btn";',
    ].join("\n");
    expect(refsOf("content/post.mdx", text)).toEqual([
      ["static", "./Chart", 1, true],
      ["static", "./Btn", 11, true],
    ]);
  });
});

describe("makeResolver", () => {
  const files = new Set([
    "src/a.ts",
    "src/util.ts",
    "src/util2.js",
    "src/components/index.tsx",
    "src/components/button.tsx",
    "src/shared/x.ts",
    "src/app/page.tsx",
    "src/hero.jpg",
    "src/lib/db.ts",
    "src/lib/util.ts",
    "b/x.ts",
    "a/x.ts",
    "components/button.tsx",
    "src/styles.module.css",
  ]);

  it("resolves relative paths with extension and index probing", () => {
    const r = makeResolver("/repo", files);
    expect(r.resolve("./util", "src/a.ts")).toBe("src/util.ts");
    expect(r.resolve("./components", "src/a.ts")).toBe("src/components/index.tsx");
    expect(r.resolve("./hero.jpg", "src/a.ts")).toBe("src/hero.jpg");
    expect(r.resolve("./styles.module.css", "src/a.ts")).toBe("src/styles.module.css");
    expect(r.resolve("../shared/x", "src/app/page.tsx")).toBe("src/shared/x.ts");
  });

  it("maps an ESM .js specifier to its .ts source", () => {
    const r = makeResolver("/repo", files);
    expect(r.resolve("./util2.js", "src/a.ts")).toBe("src/util2.js");
    expect(r.resolve("./util.js", "src/a.ts")).toBe("src/util.ts");
  });

  it("returns undefined for a missing relative file and for bare package specifiers", () => {
    const r = makeResolver("/repo", files);
    expect(r.resolve("./missing", "src/a.ts")).toBeUndefined();
    expect(r.resolve("react", "src/a.ts")).toBeUndefined();
    expect(r.resolve("react/jsx-runtime", "src/a.ts")).toBeUndefined();
    expect(r.resolve("@scope/pkg", "src/a.ts")).toBeUndefined();
  });

  it("applies tsconfig paths with wildcards, relative to the root when there is no baseUrl", () => {
    const r = makeResolver("/repo", files, { paths: { "@/*": ["./src/*"] } });
    expect(r.resolve("@/lib/db", "src/app/page.tsx")).toBe("src/lib/db.ts");
    expect(r.resolve("@/lib/nothing", "src/app/page.tsx")).toBeUndefined();
  });

  it("prefers the longest matching paths prefix", () => {
    const r = makeResolver("/repo", files, { paths: { "@/*": ["./a/*"], "@/lib/*": ["./b/*"] } });
    expect(r.resolve("@/lib/x", "src/a.ts")).toBe("b/x.ts");
    expect(r.resolve("@/x", "src/a.ts")).toBe("a/x.ts");
  });

  it("resolves a baseUrl-relative specifier and paths targets relative to baseUrl", () => {
    const withBase = makeResolver("/repo", files, { baseUrl: "src", paths: { "components/*": ["components/*"] } });
    expect(withBase.resolve("lib/util", "src/app/page.tsx")).toBe("src/lib/util.ts");
    expect(withBase.resolve("components/button", "src/app/page.tsx")).toBe("src/components/button.tsx");
    const bareBase = makeResolver("/repo", files, { baseUrl: "." });
    expect(bareBase.resolve("react", "src/a.ts")).toBeUndefined();
  });
});

describe("readTsconfig", () => {
  const root = join(new URL("../..", import.meta.url).pathname, ".imgtune", "test-repos");
  let dir: string;

  beforeAll(async () => {
    await mkdir(root, { recursive: true });
    dir = await mkdtemp(join(root, "tsconfig-"));
    await mkdir(join(dir, "configs"));
    // Comments, a trailing comma and a path with "//" inside a string, as tsconfig files have them.
    await writeFile(
      join(dir, "tsconfig.json"),
      [
        "{",
        "  // the app",
        '  "extends": "./configs/base.json",',
        '  "compilerOptions": {',
        '    "paths": { "@/*": ["./*"], "url/*": ["https://x//*"], },',
        "  },",
        "}",
      ].join("\n"),
    );
    await writeFile(join(dir, "configs", "base.json"), '{ /* shared */ "compilerOptions": { "baseUrl": "../src", }, }');
    const js = join(dir, "js");
    await mkdir(js);
    await writeFile(join(js, "jsconfig.json"), '{"compilerOptions": {"baseUrl": "."}}');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads comments and trailing commas, and follows one level of extends for baseUrl", async () => {
    expect(await readTsconfig(dir)).toEqual({ baseUrl: "src", paths: { "@/*": ["./*"], "url/*": ["https://x//*"] } });
  });

  it("reads jsconfig.json when there is no tsconfig.json, and gives undefined when there is neither", async () => {
    expect(await readTsconfig(join(dir, "js"))).toEqual({ baseUrl: ".", paths: undefined });
    expect(await readTsconfig(join(dir, "configs"))).toBeUndefined();
  });

  it("keeps baseUrl unset for a paths-only config and rewrites its targets from the folder of the config that set them", async () => {
    const pathsRoot = join(dir, "paths-only");
    await mkdir(join(pathsRoot, "configs"), { recursive: true });
    await writeFile(join(pathsRoot, "tsconfig.json"), '{"extends": "./configs/base.json"}');
    await writeFile(join(pathsRoot, "configs", "base.json"), '{"compilerOptions": {"paths": {"@/*": ["./src/*"]}}}');
    const loaded = await readTsconfig(pathsRoot);
    expect(loaded).toEqual({ paths: { "@/*": ["configs/src/*"] } });
    expect(loaded?.baseUrl).toBeUndefined();
    const files = new Set(["configs/src/lib/db.ts", "config.ts"]);
    const resolver = makeResolver(pathsRoot, files, loaded);
    expect(resolver.resolve("@/lib/db", "app/page.tsx")).toBe("configs/src/lib/db.ts");
    expect(resolver.resolve("config", "app/page.tsx")).toBeUndefined();
  });
});

describe("buildReverseGraph and importersOf", () => {
  const sources: Record<string, string> = {
    "src/app/page.tsx": 'import Card from "../components/card";\nimport hero from "../hero.jpg";\nconst x = import(`./pages/${slug}`);\nimport missing from "./nope";\nimport React from "react";',
    "src/components/card.tsx": 'import { format } from "../util";\nimport s from "./card.module.css";',
    "src/util.ts": 'import { cycle } from "./cycle";\nexport const format = 1;',
    "src/cycle.ts": 'import { format } from "./util";\nexport const cycle = 2;',
    "src/hero.jpg": "",
    "src/components/card.module.css": '@import "./base.css";',
    "src/components/base.css": "",
  };
  const files = Object.keys(sources);

  it("maps each resolved target to its importers and lists the unresolved imports", async () => {
    const graph = await buildReverseGraph("/no-such-root-for-imgtune", files, async (p) => sources[p]);
    expect([...(graph.importers.get("src/components/card.tsx") ?? [])]).toEqual(["src/app/page.tsx"]);
    expect([...(graph.importers.get("src/util.ts") ?? [])].sort()).toEqual(["src/components/card.tsx", "src/cycle.ts"]);
    expect([...(graph.importers.get("src/hero.jpg") ?? [])]).toEqual(["src/app/page.tsx"]);
    expect([...(graph.importers.get("src/components/base.css") ?? [])]).toEqual(["src/components/card.module.css"]);
    expect(graph.unresolved.map((u) => [u.file, u.ref.specifier, u.ref.resolvable])).toEqual([
      ["src/app/page.tsx", "./pages/${}", false],
      ["src/app/page.tsx", "./nope", true],
    ]);
  });

  it("walks importers transitively, terminates on cycles, and excludes the starting file", async () => {
    const graph = await buildReverseGraph("/no-such-root-for-imgtune", files, async (p) => sources[p]);
    expect([...importersOf("src/util.ts", graph)].sort()).toEqual(["src/app/page.tsx", "src/components/card.tsx", "src/cycle.ts"]);
    expect(importersOf("src/app/page.tsx", graph).size).toBe(0);
  });

  it("ends a walk at files that satisfy stop, keeping them in the result", async () => {
    const graph = await buildReverseGraph("/no-such-root-for-imgtune", files, async (p) => sources[p]);
    // util <- card <- page: page satisfies stop, so it is kept and not walked past. cycle still leads back to util.
    const reached = importersOf("src/util.ts", graph, (f) => f.startsWith("src/app/"));
    expect([...reached].sort()).toEqual(["src/app/page.tsx", "src/components/card.tsx", "src/cycle.ts"]);
    expect([...importersOf("src/cycle.ts", graph, (f) => f === "src/components/card.tsx")].sort()).toEqual([
      "src/components/card.tsx",
      "src/util.ts",
    ]);
  });

  it("resolves a CSS @import written without ./ against the importing file, and ignores package names quietly", async () => {
    const src: Record<string, string> = {
      "src/app/site.css": '@import "theme.css";\n@import \'tailwindcss\';',
      "src/app/theme.css": "",
    };
    const graph = await buildReverseGraph("/no-such-root-for-imgtune", Object.keys(src), async (p) => src[p]);
    expect([...(graph.importers.get("src/app/theme.css") ?? [])]).toEqual(["src/app/site.css"]);
    expect(graph.unresolved).toEqual([]);
  });
});

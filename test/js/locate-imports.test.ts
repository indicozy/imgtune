import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { listSourceFiles, locateImports } from "../../src/js/locate-imports.js";
import type { ResourceFinding } from "../../src/resources/types.js";

const ROOT = resolve("test/fixtures/js-project");

const finding = (id: string, details: Record<string, unknown>): ResourceFinding => ({
  id,
  kind: "js",
  url: "https://site.test/app.js",
  bytes: 1,
  savedBytes: 1,
  estimate: true,
  title: id,
  fix: [],
  details,
});

describe("listSourceFiles", () => {
  it("lists the scannable source files under the root, relative and sorted", async () => {
    expect(await listSourceFiles(ROOT)).toEqual(["src/app.tsx", "src/chart.ts", "src/other.ts"]);
  });
});

describe("locateImports", () => {
  it("locates a never-runs module at its first direct static importer", async () => {
    const found = [finding("js:never:1", { module: "src/chart.ts", routeType: "home" })];
    await locateImports(found, ROOT);
    expect(found[0].locator).toEqual({ file: "src/app.tsx", line: 1 });
  });

  it("locates a never-runs package at the first project file that imports it", async () => {
    const found = [finding("js:never:2", { module: "pkg:chart.js", package: "chart.js", version: "4.4.0" })];
    await locateImports(found, ROOT);
    expect(found[0].locator).toEqual({ file: "src/other.ts", line: 1 });
  });

  it("leaves the locator out when nothing imports the module, and ignores other findings", async () => {
    const found = [finding("js:never:3", { module: "src/unused.ts" }), finding("js:dup:4", { module: "src/chart.ts" })];
    await locateImports(found, ROOT);
    expect(found[0].locator).toBeUndefined();
    expect(found[1].locator).toBeUndefined();
  });
});

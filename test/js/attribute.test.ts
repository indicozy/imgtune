import { describe, expect, it } from "vitest";
import { attributeUnused, moduleOf, packageOf, type ModuleUnused } from "../../src/js/attribute.js";
import { complementOf, unusedBytes, type FileCoverage, type Range } from "../../src/js/coverage.js";
import { originalPosition, type SourceMapData } from "../../src/locate.js";
import { sourceMap, type Segment } from "./support.js";

const URL = "https://site.test/_next/static/chunks/app.js";

function fileOf(url: string, total: number, used: Range[]): FileCoverage {
  return { url, totalBytes: total, usedBytes: total - unusedBytes(total, used), unusedRanges: complementOf(total, used) };
}

// Four generated lines, 53 code units with the newlines:
//  line 1 "AAAAAAAAAABBBBBBBBBB": A maps to app.ts, a segment with no source sits inside it, B maps to lodash.
//  line 2 "CCCCCCCCCC": maps to unused.ts.
//  line 3 "DDDDDDDDDD": cols 0-4 have no segment, cols 5-9 map to react (pnpm path with a version).
//  line 4 "EEEEEEEEEE": no segments at all.
const SOURCES = [
  "src/app.ts",
  "node_modules/lodash/index.js",
  "webpack://x/node_modules/.pnpm/react@18.2.0/node_modules/react/index.js",
  "src/unused.ts",
];
const LINES: Segment[][] = [
  [[0, 0, 0, 0], [3], [10, 1, 0, 0]],
  [[0, 3, 2, 4]],
  [[0], [5, 2, 0, 0]],
  [],
];
const TEXT = ["A".repeat(10) + "B".repeat(10), "C".repeat(10), "D".repeat(10), "E".repeat(10)].join("\n");
const MAP = sourceMap(SOURCES, LINES);

/** The attribution key the tests compare on: package and version, project path, or the file's own bucket. */
function keyOf(entry: ModuleUnused): string {
  if (entry.package !== undefined) return `pkg:${entry.package}@${entry.version ?? ""}`;
  return entry.module === URL ? `file:${URL}` : `src:${entry.module}`;
}

/** The totals by module for every code unit, looked up one offset at a time through originalPosition (the reference). */
function bruteForceTotals(map: SourceMapData, text: string): Map<string, number> {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  const totals = new Map<string, number>();
  for (let offset = 0; offset < text.length; offset++) {
    let line = 0;
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
    const found = originalPosition(map, line + 1, offset - starts[line] + 1);
    const ref = found === undefined ? undefined : moduleOf(found.source);
    const key = ref === undefined ? `file:${URL}` : ref.key.startsWith("pkg:") ? `pkg:${ref.package}@${ref.version ?? ""}` : `src:${ref.module}`;
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  return totals;
}

describe("attributeUnused", () => {
  it("attributes every code unit the same way as a per-offset originalPosition lookup", () => {
    const file = fileOf(URL, TEXT.length, [{ start: 0, end: 5 }, { start: 10, end: 20 }]);
    const totals = new Map<string, number>();
    for (const entry of attributeUnused(file, TEXT, MAP)) totals.set(keyOf(entry), entry.totalBytes);
    expect(Object.fromEntries(totals)).toEqual(Object.fromEntries(bruteForceTotals(MAP, TEXT)));
  });

  it("splits the unused bytes by module and keeps the unmapped bytes in the file's own bucket", () => {
    const file = fileOf(URL, TEXT.length, [{ start: 0, end: 5 }, { start: 10, end: 20 }]);
    const entries = attributeUnused(file, TEXT, MAP);
    const byModule = Object.fromEntries(entries.map((e) => [keyOf(e), [e.totalBytes, e.unusedBytes]]));
    expect(byModule).toEqual({
      "src:src/app.ts": [10, 5],
      "pkg:lodash@": [11, 1],
      "src:src/unused.ts": [11, 11],
      "pkg:react@18.2.0": [6, 6],
      [`file:${URL}`]: [15, 15],
    });
    expect(entries.reduce((sum, e) => sum + e.totalBytes, 0)).toBe(TEXT.length);
  });

  it("names the package and its version for a pnpm module, and a plain package without one", () => {
    const entries = attributeUnused(fileOf(URL, TEXT.length, []), TEXT, MAP);
    expect(entries.find((e) => e.package === "react")).toMatchObject({ module: "pkg:react", package: "react", version: "18.2.0" });
    expect(entries.find((e) => e.package === "lodash")).toMatchObject({ module: "pkg:lodash", package: "lodash" });
    expect(entries.find((e) => e.package === "lodash")?.version).toBeUndefined();
  });

  it("keeps two versions of one package as two entries", () => {
    const sources = [
      "node_modules/.pnpm/left-pad@1.3.0/node_modules/left-pad/index.js",
      "node_modules/.pnpm/left-pad@1.1.0/node_modules/left-pad/index.js",
    ];
    const text = "x".repeat(8) + "\n" + "y".repeat(8);
    const map = sourceMap(sources, [[[0, 0, 0, 0]], [[0, 1, 0, 0]]]);
    const entries = attributeUnused(fileOf(URL, text.length, []), text, map);
    expect(entries.map((e) => [e.module, e.version]).sort()).toEqual([
      ["pkg:left-pad", "1.1.0"],
      ["pkg:left-pad", "1.3.0"],
    ]);
  });

  it("returns one entry for the whole file when there is no map", () => {
    const file = fileOf(URL, TEXT.length, [{ start: 0, end: 5 }, { start: 10, end: 20 }]);
    expect(attributeUnused(file, TEXT, undefined)).toEqual([{ module: URL, totalBytes: 53, unusedBytes: 38 }]);
  });

  it("attributes a stylesheet per file, since projectPath does not take CSS sources", () => {
    const css = "a{color:red}\nb{color:blue}";
    const map = sourceMap(["src/site.css"], [[[0, 0, 0, 0]], [[0, 0, 1, 0]]]);
    const entries = attributeUnused(fileOf(URL, css.length, [{ start: 0, end: 5 }]), css, map);
    expect(entries).toEqual([{ module: URL, totalBytes: css.length, unusedBytes: css.length - 5 }]);
  });
});

describe("packageOf and moduleOf", () => {
  it("reads the pnpm version from the .pnpm folder, scoped names included", () => {
    expect(packageOf("node_modules/.pnpm/react-dom@18.2.0_react@18.2.0/node_modules/react-dom/index.js")).toEqual({ name: "react-dom", version: "18.2.0" });
    expect(packageOf("node_modules/.pnpm/@babel+core@7.24.0_@babel+x@1.0.0/node_modules/@babel/core/lib/index.js")).toEqual({ name: "@babel/core", version: "7.24.0" });
  });

  it("gives no version when the .pnpm folder is for another package, or its version is not a plain one", () => {
    expect(packageOf("node_modules/.pnpm/left-pad@1.0.0/node_modules/lodash/index.js")).toEqual({ name: "lodash" });
    expect(packageOf("node_modules/.pnpm/x@latest/node_modules/x/i.js")).toEqual({ name: "x" });
  });

  it("takes the innermost node_modules segment and reads no package from a project path", () => {
    expect(packageOf("node_modules/a/node_modules/b/index.js")).toEqual({ name: "b" });
    expect(packageOf("src/app.ts")).toBeUndefined();
  });

  it("refuses a package name that is not an npm name, and a name over the npm length cap", () => {
    expect(moduleOf("node_modules/../../etc/x.js")).toBeUndefined();
    expect(moduleOf(`node_modules/${"a".repeat(215)}/index.js`)).toBeUndefined();
    expect(moduleOf("node_modules/Ev il/x.js")).toBeUndefined();
  });

  it("keys a pnpm module by name and version, and a project file by its path", () => {
    expect(moduleOf("node_modules/.pnpm/react@18.2.0/node_modules/react/index.js")?.key).toBe("pkg:react@18.2.0");
    expect(moduleOf("src/app/page.tsx")?.key).toBe("src:src/app/page.tsx");
  });
});

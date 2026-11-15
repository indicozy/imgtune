import { describe, expect, it } from "vitest";
import { duplicatePackages } from "../../src/js/duplicates.js";
import type { ModuleUnused } from "../../src/js/attribute.js";

const mod = (over: Partial<ModuleUnused> & { module: string }): ModuleUnused => ({ totalBytes: 1000, unusedBytes: 0, ...over });

describe("duplicatePackages", () => {
  it("flags one package at two versions on one page and saves all copies but the largest", () => {
    const found = duplicatePackages([
      {
        chunkUrl: "https://site.test/a.js",
        modules: [
          mod({ module: "pkg:react", package: "react", version: "17.0.2", totalBytes: 6000 }),
          mod({ module: "pkg:react", package: "react", version: "18.2.0", totalBytes: 9000 }),
        ],
      },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: "versions",
      module: "pkg:react",
      package: "react",
      versions: ["17.0.2", "18.2.0"],
      chunks: ["https://site.test/a.js"],
      savedBytes: 6000,
    });
  });

  it("flags one package at two versions split across chunks, once", () => {
    const found = duplicatePackages([
      { chunkUrl: "https://site.test/a.js", modules: [mod({ module: "pkg:date-fns", package: "date-fns", version: "2.30.0", totalBytes: 5000 })] },
      { chunkUrl: "https://site.test/b.js", modules: [mod({ module: "pkg:date-fns", package: "date-fns", version: "3.6.0", totalBytes: 7000 })] },
    ]);
    expect(found.map((d) => [d.kind, d.versions, d.chunks.length, d.savedBytes])).toEqual([["versions", ["2.30.0", "3.6.0"], 2, 5000]]);
  });

  it("flags the same module in two chunks at one version, and saves the smaller copy", () => {
    const found = duplicatePackages([
      { chunkUrl: "https://site.test/a.js", modules: [mod({ module: "pkg:lodash", package: "lodash", totalBytes: 4000 })] },
      { chunkUrl: "https://site.test/b.js", modules: [mod({ module: "pkg:lodash", package: "lodash", totalBytes: 3000 })] },
    ]);
    expect(found).toEqual([
      {
        kind: "chunks",
        module: "pkg:lodash",
        package: "lodash",
        chunks: ["https://site.test/a.js", "https://site.test/b.js"],
        copies: [
          { chunkUrl: "https://site.test/a.js", totalBytes: 4000 },
          { chunkUrl: "https://site.test/b.js", totalBytes: 3000 },
        ],
        savedBytes: 3000,
      },
    ]);
  });

  it("flags a project file that two chunks both bundle", () => {
    const found = duplicatePackages([
      { chunkUrl: "https://site.test/a.js", modules: [mod({ module: "src/lib/format.ts", totalBytes: 2000 })] },
      { chunkUrl: "https://site.test/b.js", modules: [mod({ module: "src/lib/format.ts", totalBytes: 2000 })] },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "chunks", module: "src/lib/format.ts", savedBytes: 2000 });
  });

  it("saves every copy but the largest when a module is in three chunks", () => {
    const found = duplicatePackages(
      ["a", "b", "c"].map((name, i) => ({
        chunkUrl: `https://site.test/${name}.js`,
        modules: [mod({ module: "pkg:zod", package: "zod", totalBytes: [1000, 4000, 2500][i] })],
      })),
    );
    expect(found[0].savedBytes).toBe(3500);
  });

  it("reports nothing for a module that appears once", () => {
    expect(
      duplicatePackages([
        { chunkUrl: "https://site.test/a.js", modules: [mod({ module: "pkg:react", package: "react", version: "18.2.0" })] },
        { chunkUrl: "https://site.test/b.js", modules: [mod({ module: "src/app.ts" })] },
      ]),
    ).toEqual([]);
  });

  it("sorts the findings by the bytes they save", () => {
    const found = duplicatePackages([
      {
        chunkUrl: "https://site.test/a.js",
        modules: [
          mod({ module: "pkg:small", package: "small", version: "1.0.0", totalBytes: 100 }),
          mod({ module: "pkg:small", package: "small", version: "2.0.0", totalBytes: 150 }),
          mod({ module: "pkg:big", package: "big", version: "1.0.0", totalBytes: 9000 }),
          mod({ module: "pkg:big", package: "big", version: "2.0.0", totalBytes: 9500 }),
        ],
      },
    ]);
    expect(found.map((d) => d.module)).toEqual(["pkg:big", "pkg:small"]);
  });
});

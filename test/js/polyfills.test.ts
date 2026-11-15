import { describe, expect, it } from "vitest";
import { POLYFILL_PATTERNS, hintFor, polyfillFindings } from "../../src/js/polyfills.js";
import type { ModuleUnused } from "../../src/js/attribute.js";

const mod = (module: string, totalBytes: number): ModuleUnused => ({ module, totalBytes, unusedBytes: totalBytes });
const APP = "https://site.test/_next/static/chunks/app-1a2b.js";

describe("polyfillFindings", () => {
  it("flags each known polyfill module with its bytes and the fixed hint", () => {
    const hits = polyfillFindings(
      [
        {
          chunkUrl: APP,
          modules: [mod("pkg:core-js", 30_000), mod("pkg:regenerator-runtime", 4_000), mod("src/app.ts", 9_000)],
        },
      ],
      [],
    );
    expect(hits).toEqual([
      { name: "core-js", chunkUrl: APP, module: "pkg:core-js", bytes: 30_000, hint: "raise the browserslist target or drop core-js; modern browsers do not need it" },
      {
        name: "regenerator-runtime",
        chunkUrl: APP,
        module: "pkg:regenerator-runtime",
        bytes: 4_000,
        hint: "raise the browserslist target or drop regenerator-runtime; modern browsers do not need it",
      },
    ]);
  });

  it("matches the other polyfill packages, and not packages that only share a prefix", () => {
    const names = (module: string): string | undefined => polyfillFindings([{ chunkUrl: APP, modules: [mod(module, 1)] }], []).map((h) => h.name)[0];
    expect(names("pkg:core-js-pure")).toBe("core-js");
    expect(names("pkg:@babel/polyfill")).toBe("@babel/polyfill");
    expect(names("pkg:whatwg-fetch")).toBe("whatwg-fetch");
    expect(names("pkg:promise-polyfill")).toBe("promise-polyfill");
    expect(names("pkg:core-js-compat")).toBeUndefined();
    expect(names("pkg:regenerator-runtime-helpers")).toBeUndefined();
  });

  it("flags Next's polyfills chunk by URL, with the chunk's bytes, and does not count its modules twice", () => {
    const chunk = "https://site.test/_next/static/chunks/polyfills-42d7ca3b3ad9d4a9.js";
    const hits = polyfillFindings([{ chunkUrl: chunk, modules: [mod("pkg:core-js", 30_000)] }], [{ url: chunk, totalBytes: 41_000 }]);
    expect(hits).toEqual([
      { name: "Next polyfills chunk", chunkUrl: chunk, bytes: 41_000, hint: "raise the browserslist target or drop Next polyfills chunk; modern browsers do not need it" },
    ]);
  });

  it("flags polyfill.io and cdnjs polyfill URLs, but not a host that only ends the same way", () => {
    const urls = [
      "https://cdn.polyfill.io/v3/polyfill.min.js?features=fetch",
      "https://polyfill.io/v3/polyfill.min.js",
      "https://cdnjs.cloudflare.com/ajax/libs/polyfill/0.1.0/polyfill.min.js",
      "https://polyfill.io.evil.test/v3/polyfill.min.js",
      "https://evilpolyfill.io/v3/polyfill.min.js",
      "https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js",
    ];
    const hits = polyfillFindings([], urls.map((url) => ({ url, totalBytes: 1000 })));
    // Equal bytes sort by name, so "cdnjs polyfill" comes before "polyfill.io".
    expect(hits.map((h) => [h.name, h.chunkUrl])).toEqual([
      ["cdnjs polyfill", urls[2]],
      ["polyfill.io", urls[0]],
      ["polyfill.io", urls[1]],
    ]);
  });

  it("sorts the hits by the bytes they would save", () => {
    const hits = polyfillFindings(
      [{ chunkUrl: APP, modules: [mod("pkg:whatwg-fetch", 2_000), mod("pkg:core-js", 30_000)] }],
      [],
    );
    expect(hits.map((h) => h.name)).toEqual(["core-js", "whatwg-fetch"]);
  });

  it("keeps one fixed hint text for every polyfill", () => {
    expect(hintFor("x")).toBe("raise the browserslist target or drop x; modern browsers do not need it");
    expect(POLYFILL_PATTERNS.map((p) => p.name)).toEqual([
      "core-js",
      "regenerator-runtime",
      "@babel/polyfill",
      "whatwg-fetch",
      "promise-polyfill",
      "Next polyfills chunk",
      "polyfill.io",
      "cdnjs polyfill",
    ]);
  });
});

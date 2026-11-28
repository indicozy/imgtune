import { describe, expect, it } from "vitest";
import { noteRealSize, recordCachedResources, recordCachedSizes, type RealSize, type SizedRecord } from "../src/cached-sizes.js";

// react-dev-rc8 2: the same URL loaded in two viewports of one context. The first fetch has its size and body; the second is a cache hit with
// no body and 0 bytes. The repaired record takes the real size and is marked cached; a URL never fetched keeps 0.
describe("cached responses take the URL's real size from its first fetch in the same group", () => {
  it("records the real size on both viewports of one context, the second marked cached", () => {
    const real = new Map<string, RealSize>();
    const body = Buffer.alloc(20_000, 1);
    const first: SizedRecord = { url: "https://cdn.example.test/community.jpg", bytes: body.length, buffer: body };
    const second: SizedRecord = { url: "https://cdn.example.test/community.jpg", bytes: 0 };
    noteRealSize(real, first);
    const repaired = recordCachedSizes([first, second], real);
    expect(first.bytes).toBe(20_000);
    expect(first.cached).toBeUndefined();
    expect(second.bytes).toBe(20_000);
    expect(second.cached).toBe(true);
    expect(second.buffer).toBe(body);
    expect(repaired).toEqual([second]);
  });

  it("never invents a size for a URL that was not fetched in the group, and keeps its 0", () => {
    const real = new Map<string, RealSize>();
    const lone: SizedRecord = { url: "https://cdn.example.test/never.png", bytes: 0 };
    expect(recordCachedSizes([lone], real)).toEqual([]);
    expect(lone.bytes).toBe(0);
    expect(lone.cached).toBeUndefined();
  });

  it("does not let a cached record become the group's real size, so the first fetch stays the source", () => {
    const real = new Map<string, RealSize>();
    const cached: SizedRecord = { url: "https://cdn.example.test/a.woff2", bytes: 0 };
    noteRealSize(real, cached);
    expect(real.size).toBe(0);
    const fetched: SizedRecord = { url: "https://cdn.example.test/a.woff2", bytes: 4_096 };
    noteRealSize(real, fetched);
    recordCachedSizes([cached], real);
    expect(cached.bytes).toBe(4_096);
  });

  it("leaves a record that has its own size as it is (no double count: the repeat reads the same figure it had)", () => {
    const real = new Map<string, RealSize>([["https://cdn.example.test/x.js", { bytes: 900 }]]);
    const own: SizedRecord = { url: "https://cdn.example.test/x.js", bytes: 700 };
    expect(recordCachedSizes([own], real)).toEqual([]);
    expect(own.bytes).toBe(700);
  });

  // Fable review 2: a repaired resource keeps its wire size. A brotli file is 300 KB decoded and 80 KB on the wire; the cache hit takes both.
  it("restores a resource's wire size separately from its decoded size (a brotli file: 300 KB decoded, 80 KB on the wire)", () => {
    const real = new Map<string, RealSize>();
    const KB = 1024;
    const fetched = { url: "https://cdn.example.test/app.js", bytes: 300 * KB, transferBytes: 80 * KB } as SizedRecord & { transferBytes: number };
    noteRealSize(real, fetched);
    expect(real.get(fetched.url)).toEqual({ bytes: 300 * KB, transferBytes: 80 * KB, buffer: undefined });
    const cached = { url: "https://cdn.example.test/app.js", bytes: 0, transferBytes: 0 } as SizedRecord & { transferBytes: number };
    const repaired = recordCachedResources([cached], real);
    expect(repaired).toEqual([cached]);
    expect(cached.bytes).toBe(300 * KB);
    expect(cached.transferBytes).toBe(80 * KB);
    expect(cached.cached).toBe(true);
  });
});

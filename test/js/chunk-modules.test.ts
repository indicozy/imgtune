import { describe, expect, it } from "vitest";
import { MAX_CHUNK_IDS, moduleIdsOf } from "../../src/js/chunk-modules.js";

describe("moduleIdsOf: Turbopack chunks", () => {
  it("reads the bare ids among the pushed array's elements, each followed by its factory", () => {
    const text = '(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["static/chunks/x.js",139269,(f,e,d)=>{e.exports=1},32864,function(e,t){return 2}]);';
    expect(moduleIdsOf(text)).toEqual(["139269", "32864"]);
  });

  it("skips brackets and braces inside strings and factories", () => {
    const text = 'TURBOPACK.push(["a.js",5,(f)=>{return "]}"},6,(f)=>{}]);';
    expect(moduleIdsOf(text)).toEqual(["5", "6"]);
  });
});

describe("moduleIdsOf: factories the scan must step over", () => {
  it("reads an id whose factory takes one unparenthesised parameter (a `<id>,f=>` factory)", () => {
    const text = '(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["x.js",825846,f=>{"use strict";var e=f.i(825846)},168457,f=>{"use strict";var e=f.i(825846),d=f.i(137616)}]);';
    expect(moduleIdsOf(text)).toEqual(["825846", "168457"]);
  });

  it("keeps the top-level ids after a factory with an inlined UMD runtime (a regex literal with escaped brackets in its body)", () => {
    const text = [
      '(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,908947,(t,e,r)=>{',
      'window,e.exports=function(t){var e={};function r(n){if(e[n])return e[n].exports;var o=e[n]={i:n,l:!1,exports:{}};return t[n].call(o.exports,o,o.exports,r),o.l=!0,o.exports}',
      'return r.m=t,r.c=e,r.d=function(t,e,n){r.o(t,e)||Object.defineProperty(t,e,{enumerable:!0,get:n})}}',
      'var s=/\\n?(6\\)|7\\))/,q=/[)\\]]/g;',
      'return t.exports=r}},259058,(f,e,d)=>{e.exports=f.r(908947)},168457,f=>{"use strict";var e=f.i(825846)}]);',
    ].join("\n");
    expect(moduleIdsOf(text)).toEqual(["908947", "259058", "168457"]);
  });

  it("finds bare factory ids through the fallback when the group scan gives fewer than two", () => {
    // The group holds one id only, so the fallback reads the bare factory ids of the whole text (the 5 is one digit, not a module id).
    const text = 'TURBOPACK.push(["a.js",5,(f)=>{x="\\u"}]);\n,700001,f=>{"use strict"},700002,(e)=>{},abc,700003,function(){}';
    expect(moduleIdsOf(text)).toEqual(["5", "700001", "700002", "700003"]);
  });
});

describe("moduleIdsOf: webpack chunks", () => {
  it("reads the keys of the module object that is the array's second element", () => {
    const text = "(self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[1],{12345:function(e,t,n){n(1)},678:(e,t,n)=>{t.x=[1,2]}}]);";
    expect(moduleIdsOf(text)).toEqual(["12345", "678"]);
  });
});

describe("moduleIdsOf: what it does not read", () => {
  it("gives no ids for an array push that names no bundler", () => {
    expect(moduleIdsOf("const list = []; list.push([1, 2, 3]);")).toEqual([]);
  });

  it("never throws on truncated or odd text", () => {
    expect(moduleIdsOf("")).toEqual([]);
    expect(moduleIdsOf("TURBOPACK.push([")).toEqual([]);
    expect(moduleIdsOf("webpackChunk.push([[1],{")).toEqual([]);
  });

  it("caps the ids it keeps", () => {
    const entries = Array.from({ length: MAX_CHUNK_IDS + 500 }, (_, i) => `${i + 1},(f)=>{}`).join(",");
    const ids = moduleIdsOf(`TURBOPACK.push(["a.js",${entries}])`);
    expect(ids).toHaveLength(MAX_CHUNK_IDS);
    expect(ids[0]).toBe("1");
  });
});

describe("moduleIdsOf: pathological text", () => {
  it("finishes fast and does not throw on regex-looking openers that never close", () => {
    const text = `(self.webpackChunk_x=self.webpackChunk_x||[]).push([` + "(/[".repeat(200000);
    const started = performance.now();
    expect(() => moduleIdsOf(text)).not.toThrow();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});


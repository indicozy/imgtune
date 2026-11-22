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

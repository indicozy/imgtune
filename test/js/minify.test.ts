import { describe, expect, it } from "vitest";
import { looksUnminified, minifiedSize, minifyVerdict, minifyWorthReporting, MINIFY_MIN_BYTES, MINIFY_MIN_SAVING } from "../../src/js/minify.js";

describe("looksUnminified", () => {
  it("flags indented, multi-line code", () => {
    const pretty = Array.from({ length: 40 }, (_, i) => `  const value${i} = compute(${i}) + offset;`).join("\n");
    expect(looksUnminified(pretty)).toBe(true);
  });

  it("does not flag a single long minified line", () => {
    expect(looksUnminified("a".repeat(100))).toBe(false);
    expect(looksUnminified("a".repeat(1000))).toBe(false);
  });

  it("uses an average line length under 100 as the first test", () => {
    expect(looksUnminified("a".repeat(99))).toBe(true);
    expect(looksUnminified("a".repeat(100))).toBe(false);
  });

  it("flags a whitespace share over 20%, and not exactly 20%", () => {
    const at20 = "a".repeat(800) + " ".repeat(200);
    const over20 = "a".repeat(799) + " ".repeat(201);
    expect(looksUnminified(at20)).toBe(false);
    expect(looksUnminified(over20)).toBe(true);
  });

  it("flags a comment share over 2%, and not exactly 2%", () => {
    const comment = (n: number): string => `/*${"x".repeat(n - 4)}*/`;
    const at2 = comment(20) + "a".repeat(980);
    const over2 = comment(21) + "a".repeat(979);
    expect(looksUnminified(at2)).toBe(false);
    expect(looksUnminified(over2)).toBe(true);
  });

  it("does not count a URL's // as a comment", () => {
    const url = `a{background:url(https://cdn.site.test/${"x".repeat(900)}.png)}`;
    expect(looksUnminified(url)).toBe(false);
  });

  it("is false for an empty file", () => {
    expect(looksUnminified("")).toBe(false);
  });
});

describe("minifiedSize (estimate)", () => {
  it("removes comments but keeps a /*! licence banner", async () => {
    expect(await minifiedSize("/*! MIT */\nvar a = 1; // note\n/* gone */ var b = 2;", "js")).toBe(
      Buffer.byteLength("/*! MIT */ var a = 1; var b = 2;"),
    );
  });

  it("collapses whitespace runs to one space and trims the ends", async () => {
    expect(await minifiedSize("   function f() {\n        return   1;\n    }\n", "js")).toBe(Buffer.byteLength("function f() { return 1; }"));
  });

  it("keeps the bytes of strings, including comment and URL text inside them", async () => {
    const code = 'const u = "http://x"; const c = "/* not a comment */"; // real comment';
    expect(await minifiedSize(code, "js")).toBe(Buffer.byteLength('const u = "http://x"; const c = "/* not a comment */";'));
  });

  it("does not read a division as a regex, so the slashes stay and the code after them is still stripped", async () => {
    expect(await minifiedSize("var r = a / b / c; // tail", "js")).toBe(Buffer.byteLength("var r = a / b / c;"));
  });

  it("keeps a regex literal whole, including comment-like text in it", async () => {
    expect(await minifiedSize("var r = /\\/\\*/;  var q = /[/*]/.test(s); // end", "js")).toBe(
      Buffer.byteLength("var r = /\\/\\*/; var q = /[/*]/.test(s);"),
    );
  });

  it("keeps a template literal whole, including a comment inside its ${} expression", async () => {
    const code = "const t = `a${ /* keep */ b }c`; // drop";
    expect(await minifiedSize(code, "js")).toBe(Buffer.byteLength("const t = `a${ /* keep */ b }c`;"));
  });

  it("strips a CSS comment and keeps a CSS string that contains comment text", async () => {
    expect(await minifiedSize('a {\n  color: red; /* note */\n  content: "/* */";\n}\n', "css")).toBe(
      Buffer.byteLength('a { color: red; content: "/* */"; }'),
    );
  });

  it("keeps a CSS url with // in it, since // is not a comment in CSS", async () => {
    expect(await minifiedSize("a { background: url(//cdn.site.test/x.png); }", "css")).toBe(
      Buffer.byteLength("a { background: url(//cdn.site.test/x.png); }"),
    );
  });

  it("counts UTF-8 bytes", async () => {
    expect(await minifiedSize("var s = 'é';  // x", "js")).toBe(Buffer.byteLength("var s = 'é';"));
  });

  it("returns undefined for an empty file", async () => {
    expect(await minifiedSize("", "js")).toBeUndefined();
  });
});

describe("minify thresholds", () => {
  it("reports a file only at 5 KB or more", () => {
    expect(MINIFY_MIN_BYTES).toBe(5 * 1024);
    expect(minifyWorthReporting(5 * 1024 - 1, 1000)).toBe(false);
    expect(minifyWorthReporting(5 * 1024, 1000)).toBe(true);
  });

  it("reports a saving of exactly 20%, and not less", () => {
    expect(MINIFY_MIN_SAVING).toBe(0.2);
    expect(minifyWorthReporting(10_240, 8_192)).toBe(true);
    expect(minifyWorthReporting(10_240, 8_193)).toBe(false);
  });

  it("gives a verdict only for an unminified file that is big enough and saves enough", async () => {
    const pretty = Array.from({ length: 300 }, (_, i) => `    const value${i} = compute(${i}) + offset; // step ${i}`).join("\n");
    const verdict = await minifyVerdict(pretty, "js");
    expect(verdict).toBeDefined();
    expect(verdict!.savedShare).toBeGreaterThanOrEqual(0.2);
    expect(verdict!.bytes).toBe(Buffer.byteLength(pretty));
    expect(await minifyVerdict(pretty.slice(0, 1000), "js")).toBeUndefined();
    const minified = "a".repeat(6_000);
    expect(await minifyVerdict(minified, "js")).toBeUndefined();
  });
});

describe("looksUnminified: an already-minified bundle is not a minify finding (val4 react-dev 3)", () => {
  // A bundle as the build writes it: a few very long lines, almost no whitespace, and `//` in strings and code that the
  // comment pattern would read as a comment running to the end of the line.
  const bundle = (() => {
    const chunk = 'var a=function(e){return e.x//y}("https://cdn.example.test/a.js")&&b(c,"d//e")||f;';
    return Array.from({ length: 14 }, () => chunk.repeat(4000)).join("\n");
  })();

  it("reads a minified bundle (long lines, little whitespace) as minified, whatever its comment-like text", () => {
    expect(looksUnminified(bundle)).toBe(false);
    expect(looksUnminified("x".repeat(500) + "\n" + "y".repeat(500))).toBe(false);
  });

  it("reads a source file (short lines, indented) as unminified", () => {
    const source = Array.from({ length: 200 }, (_, i) => `  const value${i} = compute(${i}); // step ${i}`).join("\n");
    expect(looksUnminified(source)).toBe(true);
  });
});

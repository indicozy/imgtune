// The scripts the served page names (loading.ts servedScriptsOf): a <script src> and the preloads that load scripts, from the HTML only.
import { describe, expect, it } from "vitest";
import { documentBaseOf, servedScriptsOf } from "../src/loading.js";

const PAGE = "https://shop.example/a/";

describe("servedScriptsOf", () => {
  it("reads each script src, resolved against the page", () => {
    const html = `<script src="/_next/static/app.js"></script><script src="chunk.js" defer></script><script>inline()</script>`;
    expect(servedScriptsOf(html, PAGE)).toEqual(["https://shop.example/_next/static/app.js", "https://shop.example/a/chunk.js"]);
  });

  it("reads modulepreload links and preload links with as=script, and not other preloads or stylesheets", () => {
    const html = [
      `<link rel=modulepreload href="/m.js">`,
      `<link rel="preload" href="/p.js" as="script">`,
      `<link rel="preload" href="/f.woff2" as="font">`,
      `<link rel="preload" href="/i.png" as="image">`,
      `<link rel="stylesheet" href="/s.css">`,
    ].join("");
    expect(servedScriptsOf(html, PAGE)).toEqual(["https://shop.example/m.js", "https://shop.example/p.js"]);
  });

  it("tolerates attribute order, quote style and case", () => {
    const html = `<SCRIPT type="module" SRC='/upper.js'></SCRIPT><script async src=/bare.js></script><link href="/order.js" as="SCRIPT" rel="preload">`;
    expect(servedScriptsOf(html, PAGE)).toEqual(["https://shop.example/upper.js", "https://shop.example/bare.js", "https://shop.example/order.js"]);
  });

  it("does not match an attribute whose name only ends in src", () => {
    expect(servedScriptsOf(`<script data-src="/nope.js"></script>`, PAGE)).toEqual([]);
  });

  it("keeps the query and drops nothing else, and decodes &amp; in the URL", () => {
    expect(servedScriptsOf(`<script src="/c.js?dpl=abc&amp;v=2"></script>`, PAGE)).toEqual(["https://shop.example/c.js?dpl=abc&v=2"]);
  });

  it("ignores scripts inside HTML comments", () => {
    const html = `<!-- <script src="/old.js"></script> --><script src="/live.js"></script>`;
    expect(servedScriptsOf(html, PAGE)).toEqual(["https://shop.example/live.js"]);
  });

  it("skips an empty src and returns nothing for an empty document", () => {
    expect(servedScriptsOf(`<script src=""></script><script src="   "></script>`, PAGE)).toEqual([]);
    expect(servedScriptsOf("", PAGE)).toEqual([]);
  });

  it("gives no served list when the page names more than 2000 scripts (a cut list would mark the rest unnamed)", () => {
    const html = Array.from({ length: 2001 }, (_, i) => `<script src="/s${i}.js"></script>`).join("");
    expect(servedScriptsOf(html, PAGE)).toBeUndefined();
  });

  it("keeps all 2000 URLs when the page names exactly the cap", () => {
    const html = Array.from({ length: 2000 }, (_, i) => `<script src="/s${i}.js"></script>`).join("");
    const out = servedScriptsOf(html, PAGE);
    expect(out).toHaveLength(2000);
    expect(out?.[1999]).toBe("https://shop.example/s1999.js");

  });

  it("never throws on odd input", () => {
    expect(() => servedScriptsOf("<script src=\"http://[bad\"></script><link rel=preload as=script href=\"http://[bad\">", PAGE)).not.toThrow();
    expect(servedScriptsOf("<script src=\"http://[bad\"></script>", PAGE)).toEqual([]);
  });

  it("resolves relative script URLs against a relative <base href>", () => {
    const html = `<base href="/static/"><script src="app.js"></script>`;
    expect(servedScriptsOf(html, documentBaseOf(html, PAGE))).toEqual(["https://shop.example/static/app.js"]);
  });

  it("resolves script URLs against an absolute <base href>", () => {
    const html = `<base href="https://cdn.shop.example/v2/"><script src="app.js"></script>`;
    expect(servedScriptsOf(html, documentBaseOf(html, PAGE))).toEqual(["https://cdn.shop.example/v2/app.js"]);
  });

  it("ignores a <base> inside an HTML comment", () => {
    const html = `<!-- <base href="/old/"> --><script src="app.js"></script>`;
    expect(servedScriptsOf(html, documentBaseOf(html, PAGE))).toEqual(["https://shop.example/a/app.js"]);
  });

  it("adds Link header modulepreload entries and preload entries with as=script", () => {
    const header = `</m.js>; rel=modulepreload, </p.js>; rel="preload"; as="script", </i.js>; REL=Preload; AS=Script`;
    expect(servedScriptsOf(`<script src="/a.js"></script>`, PAGE, header)).toEqual([
      "https://shop.example/a.js",
      "https://shop.example/m.js",
      "https://shop.example/p.js",
      "https://shop.example/i.js",
    ]);
  });

  it("does not add a Link header preload that is not a script", () => {
    expect(servedScriptsOf("", PAGE, `</s.css>; rel=preload; as=style, </f.woff2>; rel=preload; as=font`)).toEqual([]);
  });

  it("resolves Link header URLs against the response URL, not a <base>", () => {
    const html = `<base href="https://cdn.shop.example/v2/"><script src="app.js"></script>`;
    const out = servedScriptsOf(html, documentBaseOf(html, PAGE), `</m.js>; rel=modulepreload`, PAGE);
    expect(out).toEqual(["https://cdn.shop.example/v2/app.js", "https://shop.example/m.js"]);
  });
});

describe("documentBaseOf", () => {
  it("returns the response URL when there is no base element", () => {
    expect(documentBaseOf("<html></html>", PAGE)).toBe(PAGE);
  });

  it("resolves a relative base against the response URL and decodes &amp; in it", () => {
    expect(documentBaseOf(`<base href="/x/?a=1&amp;b=2">`, PAGE)).toBe("https://shop.example/x/?a=1&b=2");
  });

  it("uses the first base with an href", () => {
    expect(documentBaseOf(`<base target="_blank"><base href="/first/"><base href="/second/">`, PAGE)).toBe("https://shop.example/first/");
  });

  it("returns the response URL for a base that does not parse, and never throws", () => {
    expect(documentBaseOf(`<base href="http://[bad">`, PAGE)).toBe(PAGE);
    expect(() => documentBaseOf(`<base href="x">`, "not a url")).not.toThrow();
  });
});

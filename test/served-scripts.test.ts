// The scripts the served page names (loading.ts servedScriptsOf): a <script src> and the preloads that load scripts, from the HTML only.
import { describe, expect, it } from "vitest";
import { servedScriptsOf } from "../src/loading.js";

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
});

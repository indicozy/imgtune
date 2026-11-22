// The preloads the served page declares (loading.ts servedPreloadsOf): only a <link rel=preload> element in the HTML, or a Link
// header preload, counts. A file name that only appears in another attribute (an image srcset) is not a declared preload.
import { describe, expect, it } from "vitest";
import { normalizedUrlKey, servedImagePreloadsOf, servedPreloadsOf } from "../src/loading.js";

const keyOf = (href: string): string => normalizedUrlKey(href, PAGE) ?? "";

const PAGE = "https://shop.example/a/";

describe("servedPreloadsOf", () => {
  it("reads the href of each <link rel=preload> and modulepreload in the HTML, resolved and normalised", () => {
    const html = `<link rel="preload" href="/fonts/a.woff2?v=1" as="font"><link rel=modulepreload href="chunk.js"><link rel="stylesheet" href="/s.css">`;
    const served = servedPreloadsOf(html, "", PAGE);
    expect(served.has(keyOf("https://shop.example/fonts/a.woff2?v=1"))).toBe(true);
    expect(served.has(keyOf("https://shop.example/a/chunk.js"))).toBe(true);
    expect(served.has(keyOf("https://shop.example/s.css"))).toBe(false);
  });

  it("does not count a preload that the HTML only names inside a srcset or another attribute", () => {
    const html = `<img src="/x.png" srcset="/_next/image?url=%2Fimages%2Finferable_icon.png&w=64 1x">`;
    const served = servedPreloadsOf(html, "", PAGE);
    expect(served.has(keyOf("https://shop.example/images/inferable_icon.png"))).toBe(false);
  });

  it("reads the Link header's preload entries", () => {
    const served = servedPreloadsOf("", `</fonts/b.woff2>; rel=preload; as=font, </app.js>; rel=modulepreload`, PAGE);
    expect(served.has(keyOf("https://shop.example/fonts/b.woff2"))).toBe(true);
    expect(served.has(keyOf("https://shop.example/app.js"))).toBe(true);
  });

  it("normalises: decodes the path and drops the fragment, so the same file in another form matches", () => {
    const a = keyOf("https://shop.example/images/caf%C3%A9.png#top");
    const b = keyOf("https://shop.example/images/café.png");
    expect(a).toBe(b);
  });

  it("resolves HTML preloads against a <base> and Link header preloads against the response URL", () => {
    const html = `<base href="https://cdn.shop.example/v2/"><link rel=preload href="/h.js" as=script>`;
    const served = servedPreloadsOf(html, `</l.js>; rel=modulepreload`, "https://cdn.shop.example/v2/", PAGE);
    expect(served).toEqual(new Set([normalizedUrlKey("https://cdn.shop.example/h.js", PAGE), normalizedUrlKey("https://shop.example/l.js", PAGE)]));
  });
});

describe("servedImagePreloadsOf", () => {
  it("reads the href and the imagesrcset candidates of each <link rel=preload as=image>, absolute and entity-decoded", () => {
    const html = `<link rel="preload" as="image" href="//shop.example/cdn/hero.png?format=pjpg&amp;v=1&amp;width=2200" imagesrcset="//shop.example/cdn/hero.png?format=pjpg&amp;v=1&amp;width=2200 1x, //shop.example/cdn/hero.png?format=pjpg&amp;v=1&amp;width=3198 2x">`;
    const urls = servedImagePreloadsOf(html, PAGE);
    expect(urls).toContain("https://shop.example/cdn/hero.png?format=pjpg&v=1&width=2200");
    expect(urls).toContain("https://shop.example/cdn/hero.png?format=pjpg&v=1&width=3198");
  });

  it("ignores fonts, scripts, modulepreloads and other rels", () => {
    const html = `<link rel="preload" as="font" href="/f.woff2"><link rel="modulepreload" href="/m.js"><link rel="stylesheet" as="image" href="/s.png"><link rel="preload" as="script" href="/a.js">`;
    expect(servedImagePreloadsOf(html, PAGE)).toEqual([]);
  });
});


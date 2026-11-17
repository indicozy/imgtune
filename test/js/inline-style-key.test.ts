// primevue-rc8 2: a stylesheet finding carries its stylesheet's URL. An inline <style> block has no URL of its own, so it is keyed per
// block (not the page's URL, which named every block "button: 93% unused" in the rc8 run).
import { describe, expect, it } from "vitest";
import { inlineStyleKey, isInlineChunk, jsCssFindings, type PageJsCss } from "../../src/js/findings.js";
import { pageJsCssInput } from "../../src/js/page-input.js";
import type { CssEntry } from "../../src/js/coverage.js";

const PAGE = "http://127.0.0.1:4309/button";
const TEXT_A = `.a{color:red}`.repeat(400);
const TEXT_B = `.b{color:blue}`.repeat(900);

/** A stylesheet's coverage entry: the used range is the first 10% of its text. */
const cssEntry = (url: string, text: string): CssEntry => ({ url, text, ranges: [{ start: 0, end: Math.round(text.length * 0.1) }] });

describe("inline stylesheet keys (primevue-rc8 2)", () => {
  it("keys each inline block by its ordinal, not the page URL, and keeps an external stylesheet's URL", async () => {
    const external = "https://cdn.example.test/theme.css";
    const views = [
      { coverage: { js: [], css: [cssEntry(PAGE, TEXT_A), cssEntry(external, TEXT_B), cssEntry(PAGE, TEXT_B.slice(0, 9000))] }, resources: [] },
    ];
    const input = await pageJsCssInput(PAGE, views as never, async () => undefined, async (_key, fn) => fn());
    expect(input).toBeDefined();
    const urls = input!.chunks.map((c) => c.url);
    expect(urls).toContain(inlineStyleKey(PAGE, 0));
    expect(urls).toContain(inlineStyleKey(PAGE, 1));
    expect(urls).toContain(external);
    expect(urls).not.toContain(PAGE);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("gives each inline block a finding with its own id and a title that names it, not the page's last path segment", async () => {
    const pageInput: PageJsCss = {
      pageUrl: PAGE,
      routeType: "button",
      afterScroll: true,
      chunks: [
        { url: inlineStyleKey(PAGE, 0), kind: "css", totalBytes: 75061, usedBytes: 9621, transferBytes: 13163, modules: [], hasMap: false },
        { url: inlineStyleKey(PAGE, 1), kind: "css", totalBytes: 56746, usedBytes: 20563, transferBytes: 9485, modules: [], hasMap: false },
      ],
    };
    const [result] = await jsCssFindings([pageInput]);
    const css = result.findings.filter((f) => f.kind === "css");
    expect(css).toHaveLength(2);
    expect(new Set(css.map((f) => f.id)).size).toBe(2);
    expect(css.map((f) => f.url)).toEqual([inlineStyleKey(PAGE, 0), inlineStyleKey(PAGE, 1)]);
    expect(css[0].title).toMatch(/^inline <style> 1: 87% unused/);
    expect(css[1].title).toMatch(/^inline <style> 2: 64% unused/);
    expect(css[0].details).toMatchObject({ inline: true });
    expect(css.every((f) => !f.title.startsWith("button:"))).toBe(true);
  });

  it("recognises the page URL and the inline keys as inline, and no other URL", () => {
    expect(isInlineChunk(PAGE, PAGE)).toBe(true);
    expect(isInlineChunk(inlineStyleKey(PAGE, 3), PAGE)).toBe(true);
    expect(isInlineChunk("https://cdn.example.test/theme.css", PAGE)).toBe(false);
    expect(isInlineChunk(`${PAGE}-other`, PAGE)).toBe(false);
  });
});

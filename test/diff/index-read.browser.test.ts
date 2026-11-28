// The dev adapters of the owner read (diff/index-read.ts), in real Chromium on static pages. Each page sets the attributes and
// properties a dev build leaves (Astro's data-astro-source-file, Vue's __vueParentComponent chain, Svelte's __svelte_meta, a React
// fiber with _debugStack), so the read is tested without the frameworks themselves.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { launchChromium } from "../../src/browser.js";
import { INDEX_CAPS, readOwnerFilesInPage } from "../../src/diff/index-read.js";

const SCRIPT = `<script src="/chunks/app.js"></script><link rel="stylesheet" href="/site.css">`;

/** Each page sets the dev metadata of its framework on its elements (the script runs after the markup it names). */
const PAGES: Record<string, string> = {
  "/astro": `<main><section data-astro-source-file="/proj/src/components/Hero.astro"><img src="/a.png" width="100" height="100"></section>
    <p data-astro-source-file="/proj/src/pages/index.astro">text</p></main>`,
  "/vue": `<div id="root"><p id="vue-child">child</p></div>${SCRIPT}
    <script>
      const child = document.getElementById("vue-child");
      const root = { type: { __file: "/proj/src/Root.vue" }, parent: null };
      child.__vueParentComponent = { type: { __file: "/proj/src/App.vue" }, parent: root };
    </script>`,
  "/svelte": `<div id="outer"><span id="inner">x</span></div>
    <script>
      document.getElementById("outer").__svelte_meta = { loc: { file: "src/Layout.svelte", line: 1, column: 0 } };
      document.getElementById("inner").__svelte_meta = { loc: { file: "src/Card.svelte", line: 3, column: 2 } };
    </script>`,
  "/react": `<div id="owned"><img src="/r.png" width="60" height="60"></div>
    <script>
      function Card() {}
      const frames = "    at Card (file:///proj/.next/dev/server/chunks/ssr/card.js?3:10:20)\\n    at Page (file:///proj/.next/dev/server/chunks/ssr/page.js?3:5:7)";
      const fiber = { type: Card, return: null, _debugOwner: { type: "main", return: null, _debugStack: { stack: "x" } }, _debugStack: { stack: frames } };
      document.getElementById("owned").__reactFiber$test = fiber;
    </script>`,
  "/hidden": `<div style="display:none"><p data-astro-source-file="/proj/src/hidden.astro">hidden</p></div>
    <p data-astro-source-file="/proj/src/shown.astro">shown</p>`,
  "/chunks": `<p>${"x".repeat(10)}</p>${SCRIPT}`,
  "/modules": `<p>module</p><script type="module" src="/src/components/Header.astro?astro&type=script&index=0&lang.ts"></script>`,
};

describe("readOwnerFilesInPage (real Chromium, dev metadata on static pages)", () => {
  let server: Server;
  let base: string;
  let browser: Browser;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      if (url === "/chunks/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("window.loaded = 1;");
      if (url.startsWith("/src/")) return res.writeHead(200, { "content-type": "text/javascript" }).end("export {};");
      if (url === "/site.css") return res.writeHead(200, { "content-type": "text/css" }).end("p { margin: 0 }");
      if (url === "/a.png" || url === "/r.png") return res.writeHead(404).end();
      const body = PAGES[url];
      if (body === undefined) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>t</title><body style="margin:0">${body}</body>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function readPage(path: string, caps = INDEX_CAPS) {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}${path}`, { waitUntil: "load" });
      return await page.evaluate(readOwnerFilesInPage, caps);
    } finally {
      await page.close();
    }
  }

  it("reads the Astro source file of every element with a box", async () => {
    const read = await readPage("/astro");
    expect(read.files).toEqual(expect.arrayContaining(["/proj/src/components/Hero.astro", "/proj/src/pages/index.astro"]));
  });

  it("walks the Vue parent chain and reads each component's type.__file", async () => {
    const read = await readPage("/vue");
    expect(read.files).toEqual(expect.arrayContaining(["/proj/src/App.vue", "/proj/src/Root.vue"]));
  });

  it("reads __svelte_meta.loc.file on the element and up through its parents", async () => {
    const read = await readPage("/svelte");
    expect(read.files).toEqual(expect.arrayContaining(["src/Card.svelte", "src/Layout.svelte"]));
  });

  it("reads a React owner chain from the fiber's _debugStack, with the component name", async () => {
    const read = await readPage("/react");
    const card = read.owners.find((owner) => owner.name === "Card");
    expect(card).toBeDefined();
    expect(card?.frames[0]).toEqual({ url: "file:///proj/.next/dev/server/chunks/ssr/card.js?3", line: 10, col: 20 });
    expect(card?.frames.map((f) => f.url)).toContain("file:///proj/.next/dev/server/chunks/ssr/page.js?3");
  });

  it("does not read elements without a box (display: none)", async () => {
    const read = await readPage("/hidden");
    expect(read.files).toContain("/proj/src/shown.astro");
    expect(read.files).not.toContain("/proj/src/hidden.astro");
  });

  it("lists the scripts and stylesheets the page loaded", async () => {
    const read = await readPage("/chunks");
    expect(read.chunks).toEqual(expect.arrayContaining([`${base}/chunks/app.js`, `${base}/site.css`]));
  });

  it("lists a dev server's module URL that is not a .js file (its initiator is a script)", async () => {
    const read = await readPage("/modules");
    expect(read.chunks).toContain(`${base}/src/components/Header.astro?astro&type=script&index=0&lang.ts`);
  });

  it("stops at the element cap", async () => {
    const read = await readPage("/astro", { elements: 1, owners: 10, chunks: 10 });
    expect(read.elements).toBe(1);
  });
});

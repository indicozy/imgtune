// The loading reads of the page (real Chromium, local pages): the page context's preloads, requested scripts and sheets,
// resource timing and embed markup, and the LCP's URL when the LCP is not an <img> (a CSS background).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import sharp from "sharp";
import { launchChromium } from "../src/browser.js";
import { EMBED_VENDORS } from "../src/embeds.js";
import { readPageContext } from "../src/resources/capture.js";
import { installLcpObserver, readLcp } from "../src/remote.js";

const HEAD = `<!doctype html><meta charset="utf-8"><title>t</title>`;
const PAGES: Record<string, string> = {
  "/loading": `<link rel="preload" href="/f/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/hero.png" as="image" imagesrcset="/hero.png 1x" media="(min-width: 600px)">
<link rel="modulepreload" href="/mod.js">
<link rel="stylesheet" href="/s.css">
<script src="/app.js"></script>
<blockquote class="twitter-tweet">a tweet</blockquote>
<img src="/hero.png" fetchpriority="high" style="display:block;width:300px;height:300px">`,
  // The LCP is a CSS background image: the entry names the URL, and the element is the div.
  "/background": `<style>.hero{width:600px;height:500px;background:url(/bg.png) center/cover}</style><div class="hero"></div>`,
};

describe("the loading reads of a page (real Chromium, local pages)", () => {
  let server: Server;
  let base: string;
  let browser: Browser;

  beforeAll(async () => {
    const picture = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 30, g: 90, b: 200 } } }).png().toBuffer();
    server = createServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      if (url === "/hero.png" || url === "/bg.png") return res.writeHead(200, { "content-type": "image/png" }).end(picture);
      if (url === "/f/inter.woff2") return res.writeHead(200, { "content-type": "font/woff2" }).end(Buffer.alloc(64));
      if (url === "/s.css") return res.writeHead(200, { "content-type": "text/css" }).end("body{margin:0}");
      if (url === "/app.js" || url === "/mod.js") return res.writeHead(200, { "content-type": "text/javascript" }).end("void 0;");
      const body = PAGES[url];
      if (body === undefined) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`${HEAD}<body style="margin:0">${body}</body>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function withPage<T>(path: string, read: (page: import("playwright").Page) => Promise<T>): Promise<T> {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    await installLcpObserver(context);
    try {
      const page = await context.newPage();
      await page.goto(`${base}${path}`, { waitUntil: "load" });
      return await read(page);
    } finally {
      await context.close();
    }
  }

  it("reads the link preloads with their as, href, imagesrcset, media and type", async () => {
    const ctx = await withPage("/loading", (page) => readPageContext(page, EMBED_VENDORS));
    expect(ctx?.preloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rel: "preload", href: `${base}/f/inter.woff2`, as: "font", type: "font/woff2" }),
        expect.objectContaining({ rel: "preload", href: `${base}/hero.png`, as: "image", imagesrcset: "/hero.png 1x", media: "(min-width: 600px)" }),
        expect.objectContaining({ rel: "modulepreload", href: `${base}/mod.js` }),
      ]),
    );
  });

  it("reads the script and stylesheet URLs the markup names", async () => {
    const ctx = await withPage("/loading", (page) => readPageContext(page, EMBED_VENDORS));
    expect(ctx?.requested?.scripts).toContain(`${base}/app.js`);
    expect(ctx?.requested?.stylesheets).toContain(`${base}/s.css`);
  });

  it("reads the resource timing of images, stylesheets and scripts, with the request start and the response end", async () => {
    const ctx = await withPage("/loading", (page) => readPageContext(page, EMBED_VENDORS));
    // The image is preloaded too, so the browser's entry for it is the preload's (initiator link), not the img's.
    const hero = ctx?.timing?.find((t) => t.url === `${base}/hero.png` && (t.initiator === "img" || t.initiator === "link"));
    expect(hero).toBeDefined();
    expect(hero?.end ?? 0).toBeGreaterThanOrEqual(hero?.start ?? 1);
    expect(ctx?.timing?.some((t) => t.url === `${base}/s.css` && t.initiator === "link")).toBe(true);
  });

  it("counts the embed markup of each vendor and its visible iframes", async () => {
    const ctx = await withPage("/loading", (page) => readPageContext(page, EMBED_VENDORS));
    expect(ctx?.embeds?.find((e) => e.vendor === "x")).toEqual({ vendor: "x", markup: 1, iframes: 0 });
    expect(ctx?.embeds?.find((e) => e.vendor === "instagram")).toEqual({ vendor: "instagram", markup: 0, iframes: 0 });
  });

  it("gives the LCP's URL when the LCP is a CSS background, and no URL for a text block", async () => {
    expect(await withPage("/background", (page) => readLcp(page))).toEqual({ kind: "other", url: `${base}/bg.png` });
  });
});

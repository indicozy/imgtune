// Fable review 1 (on 9e02e9d): the clip kind follows the axis that clips the element (overflow-x hidden with overflow-y visible is still a
// clip, not a scroll), carousel detection is by whole class tokens and reaches three ancestors, and a collapsed box is named as such.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { runScan } from "../src/remote.js";
import { hiddenLines } from "../src/hints.js";
import type { ImageRecord } from "../src/images.js";
import type { Viewport } from "../src/types.js";

const PHONE: Viewport = { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true };
// Each slide is its own file: a repeated URL is a duplicate the scan does not measure again.
const slide = (i: number) => `<li><img id="s${i}" src="/s${i}.png" alt="s${i}" width="900" height="300"></li>`;
const track = (n: number) => `<ul class="track" style="display:flex;margin:0;padding:0;list-style:none;transform:translateX(-2000px)">${Array.from({ length: n }, (_, i) => slide(i)).join("")}</ul>`;
const shell = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title>
  <style>.track li{flex:0 0 900px}.track img{display:block;width:900px;height:300px}</style></head><body><main>${body}</main></body></html>`;

const PAGES: Record<string, string> = {
  // overflow-x hidden only: overflow-y computes to auto, but the box clips sideways, so it is a clip box (render on demand, hedged).
  "/marquee": shell(`<div class="marquee" style="width:360px;overflow-x:hidden">${track(4)}</div>`),
  // Neither a range-slider nor a sticker is a carousel: their class tokens are not carousel tokens.
  "/range": shell(`<div class="range-slider" style="width:360px;overflow:hidden">${track(3)}</div>`),
  "/sticker": shell(`<div class="sticker" style="width:360px;overflow:hidden">${track(3)}</div>`),
  // A carousel name three ancestors up (the clipping box is the fourth level down): a carousel.
  "/deep": shell(`<div class="carousel-root"><div><div><div class="clip" style="width:360px;overflow:hidden">${track(3)}</div></div></div></div>`),
  // aria-roledescription on an ancestor: a carousel.
  "/aria": shell(`<section aria-roledescription="carousel"><div class="clip" style="width:360px;overflow:hidden">${track(3)}</div></section>`),
  // A collapsed accordion panel (zero height, overflow hidden): hidden until it is opened.
  "/collapsed": shell(`<div class="panel" style="height:0;overflow:hidden"><img id="s0" src="/s0.png" alt="s0" width="900" height="300"></div>`),
};

describe("the clip kind follows the clipping axis, and carousel and collapsed flags (Fable review 1)", () => {
  let server: Server | undefined;
  let base = "";
  let png: Buffer;

  beforeAll(async () => {
    png = await sharp({ create: { width: 900, height: 300, channels: 3, background: "#4a8" } }).png().toBuffer();
    const started = await new Promise<{ base: string; server: Server }>((resolve) => {
      const s = createServer((req, res) => {
        const url = req.url ?? "/";
        if (/^\/s\d\.png$/.test(url)) {
          res.writeHead(200, { "content-type": "image/png" });
          return res.end(png);
        }
        const html = PAGES[url];
        if (html !== undefined) {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(html);
        }
        res.writeHead(404);
        res.end();
      });
      s.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, server: s }));
    });
    server = started.server;
    base = started.base;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  const scanPath = async (path: string) => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-clipkind-"));
    const [result] = await runScan([`${base}${path}`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [PHONE], log: () => {} });
    return result.images ?? [];
  };
  const named = (images: ImageRecord[], id: string) => images.find((r) => r.locator.selector.includes(`#${id}`));

  it("a box with only overflow-x hidden is a clip box: its marquee slide is render-on-demand, hedged (not lazy)", async () => {
    const images = await scanPath("/marquee");
    const slide1 = named(images, "s1");
    expect(slide1?.hidden?.action).toBe("render-on-demand");
    expect(slide1?.hidden?.bandHedged).toBe(true);
    expect(slide1?.hidden?.carousel).toBe(true);
  }, 180_000);

  it("a range-slider or a sticker clipping box is not a carousel", async () => {
    for (const path of ["/range", "/sticker"]) {
      const images = await scanPath(path);
      const s1 = named(images, "s1");
      expect(s1?.hidden?.action).toBe("render-on-demand");
      expect(s1?.hidden?.carousel).toBeUndefined();
      expect(hiddenLines(s1!.hidden!).join("\n")).not.toMatch(/carousel/);
    }
  }, 180_000);

  it("a carousel name on an ancestor up to three levels above the clipping box makes it a carousel", async () => {
    const images = await scanPath("/deep");
    const s1 = named(images, "s1");
    expect(s1?.hidden?.carousel).toBe(true);
    expect(hiddenLines(s1!.hidden!).join("\n")).toContain("the carousel's lazy option");
  }, 180_000);

  it("an aria-roledescription carousel is a carousel", async () => {
    const images = await scanPath("/aria");
    expect(named(images, "s1")?.hidden?.carousel).toBe(true);
  }, 180_000);

  it("a collapsed panel is named as hidden until opened, not as a slide that never scrolls into view", async () => {
    const images = await scanPath("/collapsed");
    const s0 = named(images, "s0");
    expect(s0?.hidden).toBeDefined();
    expect(s0?.hidden?.collapsed).toBe(true);
    const text = hiddenLines(s0!.hidden!).join("\n");
    expect(text).toContain("hidden until opened: render it when opened, or lazy-load it.");
    expect(text).not.toMatch(/never scrolls into view/);
  }, 180_000);
});

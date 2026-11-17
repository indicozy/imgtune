import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { runScan } from "../src/remote.js";
import type { ImageRecord } from "../src/images.js";
import type { Viewport } from "../src/types.js";

// Fable review 6: the lazy band is measured on both axes against the nearest scroll container. A 10-slide scroll-snap carousel of
// 1200 px slides in a 360 px scroll box: slide 1 is 840 px past the box's edge (inside the 1250 px band, so lazy would not defer it:
// render on demand), slide 2 and on are further (lazy may defer them: keep lazy).
// A 390 px phone: slide 1 (at 1200 px) is off the screen, so the scan does not count it as seen (a 1280 px viewport would show it).
const PHONE: Viewport = { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true };
const SLIDES = 10;

describe("a horizontal scroll-snap carousel: the lazy band on the horizontal axis (review 6)", () => {
  let server: Server | undefined;
  let base = "";

  beforeAll(async () => {
    const png = await sharp({ create: { width: 1200, height: 400, channels: 3, background: "#48a" } }).png().toBuffer();
    const slides = Array.from({ length: SLIDES }, (_, i) => `<li class="slide"><img id="slide${i}" src="/slide${i}.png" alt="slide ${i}" width="1200" height="400"></li>`).join("");
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>scroller</title>
      <style>
        .scroller { width: 360px; overflow-x: auto; scroll-snap-type: x mandatory; }
        .track { display: flex; margin: 0; padding: 0; list-style: none; }
        .slide { flex: 0 0 1200px; scroll-snap-align: start; }
        .slide img { display: block; width: 1200px; height: 400px; }
      </style></head>
      <body><main><div class="scroller"><ul class="track">${slides}</ul></div></main></body></html>`;
    const started = await new Promise<{ base: string; server: Server }>((resolve) => {
      const s = createServer((req, res) => {
        const url = req.url ?? "/";
        if (/^\/slide\d\.png$/.test(url)) {
          res.writeHead(200, { "content-type": "image/png" });
          return res.end(png);
        }
        if (url === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(page);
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

  it("renders on demand a slide inside the band sideways, and keeps lazy for a slide beyond it", async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-band-"));
    const [result] = await runScan([`${base}/`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [PHONE], log: () => {} });
    const find = (id: string): ImageRecord | undefined => (result.images ?? []).find((r) => r.locator.selector.includes(`#${id}`));
    // Slide 0 is inside the box (shown). Slide 1 sits 840 px past the box's edge: inside the band.
    expect(find("slide0")?.hidden).toBeUndefined();
    expect(find("slide1")?.hidden?.action).toBe("render-on-demand");
    // Slide 2 is 2040 px past the edge: beyond the 1250 px band, so lazy may defer it.
    expect(find("slide2")?.hidden?.action).toBe("lazy");
    expect(find("slide9")?.hidden?.action).toBe("lazy");
    // The scroller is overflow-x auto (a real scroll container), so the advice is categorical, not hedged.
    expect(find("slide1")?.hidden?.bandHedged).toBeUndefined();
  }, 180_000);
});

// rc8 1: a marquee or carousel track translated inside an overflow:hidden box (not a scroll container). Its slides sit far past the box's
// edge, so they are outside the 1250 px horizontal band, and loading="lazy" does not defer them in practice. The scan must read them as
// render-on-demand (clipped by a clip box, hedged), and the scroll-container case (a real scroll-snap carousel) keeps its own rule.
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

const PHONE: Viewport = { name: "iphone-15", width: 390, height: 844, dpr: 3, mobile: true };
const SLIDES = 8;

describe("a transform track in an overflow:hidden box (rc8 1: mantine-docs, primevue, vuetify-docs)", () => {
  let server: Server | undefined;
  let base = "";

  beforeAll(async () => {
    const png = await sharp({ create: { width: 900, height: 300, channels: 3, background: "#4a8" } }).png().toBuffer();
    // The clip box is 360 px wide; each slide is 900 px. The track is moved 2 000 px left, so the far slides are 3 000 px past the edge.
    const slides = Array.from({ length: SLIDES }, (_, i) => `<li class="slide"><img id="slide${i}" src="/slide${i}.png" alt="slide ${i}" width="900" height="300"${i === 6 ? ' loading="lazy"' : ""}></li>`).join("");
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>marquee</title>
      <style>
        .clip { width: 360px; overflow: hidden; }
        .track { display: flex; margin: 0; padding: 0; list-style: none; transform: translateX(-2000px); }
        .slide { flex: 0 0 900px; }
        .slide img { display: block; width: 900px; height: 300px; }
      </style></head>
      <body><main><div class="clip"><ul class="track">${slides}</ul></div></main></body></html>`;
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

  it("reads a clipped slide far past the band as render-on-demand, hedged, and an already-lazy slide the same", async () => {
    const out = mkdtempSync(join(tmpdir(), "imgtune-clip-"));
    const [result] = await runScan([`${base}/`], { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [PHONE], log: () => {} });
    const find = (id: string): ImageRecord | undefined => (result.images ?? []).find((r) => r.locator.selector.includes(`#${id}`));
    // Slide 1 sits 2 000 px past the clip box's edge (beyond the 1250 px band): lazy would not defer it in practice, so it is render-on-demand.
    expect(find("slide1")?.hidden?.action).toBe("render-on-demand");
    expect(find("slide1")?.hidden?.bandHedged).toBe(true);
    // Slide 6 is loading="lazy" and 3 000 px past the edge: lazy defers it, so it is not loaded and has no hidden record (the render-on-demand
    // case for an already-lazy element that still loads is in hidden-images.test.ts).
    expect(find("slide6")?.hidden).toBeUndefined();
    // No slide here is an action of lazy: the lazy case is for a scroll container (lazy-band-scroller.test.ts).
    expect((result.images ?? []).filter((r) => r.hidden?.action === "lazy")).toEqual([]);
  }, 180_000);
});

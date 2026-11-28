// The loading findings in a real scan: a local page with a lazy LCP image and a font preload no text uses, and a page that loads
// an embed loader with no embed. The findings are on the result (resources, kind loading). The embed loader is a stub served
// on 127.0.0.2 (an IP host, so third-party to the page), and the scan is told to look for that host (embedVendors): the
// vendor hosts of the real loaders cannot be served locally.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { EMBED_VENDORS } from "../src/embeds.js";
import { runScan, type ScanOptions } from "../src/remote.js";
import type { Viewport } from "../src/types.js";

const desktop: Viewport = { name: "desktop", width: 800, height: 600, dpr: 1, mobile: false };

describe("loading findings in a scan", () => {
  let base = "";
  let server: Server | undefined;

  beforeAll(async () => {
    const picture = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 200, g: 60, b: 40 } } }).png().toBuffer();
    const font = Buffer.alloc(40 * 1024, 7);
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>loading fixture</title>
<link rel="preload" href="/fonts/unused.woff2" as="font" type="font/woff2" crossorigin>
<style>@font-face { font-family: "Unused Face"; src: url(/fonts/unused.woff2) format("woff2"); }
body { font-family: Georgia, serif; margin: 0; }</style></head>
<body><img src="/hero.png" loading="lazy" width="600" height="400" alt="">
<p>Some visible text, set in a face that is not the preloaded one.</p></body></html>`;
    // The embed page: it loads the stub from 127.0.0.2, and has no embed markup.
    const embedPage = `<!doctype html><html><head><meta charset="utf-8"><title>embed fixture</title>
<script src="http://127.0.0.2:PORT/widgets.js"></script></head><body><p>No embed here.</p></body></html>`;
    const stub = `/* stub */${"x".repeat(40_000)}`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/embed") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(embedPage.replace("PORT", String((server?.address() as AddressInfo).port)));
      }
      if (url === "/widgets.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(stub);
      if (url === "/hero.png") return res.writeHead(200, { "content-type": "image/png" }).end(picture);
      if (url === "/fonts/unused.woff2") return res.writeHead(200, { "content-type": "font/woff2" }).end(font);
      res.writeHead(404);
      res.end();
    });
    // Listens on every address, so the stub answers on 127.0.0.2 as well as the page on 127.0.0.1.
    await new Promise<void>((resolve) => server?.listen(0, "0.0.0.0", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("gives no loading findings with resources off", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-loading-off-"));
    const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined, resources: false };
    try {
      const [result] = await runScan([`${base}/page`], options);
      expect(result.status).toBe("ok");
      expect(result.resources).toBeUndefined();
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("reports the lazy LCP image and the unused font preload, each with its check and viewport", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-loading-"));
    const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined };
    try {
      const [result] = await runScan([`${base}/page`], options);
      expect(result.status).toBe("ok");
      const loading = (result.resources ?? []).filter((f) => f.kind === "loading");
      const lazy = loading.find((f) => f.details?.check === "lcp-lazy");
      expect(lazy).toBeDefined();
      expect(lazy?.details).toMatchObject({ viewports: ["desktop"], lcpPath: true });
      expect(lazy?.fix[0]).toMatch(/^remove loading="lazy" and add fetchpriority="high" on the LCP image /);
      expect(lazy?.savedBytes).toBe(0);
      const preload = loading.find((f) => f.details?.check === "unused-preload");
      expect(preload?.url).toBe(`${base}/fonts/unused.woff2`);
      expect(preload?.details).toMatchObject({ viewports: ["desktop"], as: "font" });
      expect(preload?.savedBytes ?? 0).toBeGreaterThan(30 * 1024);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("reports an embed loader with no embed on the page, labelled third-party", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const out = await mkdtemp(join(tmpdir(), "imgtune-loading-embed-"));
    const port = (server?.address() as AddressInfo).port;
    const options: ScanOptions = {
      outDir: out,
      cwd: out,
      aggressive: false,
      quality: false,
      viewports: [desktop],
      log: () => undefined,
      embedVendors: [{ ...EMBED_VENDORS[0], loaderHost: "127.0.0.2" }],
    };
    try {
      const [result] = await runScan([`${base}/embed`], options);
      expect(result.status).toBe("ok");
      const embed = (result.resources ?? []).find((f) => f.details?.check === "embed-no-embed");
      expect(embed?.url).toBe(`http://127.0.0.2:${port}/widgets.js`);
      expect(embed?.details).toMatchObject({ viewports: ["desktop"], vendor: "x", thirdParty: true });
      expect(embed?.title.startsWith("third-party (ask the vendor): ")).toBe(true);
      expect(embed?.savedBytes ?? 0).toBeGreaterThan(30 * 1024);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});

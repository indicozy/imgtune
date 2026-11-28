import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import type { Browser } from "playwright";
import { launchChromium } from "../src/browser.js";
import { createEngine, type ScanProgress } from "../src/engine.js";
import { scanPlan, viewportsOf } from "../src/remote.js";

// A local server with a few <img> tags. `/img/*?hang=1` never answers, so a page using it stays loading until its scan is
// aborted. Everything is on 127.0.0.1 (a local target: no robots.txt check, no network beyond loopback).
let server: Server;
let base: string;
let browser: Browser;
let png: Buffer;

function pageHtml(count: number, hang: boolean): string {
  const images = Array.from({ length: count }, (_, i) => `<img src="/img/${i}.png${hang ? "?hang=1" : ""}" width="64" height="48" alt="">`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>engine test</title></head><body>${images.join("\n")}</body></html>`;
}

beforeAll(async () => {
  png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer();
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/img/")) {
      if (url.searchParams.has("hang")) return;
      res.writeHead(200, { "content-type": "image/png", "content-length": png.length });
      res.end(png);
      return;
    }
    if (url.pathname === "/slow") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pageHtml(1, true));
      return;
    }
    if (url.pathname === "/page" || url.pathname === "/other") {
      const count = Number(url.searchParams.get("imgs") ?? "2");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pageHtml(count, false));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launchChromium();
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await browser.close();
});

describe("engine options", () => {
  it("quick is the survey preset, and given viewports win over it", () => {
    const quick = scanPlan({ survey: true, quality: true });
    expect(viewportsOf(quick.viewports).map((v) => v.name)).toEqual(["iphone-15", "desktop"]);
    expect(quick.quality).toBe(false);
    expect(quick.idleTimeoutMs).toBe(3_000);
    const given = scanPlan({ survey: true, quality: true, viewports: ["desktop"] });
    expect(viewportsOf(given.viewports).map((v) => v.name)).toEqual(["desktop"]);
  });

  it("gives all six viewports by default, in the CLI's order", () => {
    const all = viewportsOf(undefined);
    expect(all.length).toBe(6);
    expect(all.map((v) => v.name)).toEqual(viewportsOf(all.map((v) => v.name)).map((v) => v.name));
  });
});

describe("engine", () => {
  it("scans one page and reports its progress", async () => {
    const engine = await createEngine({ browser });
    const events: ScanProgress[] = [];
    try {
      const result = await engine.scanPage(`${base}/page?imgs=2`, { viewports: ["desktop"], quick: true, onProgress: (e) => events.push(e) });
      expect(result.status).toBe("ok");
      expect(result.counts?.images).toBe(2);
      expect(events).toContainEqual(expect.objectContaining({ step: "load", viewport: "desktop", message: "desktop: load started" }));
      expect(events.some((e) => e.step === "load" && e.message.startsWith("desktop: loaded"))).toBe(true);
      expect(events).toContainEqual(expect.objectContaining({ step: "images", message: "2 images found" }));
      expect(events.at(-1)).toMatchObject({ step: "done", pct: 100, url: `${base}/page?imgs=2` });
    } finally {
      await engine.close();
    }
  }, 60_000);

  it("runs two scans at once, each with its own page and progress", async () => {
    const engine = await createEngine({ browser });
    const first: ScanProgress[] = [];
    const second: ScanProgress[] = [];
    try {
      const [a, b] = await Promise.all([
        engine.scanPage(`${base}/page?imgs=2`, { viewports: ["desktop"], quick: true, onProgress: (e) => first.push(e) }),
        engine.scanPage(`${base}/other?imgs=3`, { viewports: ["desktop"], quick: true, onProgress: (e) => second.push(e) }),
      ]);
      expect(a.url).toBe(`${base}/page?imgs=2`);
      expect(b.url).toBe(`${base}/other?imgs=3`);
      expect(a.counts?.images).toBe(2);
      expect(b.counts?.images).toBe(3);
      expect(first).toContainEqual(expect.objectContaining({ step: "images", message: "2 images found" }));
      expect(second).toContainEqual(expect.objectContaining({ step: "images", message: "3 images found" }));
      expect(first.filter((e) => e.url !== undefined).every((e) => e.url === a.url)).toBe(true);
      expect(second.filter((e) => e.url !== undefined).every((e) => e.url === b.url)).toBe(true);
    } finally {
      await engine.close();
    }
  }, 60_000);

  it("aborts a scan: rejects with AbortError, closes its contexts, and the engine still scans", async () => {
    const engine = await createEngine({ browser });
    try {
      const controller = new AbortController();
      let onLoad: () => void = () => undefined;
      const loading = new Promise<void>((resolve) => {
        onLoad = resolve;
      });
      const scan = engine.scanPage(`${base}/slow`, {
        viewports: ["desktop"],
        quick: true,
        signal: controller.signal,
        onProgress: (e) => {
          if (e.step === "load" && e.message.endsWith("load started")) onLoad();
        },
      });
      await loading;
      await new Promise((resolve) => setTimeout(resolve, 300));
      const started = Date.now();
      controller.abort();
      await expect(scan).rejects.toMatchObject({ name: "AbortError" });
      expect(Date.now() - started).toBeLessThan(10_000);
      // The engine has awaited each context's close(); the browser's own list of contexts can lag that by a moment.
      for (let i = 0; i < 40 && browser.contexts().length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(browser.contexts().length).toBe(0);
      const after = await engine.scanPage(`${base}/page?imgs=1`, { viewports: ["desktop"], quick: true });
      expect(after.status).toBe("ok");
    } finally {
      await engine.close();
    }
  }, 60_000);

  it("rejects an unknown viewport and a non-http URL before any scan starts", async () => {
    const engine = await createEngine({ browser });
    try {
      await expect(engine.scanPage(`${base}/page`, { viewports: ["nope"] })).rejects.toThrow(/unknown viewport/);
      await expect(engine.scanPage("file:///etc/passwd")).rejects.toThrow(/only http and https/);
    } finally {
      await engine.close();
    }
  });

  it("close() refuses new scans and leaves a caller's browser open", async () => {
    const engine = await createEngine({ browser });
    await engine.close();
    await expect(engine.scanPage(`${base}/page`)).rejects.toThrow(/closed/);
    expect(browser.isConnected()).toBe(true);
  });
});

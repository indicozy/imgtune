// The JS weight check in a scan with an index source map (sections): the bundle's map is the index form Turbopack writes, one
// section per part of the bundle. The never-run module of the second section is attributed to its own source through the joined
// section table (src/segment-table.ts), on a run with the index cap (index: true).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScan, type ScanOptions } from "../src/remote.js";
import type { Viewport } from "../src/types.js";
import { encodeMappings, type Segment } from "./js/support.js";

const desktop: Viewport = { name: "desktop", width: 1280, height: 800, dpr: 1, mobile: false };

/**
 * The bundle as two parts: `app` (called on load) and `chart` (never called, with padding). Each part has its own map and source,
 * and the index map places the second part at line 2.
 */
function bundle(): { text: string; map: string } {
  const app = ["function used(){return 1}", "used();"];
  const chart = ["function neverCalled(){"];
  for (let i = 0; i < 200; i++) chart.push(`  var pad${i} = "${"x".repeat(30)}";`);
  chart.push("}");
  const text = [...app, ...chart].join("\n");
  const appSegments: Segment[][] = [[[0, 0, 0, 0]], [[0, 0, 1, 0]]];
  const chartSegments: Segment[][] = chart.map((_, i) => [[0, 0, i, 0]]);
  const map = JSON.stringify({
    version: 3,
    sections: [
      { offset: { line: 0, column: 0 }, map: { version: 3, sources: ["src/app.js"], names: [], mappings: encodeMappings(appSegments) } },
      { offset: { line: app.length, column: 0 }, map: { version: 3, sources: ["src/chart.js"], names: [], mappings: encodeMappings(chartSegments) } },
    ],
  });
  return { text: `${text}\n//# sourceMappingURL=bundle.js.map`, map };
}

describe("the JS weight check on an index source map", () => {
  let base = "";
  let server: Server | undefined;
  const { text, map } = bundle();

  beforeAll(async () => {
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>sections fixture</title></head>
<body><h1>Sections fixture</h1><p>Visible text for the page.</p><script src="/bundle.js"></script></body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url.startsWith("/doc/")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(page);
      }
      if (url === "/bundle.js") {
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
        return res.end(text);
      }
      if (url === "/bundle.js.map") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        return res.end(map);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it("names the never-run module of the second section by its own source", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-js-sections-"));
    try {
      const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined, index: true };
      const results = await runScan([`${base}/doc/1`, `${base}/doc/2`], options);
      expect(results.map((r) => r.status)).toEqual(["ok", "ok"]);
      const findings = results.flatMap((r) => r.resources ?? []);
      const named = findings.filter((f) => f.kind === "js" && f.details?.module !== undefined).map((f) => f.details?.module);
      expect(named).toContain("src/chart.js");
      expect(named).not.toContain("src/app.js");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 180_000);
});

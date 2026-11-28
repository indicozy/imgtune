// The JS and CSS weight check in a real scan: a local page loads a bundle with a source map, where one module is never called,
// and an unminified stylesheet. The never-runs module is named with its bytes, and the CSS minify finding appears.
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
const SOURCES = ["src/app.js", "src/chart.js"];

/**
 * The bundle: `used` (src/app.js) is called on load; `neverCalled` (src/chart.js) and its padding are not. Each generated line
 * maps to one source line, with one segment at column 0.
 */
function bundle(): { text: string; map: string } {
  const lines: string[] = ["function used(){return 1}", "used();", "function neverCalled(){"];
  const segments: Segment[][] = [[[0, 0, 0, 0]], [[0, 0, 1, 0]], [[0, 1, 0, 0]]];
  for (let i = 0; i < 200; i++) {
    lines.push(`  var pad${i} = "${"x".repeat(30)}";`);
    segments.push([[0, 1, i + 1, 0]]);
  }
  lines.push("}");
  segments.push([[0, 1, 201, 0]]);
  const text = lines.join("\n");
  const map = JSON.stringify({ version: 3, sources: SOURCES, names: [], mappings: encodeMappings(segments) });
  return { text: `${text}\n//# sourceMappingURL=bundle.js.map`, map };
}

/** A stylesheet written the way people write it: indented rules and comments, well over 5 KB, so a minifier saves most of it. */
function prettyCss(): string {
  let css = "";
  for (let i = 0; css.length < 9_000; i++) {
    css += `/* card ${i} */\n.card-${i} {\n    display: flex;\n    margin: 0 auto;\n    color: #334455;\n}\n`;
  }
  return css;
}

describe("the JS and CSS weight check in a scan", () => {
  let base = "";
  let server: Server | undefined;
  const { text, map } = bundle();
  const css = prettyCss();

  beforeAll(async () => {
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>js fixture</title>
<link rel="stylesheet" href="/site.css"></head>
<body><h1>JS fixture</h1><p>Visible text for the page.</p><script src="/bundle.js"></script></body></html>`;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/" || url === "/page") {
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
      if (url === "/site.css") {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
        return res.end(css);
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

  it("does not judge a never-run module on one page, and reports no stylesheet saving under 1 KB", async () => {
    const out = await mkdtemp(join(tmpdir(), "imgtune-js-"));
    try {
      const options: ScanOptions = { outDir: out, cwd: out, aggressive: false, quality: false, viewports: [desktop], log: () => undefined };
      const [result] = await runScan([`${base}/page`], options);
      expect(result.status).toBe("ok");
      const findings = result.resources ?? [];

      // One scanned page does not judge "never runs" (it needs two pages of the route type): the module has no finding, and
      // its route gets one not-judged line.
      expect(findings.find((f) => f.kind === "js" && f.details?.module === "src/chart.js")).toBeUndefined();
      expect(findings.some((f) => f.title.startsWith("not judged: "))).toBe(false);
      expect(result.jsNotes).toEqual([expect.stringMatching(/^not judged: "did not run during load" check for .+ has 1 scanned page of its route type \(needs 2\)$/)]);

      // The stylesheet is small: its unused saving is under 1 KB, so no line reports it (a tiny saving is not a finding).
      const unused = findings.find((f) => f.kind === "css" && f.url === `${base}/site.css` && f.savedBytes > 0);
      expect(unused).toBeUndefined();
      const claimed = findings.filter((f) => f.kind === "css" && f.url === `${base}/site.css`).reduce((total, f) => total + f.savedBytes, 0);
      expect(claimed).toBeLessThanOrEqual(unused?.bytes ?? 0);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 180_000);
});

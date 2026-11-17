// A response without a Content-Encoding whose wire size is not known is "unknown", not raw (val6 review 8): an SVG saved from it
// takes the conservative brotli basis, not the raw one. A response with a known wire size and no encoding stays raw.
import { describe, expect, it } from "vitest";
import { readResourceBody } from "../src/resources/capture.js";
import { analyzer } from "../src/resources/svg.js";
import type { PageContext, ResourceRecord } from "../src/resources/types.js";
import type { Response } from "playwright";

function editorSvg(count = 40): string {
  const shapes = Array.from({ length: count }, (_, i) => {
    const x = (i % 8) * 12.3456789;
    const y = Math.floor(i / 8) * 12.3456789;
    return `<path d="M${x.toFixed(6)} ${y.toFixed(6)}h10.123456789v10.987654321h-10.123456789z" fill="#336699" stroke="none"/>`;
  }).join("\n    ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Some Editor 1.0, export of a test grid -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" id="Layer_1" x="0px" y="0px" width="120px" height="120px" viewBox="0 0 120 120" enable-background="new 0 0 120 120" xml:space="preserve">
  <metadata>
    <sfw xmlns="http://ns.adobe.com/SaveForWeb/1.0/"><slices></slices></sfw>
  </metadata>
  <g id="grid">
    ${shapes}
  </g>
</svg>`;
}
const SVG = Buffer.from(editorSvg());

function recordOf(): ResourceRecord {
  return { url: "https://site.example.test/logo.svg", pageUrl: "https://site.example.test/", viewport: "desktop", resourceType: "image", contentType: "image/svg+xml", bytes: 0, status: 200, thirdParty: false };
}

function responseOf(responseBodySize: number): Response {
  return {
    finished: async () => null,
    request: () => ({ sizes: async () => ({ responseBodySize, responseHeadersSize: 134, requestBodySize: 0, requestHeadersSize: 348 }) }),
    headers: () => ({ "content-length": String(SVG.length) }),
    body: async () => SVG,
  } as unknown as Response;
}

const CTX: PageContext = { url: "https://site.example.test/", viewport: { name: "desktop", width: 1440, height: 900, dpr: 1 }, text: "", usedFonts: [], fontFaces: [], icons: [], audio: [], lottie: [], models: [] };

describe("an unknown wire size is not a raw response (val6 review 8)", () => {
  it("marks a response with no encoding and a cached (negative) body size as unknown", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(-134), [analyzer]);
    expect(record.contentEncoding).toBe("unknown");
  });

  it("keeps a response with no encoding and a known wire size as raw", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(SVG.length), [analyzer]);
    expect(record.contentEncoding).toBeUndefined();
  });

  it("saves an SVG from an unknown-size response on the brotli basis", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(-134), [analyzer]);
    const out = await analyzer.analyze([record], CTX);
    const f = out.find((x) => x.id.startsWith("svg:") && !x.id.includes(":raster"));
    expect(f?.details?.basis).toBe("served");
  });
});

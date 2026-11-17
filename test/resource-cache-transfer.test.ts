// A response the browser served from its cache transferred nothing on this load (val5 bug 3): its wire size is 0, while its
// declared size stays the file's size. A network response keeps its wire size; a replay keeps the HAR's recorded transfer.
import { describe, expect, it } from "vitest";
import { readResourceBody } from "../src/resources/capture.js";
import type { ResourceRecord } from "../src/resources/types.js";
import type { Response } from "playwright";

function recordOf(): ResourceRecord {
  return { url: "https://site.example.test/fonts/a.woff2", pageUrl: "https://site.example.test/", viewport: "desktop", resourceType: "font", contentType: "font/woff2", bytes: 0, status: 200, thirdParty: false };
}

/** A response with the given body size (Chromium reports a negative size for a cached response) and a Content-Length. */
function responseOf(responseBodySize: number, contentLength = "40000"): Response {
  return {
    finished: async () => null,
    request: () => ({ sizes: async () => ({ responseBodySize, responseHeadersSize: 134, requestBodySize: 0, requestHeadersSize: 348 }) }),
    headers: () => ({ "content-length": contentLength }),
    body: async () => Buffer.alloc(40000, 7),
  } as unknown as Response;
}

describe("readResourceBody: the wire size on this load", () => {
  it("a cached response transferred nothing: its wire size is 0, its file size is kept", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(-134), []);
    expect(record.transferBytes).toBe(0);
    expect(record.bytes).toBe(40000);
  });

  it("a network response keeps its encoded body size as the wire size", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(40000), []);
    expect(record.transferBytes).toBe(40000);
  });

  it("a replay keeps the transfer the HAR recorded", async () => {
    const record = recordOf();
    await readResourceBody(record, responseOf(-134), [], 12345);
    expect(record.transferBytes).toBe(12345);
  });
});

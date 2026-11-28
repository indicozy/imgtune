// A replay's transfer sizes come from the recorded HAR: the wire body (bodySize), not the decoded one the replay serves.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { transferSizesOfHar } from "../src/replay.js";

const dir = mkdtempSync(join(tmpdir(), "imgtune-har-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function entry(url: string, response: Record<string, unknown>): Record<string, unknown> {
  return { request: { method: "GET", url }, response: { status: 200, headers: [], ...response } };
}

describe("transferSizesOfHar", () => {
  it("takes the wire body of an encoded response, and the decoded size of an unencoded one", () => {
    const file = join(dir, "tiny.har");
    writeFileSync(
      file,
      JSON.stringify({
        log: {
          entries: [
            entry("https://cdn.test/app.js", {
              bodySize: 300,
              content: { size: 1000, mimeType: "text/javascript" },
              headers: [{ name: "Content-Encoding", value: "gzip" }],
            }),
            entry("https://cdn.test/site.css", { bodySize: 1000, content: { size: 1000, mimeType: "text/css" }, headers: [] }),
            // An encoded body with no bodySize: the wire total is the only figure left (the decoded size is not the wire's).
            entry("https://cdn.test/unknown.js", { bodySize: -1, content: { size: 800 }, headers: [{ name: "content-encoding", value: "br" }], _transferSize: 900 }),
          ],
        },
      }),
    );
    const sizes = transferSizesOfHar(file);
    expect(sizes.get("https://cdn.test/app.js")).toBe(300);
    expect(sizes.get("https://cdn.test/site.css")).toBe(1000);
    expect(sizes.get("https://cdn.test/unknown.js")).toBe(900);
  });

  it("keeps the real transfer of a URL when a cache-hit repeat with 0 follows it", () => {
    const file = join(dir, "repeat-after.har");
    const cacheHit = entry("https://cdn.test/theme.css", { bodySize: -856, content: { size: 404163 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 0 });
    writeFileSync(
      file,
      JSON.stringify({
        log: {
          entries: [
            entry("https://cdn.test/theme.css", { bodySize: 60122, content: { size: 404163 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 60122 }),
            cacheHit,
          ],
        },
      }),
    );
    expect(transferSizesOfHar(file).get("https://cdn.test/theme.css")).toBe(60122);
  });

  it("keeps the real transfer of a URL when a cache-hit repeat with 0 comes before it", () => {
    const file = join(dir, "repeat-before.har");
    writeFileSync(
      file,
      JSON.stringify({
        log: {
          entries: [
            entry("https://cdn.test/theme.css", { bodySize: -856, content: { size: 404163 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 0 }),
            entry("https://cdn.test/theme.css", { bodySize: 61606, content: { size: 404163 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 61606 }),
          ],
        },
      }),
    );
    expect(transferSizesOfHar(file).get("https://cdn.test/theme.css")).toBe(61606);
  });

  it("leaves a URL out when every entry is a 0 transfer (a cache hit only), so its size is the measured one", () => {
    const file = join(dir, "zero-only.har");
    writeFileSync(
      file,
      JSON.stringify({
        log: {
          entries: [
            entry("https://cdn.test/only-cached.css", { bodySize: -1171, content: { size: 240263 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 0 }),
            entry("https://cdn.test/only-cached.css", { bodySize: -1169, content: { size: 240263 }, headers: [{ name: "Content-Encoding", value: "br" }], _transferSize: 0 }),
          ],
        },
      }),
    );
    const sizes = transferSizesOfHar(file);
    expect(sizes.has("https://cdn.test/only-cached.css")).toBe(false);
    expect(sizes.get("https://cdn.test/only-cached.css")).toBeUndefined();
  });
});

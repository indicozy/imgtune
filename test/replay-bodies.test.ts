// Replay bodies (replay.ts): a replayed scan reads its bodies from the recorded HARs only. A complete 200 entry gives its
// body; a 206 entry gives only the full length from Content-Range; a URL the recording does not hold has no body.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { recordedBodiesOf, replayFetcher } from "../src/replay.js";

const har = (entries: unknown[]) => JSON.stringify({ log: { entries } });

describe("recordedBodiesOf and replayFetcher", () => {
  const dir = mkdtempSync(join(tmpdir(), "imgtune-bodies-"));
  writeFileSync(
    join(dir, "a.har"),
    har([
      {
        request: { url: "https://example.com/full.mp4" },
        response: { status: 200, headers: [], content: { text: Buffer.from("abcdef").toString("base64"), encoding: "base64" } },
      },
      {
        request: { url: "https://example.com/part.mp4" },
        response: { status: 206, headers: [{ name: "Content-Range", value: "bytes 0-3/1000" }], content: { text: "abcd", encoding: "base64" } },
      },
      { request: { url: "https://example.com/text.css" }, response: { status: 200, headers: [], content: { text: "body{}" } } },
    ]),
  );
  const bodies = recordedBodiesOf(dir);

  it("keeps a complete body and the full length of a partial one, and nothing for a URL not recorded", () => {
    expect(bodies.get("https://example.com/full.mp4")?.body?.toString()).toBe("abcdef");
    expect(bodies.get("https://example.com/part.mp4")).toEqual({ length: 1000 });
    expect(bodies.get("https://example.com/text.css")?.body?.toString()).toBe("body{}");
    expect(bodies.has("https://example.com/missing.js")).toBe(false);
  });

  it("answers the fetcher from the recording only, and honours the size limit", async () => {
    const base = {
      get: async (_url: string, _opts?: { maxBytes?: number }): Promise<Buffer | undefined> => Buffer.from("LIVE"),
      getPage: async (_url: string, _opts?: { maxBytes?: number }): Promise<{ body: Buffer; finalUrl: string } | undefined> => undefined,
      hostIsBlocked: async (_url: string): Promise<boolean> => false,
    };
    const fetcher = replayFetcher(bodies, base);
    expect((await fetcher.get("https://example.com/full.mp4"))?.toString()).toBe("abcdef");
    expect(await fetcher.get("https://example.com/full.mp4", { maxBytes: 3 })).toBeUndefined();
    expect(await fetcher.get("https://example.com/part.mp4")).toBeUndefined();
    expect(await fetcher.get("https://example.com/missing.js")).toBeUndefined();
    expect(await fetcher.getPage("https://example.com/missing.js")).toBeUndefined();
  });
});

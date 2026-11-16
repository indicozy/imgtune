// The replay's seeded randomness (REPLAY_RANDOM_SCRIPT, replay.ts): two fresh documents draw the same numbers and ids under
// replay, and a document without the script does not.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { REPLAY_RANDOM_SCRIPT } from "../src/replay.js";

const DRAWS = `(() => ({
  random: [Math.random(), Math.random(), Math.random()],
  uuid: typeof crypto.randomUUID === "function" ? crypto.randomUUID() : null,
  bytes: Array.from(crypto.getRandomValues(new Uint8Array(4))),
}))()`;

describe("replay randomness", () => {
  let browser: Browser | undefined;
  let server: Server | undefined;
  // A loopback page is a secure context, so crypto.randomUUID exists there, as on an https page.
  let url = "";

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>draws</title>");
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  });

  async function drawsIn(withScript: boolean): Promise<unknown> {
    const context = await browser!.newContext();
    if (withScript) await context.addInitScript({ content: REPLAY_RANDOM_SCRIPT });
    const page = await context.newPage();
    await page.goto(url);
    const draws = await page.evaluate(DRAWS);
    await context.close();
    return draws;
  }

  it("gives every document under replay the same draws, in the uuid v4 form", async () => {
    const first = await drawsIn(true);
    const second = await drawsIn(true);
    expect(second).toEqual(first);
    expect((first as { uuid: string | null }).uuid).not.toBeNull();
    expect((first as { uuid: string }).uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("leaves the page's random draws alone without the script (a live scan)", async () => {
    const first = await drawsIn(false);
    const second = await drawsIn(false);
    expect(second).not.toEqual(first);
  });
});

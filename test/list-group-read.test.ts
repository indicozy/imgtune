// The DOM group of an image in a plain HTML list (ObservedImage.listGroup), read in a real Chromium on a local page: the
// image is in a list item, the items are the siblings (same parent, tag and class list), and the count is the items in the
// first viewport.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "playwright";
import { launchChromium } from "../src/browser.js";
import { readView } from "../src/remote.js";

const ITEM = (i: number): string => `<li class="card"><a href="#${i}"><img alt="item ${i}" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="200" height="100"></a></li>`;
// Ten list items 150 px tall in an 800x600 window: the first four start above 600 px.
const LIST = `<ul style="margin:0;padding:0;list-style:none">${Array.from({ length: 10 }, (_, i) => ITEM(i).replace("<li ", '<li style="height:150px" ')).join("")}</ul>`;

describe("listGroup (real Chromium, a plain HTML list)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it("groups the items of a nested list (li > a > img) and counts the items in the first viewport", async () => {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    try {
      const page = await context.newPage();
      await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0">${LIST}<img alt="alone" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="50" height="50"></body>`);
      const view = await readView(page, false);
      const items = view.seen.images.filter((img) => img.locator?.alt?.startsWith("item "));
      expect(items).toHaveLength(10);
      for (const item of items) expect(item.listGroup).toEqual({ items: 10, inFirstViewport: 4 });
      const alone = view.seen.images.find((img) => img.locator?.alt === "alone");
      expect(alone?.listGroup).toBeUndefined();
    } finally {
      await context.close();
    }
  });
});

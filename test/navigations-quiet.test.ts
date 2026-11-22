// The quiet wait of a page's last settle try (remote.ts waitForNavigationsQuiet): it resolves once the navigation count holds still.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitForNavigationsQuiet } from "../src/remote.js";

describe("waitForNavigationsQuiet", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves once the count has not changed for the quiet period", async () => {
    let done = false;
    const wait = waitForNavigationsQuiet(() => 0, 1500, 10_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1400);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await wait;
    expect(done).toBe(true);
  });

  it("restarts the quiet period when a navigation happens", async () => {
    let count = 0;
    let done = false;
    const wait = waitForNavigationsQuiet(() => count, 1500, 10_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1000);
    count = 1; // a navigation at about 1 s: the quiet period starts again from there
    await vi.advanceTimersByTimeAsync(1500);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await wait;
    expect(done).toBe(true);
  });

  it("gives up at the cap while the page keeps navigating", async () => {
    let count = 0;
    let done = false;
    const wait = waitForNavigationsQuiet(() => count, 1500, 1000, 100).then(() => {
      done = true;
    });
    const timer = setInterval(() => {
      count += 1;
    }, 50);
    await vi.advanceTimersByTimeAsync(1100);
    clearInterval(timer);
    await wait;
    expect(done).toBe(true);
  });
});

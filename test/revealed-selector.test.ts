import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The revealed-by-interaction selector runs inside the browser (remote.ts evaluate closure), so it is checked on the source text.
describe("the revealed-by-interaction selector (val3 review 4)", () => {
  const source = readFileSync(new URL("../src/remote.ts", import.meta.url), "utf8");
  const selector = /const revealedByInteraction = img\.closest\('([^']*)'\)/.exec(source)?.[1] ?? "";

  it("includes the native <dialog> element (a showModal() dialog, as astro-bloomfolio's modal logos are)", () => {
    expect(selector.split(",").map((s) => s.trim())).toContain("dialog");
  });

  it("reads a [data-state] wrapper only when its state is closed, hidden or inactive (an open accordion keeps its content)", () => {
    const parts = selector.split(",").map((x) => x.trim());
    expect(parts).toContain('[data-state="closed"]');
    expect(parts).toContain('[data-state="inactive"]');
    expect(parts).not.toContain("[data-state]");
  });

  it("keeps the popover and tooltip roles", () => {
    expect(selector).toContain('[role="tooltip"]');
    expect(selector).toContain("[popover]");
  });
});

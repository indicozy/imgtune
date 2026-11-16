import { describe, expect, it } from "vitest";
import { isThemePair } from "../src/theme-pair.js";

// The classes are primevue's (apps/showcase components/doc/DocSectionNav.vue, val3 bug 2): the light copy is `dark:hidden`, the dark
// copy is `hidden dark:block`, both inside a wrapper with no colour-scheme class.
const WRAPPER = ["mt-8 px-4 py-6", "doc-section-nav-container", "doc-tabpanel", "doc-tabpanels", "doc-component"];

describe("isThemePair (val3 bug 2: a colour-scheme pair the emulated media cannot flip)", () => {
  it("is true for the light and the dark copy of a class-switched picture", () => {
    expect(isThemePair(["w-full rounded-xl block dark:hidden mb-4", ...WRAPPER])).toBe(true);
    expect(isThemePair(["w-full rounded-xl hidden dark:block mb-4", ...WRAPPER])).toBe(true);
  });

  it("is true when the switch sits on the wrapper, not on the image", () => {
    expect(isThemePair(["hidden", "dark:block mt-2", "section"])).toBe(true);
    expect(isThemePair(["block", "md:dark:hidden", "section"])).toBe(true);
  });

  it("is true for a class-toggled copy under a colour-scheme root (.dark, .light, data-theme)", () => {
    expect(isThemePair(["hidden", "app-shell dark", "body"])).toBe(true);
    expect(isThemePair(["block", "page light", "body"])).toBe(true);
    expect(isThemePair(["hidden", "page data-theme", "body"])).toBe(true);
  });

  it("is false for a breakpoint twin with no colour-scheme signal (a hidden md:block wrapper)", () => {
    expect(isThemePair(["", "hidden md:block", "landing-hero py-20 px-8"])).toBe(false);
    expect(isThemePair(["", "landing-hero py-20 px-8", "landing-templates theme-dark py-20"])).toBe(false);
    expect(isThemePair(["flex my-6 md:flex-row", "template-block block-middle mr-2", "section"])).toBe(false);
  });

  it("is false for a scheme root with no display utility on the element itself (no class-toggled display)", () => {
    expect(isThemePair(["w-full", "app-shell dark", "body"])).toBe(false);
  });

  it("is false for no classes at all", () => {
    expect(isThemePair(undefined)).toBe(false);
    expect(isThemePair([])).toBe(false);
  });
});

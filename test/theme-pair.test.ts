import { describe, expect, it } from "vitest";
import { isThemePair } from "../src/theme-pair.js";

// The observer's fixed layout (remote.ts themeClassesOf): [element, 4 ancestors, <html>, <body>]. Primevue's real pair is
// `dark:hidden` on the light copy and `hidden dark:block` on the dark one, inside a wrapper with no colour-scheme class.
const at = (own: string, wrappers: string[] = [], html = "", body = ""): string[] => {
  const ancestors = [...wrappers, "", "", "", ""].slice(0, 4);
  return [own, ...ancestors, html, body];
};
const WRAPPER = ["mt-8 px-4 py-6", "doc-section-nav-container", "doc-tabpanel", "doc-tabpanels"];

describe("isThemePair (val3 bug 2, review 7)", () => {
  it("is true for the light and the dark copy of a class-switched picture (primevue's DocSectionNav)", () => {
    expect(isThemePair(at("w-full rounded-xl block dark:hidden mb-4", WRAPPER))).toBe(true);
    expect(isThemePair(at("w-full rounded-xl hidden dark:block mb-4", WRAPPER))).toBe(true);
  });

  it("uses the display-variant pattern: dark:inline and light:hidden count, a colour utility does not", () => {
    expect(isThemePair(at("dark:inline w-4"))).toBe(true);
    expect(isThemePair(at("light:hidden"))).toBe(true);
    expect(isThemePair(at("dark:opacity-80 w-4 hidden", WRAPPER))).toBe(false);
    expect(isThemePair(at("dark:bg-black block", WRAPPER))).toBe(false);
  });

  it("is true when the switch sits on a wrapper, not on the image", () => {
    expect(isThemePair(at("hidden", ["dark:block mt-2", "section"]))).toBe(true);
    expect(isThemePair(at("block", ["md:dark:hidden", "section"]))).toBe(true);
  });

  it("is true for a class-toggled copy under a real <html class=\"dark\"> root", () => {
    expect(isThemePair(at("hidden", [], "dark", ""))).toBe(true);
    expect(isThemePair(at("block", WRAPPER, "", "light"))).toBe(true);
    expect(isThemePair(at("hidden", [], "", "", ))).toBe(false);
  });

  it("is true under a data-theme root on <html> or <body>", () => {
    expect(isThemePair(at("hidden", [], "data-theme"))).toBe(true);
    expect(isThemePair(at("block", [], "", "page data-theme"))).toBe(true);
  });

  it("does not treat a nested section.dark as a scheme root", () => {
    expect(isThemePair(at("hidden", ["", "section dark", ""]))).toBe(false);
    expect(isThemePair(at("block", ["landing-hero", "section light"]))).toBe(false);
  });

  it("is false for a breakpoint twin with no colour-scheme signal", () => {
    expect(isThemePair(at("", ["hidden md:block", "landing-hero py-20 px-8"]))).toBe(false);
    expect(isThemePair(at("flex my-6 md:flex-row", ["template-block block-middle mr-2", "section"]))).toBe(false);
  });

  it("is false for a scheme root with no display utility on the element itself", () => {
    expect(isThemePair(at("w-full", [], "dark", ""))).toBe(false);
  });

  it("is false for no classes at all", () => {
    expect(isThemePair(undefined)).toBe(false);
    expect(isThemePair([])).toBe(false);
  });
});

// val4/rc5 (starlight-rc5 5, react-dev-rc5 7): a theme variant whose display part is any class with `hidden`, and a named visibility
// switch whose state class is on <html> (the scan never sets it).
describe("isThemePair (rc5: theme logos)", () => {
  it("accepts a colour-scheme variant of a display value, or a framework-prefixed hidden (light:sl-hidden, dark:tw-hidden, light:hidden)", () => {
    expect(isThemePair(at("light:sl-hidden print:hidden"))).toBe(true);
    expect(isThemePair(at("dark:tw-hidden w-4"))).toBe(true);
    expect(isThemePair(at("light:hidden"))).toBe(true);
    // A print or hover variant is not a colour-scheme pair.
    expect(isThemePair(at("print:hidden w-4", WRAPPER))).toBe(false);
  });

  it("treats a -visible switch as a pair only when its mode is known (react-dev uwu-visible, theme-* and a root class)", () => {
    expect(isThemePair(at("theme-wide-visible"))).toBe(true);
    // A -visible switch is a pair when its mode is a class on <html> in this read; another root class does not name it.
    expect(isThemePair(at("desktop-visible", [], "desktop"))).toBe(true);
    expect(isThemePair(at("desktop-visible", [], "desktop-mode"))).toBe(false);
    expect(isThemePair(at("uwu-visible mb-10 lg:mb-8 h-24 lg:h-32"))).toBe(true);
    expect(isThemePair(at("", ["flex items-center", "uwu-visible flex items-center justify-center h-full", "nav"]))).toBe(true);
    // A breakpoint helper is not a switch: the advice still names the responsive twin.
    expect(isThemePair(at("mobile-hidden", ["section"]))).toBe(false);
  });

  it("does not treat ordinary -visible utilities or breakpoint twins as a switch (hidden images stay findings)", () => {
    expect(isThemePair(at("overflow-visible hidden", WRAPPER))).toBe(false);
    expect(isThemePair(at("is-visible hidden", WRAPPER))).toBe(false);
    expect(isThemePair(at("focus-visible hidden", WRAPPER))).toBe(false);
    expect(isThemePair(at("mobile-visible hidden", WRAPPER))).toBe(false);
    expect(isThemePair(at("desktop-visible", ["section"]))).toBe(false);
    expect(isThemePair(at("", ["overflow-visible", "carousel", "section"]))).toBe(false);
  });

  it("does not take overflow-hidden for a display variant (dark:overflow-hidden is no pair)", () => {
    expect(isThemePair(at("dark:overflow-hidden w-4", WRAPPER))).toBe(false);
    expect(isThemePair(at("light:overflow-hidden", ["", "", "", ""]))).toBe(false);
  });

  it("treats a scheme root on <html> as a root whatever its value: class or data-theme, light or dark", () => {
    expect(isThemePair(at("hidden", [], "light"))).toBe(true);
    expect(isThemePair(at("hidden", [], "data-theme"))).toBe(true);
    expect(isThemePair(at("hidden", [], "light data-theme"))).toBe(true);
  });
});

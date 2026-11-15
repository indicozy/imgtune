// The default ignore list of the diff check, the tiny glob matcher behind it, and the site-wide files that fall back to a
// sampled check (site-wide.ts).
import { describe, expect, it } from "vitest";
import { DEFAULT_DIFF_IGNORE, isIgnored, isSiteWide, siteWideReason } from "../../src/diff/site-wide.js";

describe("isIgnored with the default list", () => {
  it.each([
    "src/Button.test.tsx",
    "src/Button.spec.ts",
    "src/__tests__/x.ts",
    "src/Button.stories.tsx",
    "docs/guide.md",
    "README.md",
    ".github/workflows/ci.yml",
    "types/env.d.ts",
    "packages/a/package-lock.json",
    "packages/a/pnpm-lock.yaml",
  ])("drops %s", (path) => {
    expect(isIgnored(path, [])).toBe(true);
  });

  it.each(["src/index.ts", "app/page.tsx", "package-lock.json", "pnpm-lock.yaml", "src/index.test-utils.ts", "app/blog/post.md", "src/content/a.md", "pages/about.mdx"])(
    "keeps %s",
    (path) => {
      expect(isIgnored(path, [])).toBe(false);
    },
  );

  it("lists the test, docs, CI, declaration and nested-lockfile rules", () => {
    expect(DEFAULT_DIFF_IGNORE).toEqual(expect.arrayContaining(["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "**/*.stories.*", ".github/**", "**/*.d.ts"]));
  });
});

describe("isIgnored with extra globs (--diff-ignore)", () => {
  it("adds a directory glob to the defaults", () => {
    expect(isIgnored("scripts/build.ts", ["scripts/**"])).toBe(true);
    expect(isIgnored("src/build.ts", ["scripts/**"])).toBe(false);
  });

  it("matches a pattern without a slash against the file name anywhere", () => {
    expect(isIgnored("src/b.tsx", ["*.tsx"])).toBe(true);
    expect(isIgnored("src/a.ts", ["*.tsx"])).toBe(false);
  });

  it("supports ? for one character, and ** across directories", () => {
    expect(isIgnored("a1.ts", ["a?.ts"])).toBe(true);
    expect(isIgnored("a10.ts", ["a?.ts"])).toBe(false);
    expect(isIgnored("x/y/z/w.ts", ["x/**/w.ts"])).toBe(true);
    expect(isIgnored("x/w.ts", ["x/**/w.ts"])).toBe(true);
  });

  it("re-includes a file with a negated glob, the last matching pattern winning", () => {
    expect(isIgnored("src/a.test.ts", [])).toBe(true);
    expect(isIgnored("src/a.test.ts", ["!src/**"])).toBe(false);
    expect(isIgnored("docs/guide.md", ["!docs/**"])).toBe(false);
  });

  it("does not let a leading slash or ./ change what a glob matches", () => {
    expect(isIgnored("scripts/build.ts", ["/scripts/**"])).toBe(true);
    expect(isIgnored("scripts/build.ts", ["./scripts/**"])).toBe(true);
  });
});

describe("siteWideReason", () => {
  it.each([
    ["pnpm-lock.yaml", "root lockfile"],
    ["package-lock.json", "root lockfile"],
    ["yarn.lock", "root lockfile"],
    ["package.json", "package.json"],
    ["next.config.mjs", "framework config"],
    ["vite.config.ts", "framework config"],
    ["astro.config.mjs", "framework config"],
    ["nuxt.config.ts", "framework config"],
    ["svelte.config.js", "framework config"],
    ["tailwind.config.cjs", "framework config"],
    ["postcss.config.js", "framework config"],
    ["app/layout.tsx", "root layout"],
    ["src/app/layout.jsx", "root layout"],
    ["pages/_app.tsx", "root layout"],
    ["src/pages/_document.js", "root layout"],
    ["middleware.ts", "middleware"],
    ["src/middleware.js", "middleware"],
  ])("marks %s as site-wide (%s)", (path, reason) => {
    expect(siteWideReason(path)).toBe(reason);
    expect(isSiteWide(path)).toBe(true);
  });

  it.each([
    "app/page.tsx",
    "app/blog/layout.tsx",
    "packages/x/package.json",
    "apps/web/next.config.js",
    "public/favicon.ico",
    "src/app.css",
    "src/components/layout.tsx",
  ])("does not mark %s (the graph decides global CSS and public files later)", (path) => {
    expect(siteWideReason(path)).toBeUndefined();
    expect(isSiteWide(path)).toBe(false);
  });
});

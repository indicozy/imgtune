// The files the diff check never maps to pages, and the files that can change every page. DEFAULT_DIFF_IGNORE is the list of
// globs dropped before any mapping (tests, stories, docs outside routes, CI config, nested lockfiles, declaration files), and
// isIgnored applies it with the user's extra globs. siteWideReason names the changes that can affect every page of the site
// (the root lockfile and package.json, root framework configs, root layouts, middleware); those fall back to the sampled
// check. Global CSS and public/ files need the import graph, so they are decided later, not here. Pure functions.

/**
 * Globs of paths the diff check ignores. `**` matches across folders, `**\/` matches zero or more folders, `*` one name part
 * and `?` one character. A pattern with no slash matches the file name anywhere. A leading "!" re-includes what an earlier
 * pattern dropped, the last matching pattern winning. The root lockfile is not listed (it is site-wide); nested lockfiles
 * are, because only the root one describes the site's dependencies.
 */
export const DEFAULT_DIFF_IGNORE: string[] = [
  // Markdown is ignored outside the places that can be routes.
  "**/*.md",
  "!app/**/*.md",
  "!pages/**/*.md",
  "!src/**/*.md",
  // Tests, stories, declaration files and CI configuration.
  "**/*.test.*",
  "**/*.spec.*",
  "**/__tests__/**",
  "**/*.stories.*",
  "**/*.d.ts",
  ".github/**",
  // Lockfiles other than the root one (a folder before the name).
  "*/**/package-lock.json",
  "*/**/pnpm-lock.yaml",
  "*/**/yarn.lock",
  "*/**/bun.lock",
  "*/**/bun.lockb",
];

/** The compiled form of each glob, so a long file list does not compile the same pattern again. */
const compiled = new Map<string, RegExp>();

/** A glob as an anchored regular expression: `**\/` is zero or more folders, `**` anything, `*` one name part, `?` one character. */
function globRegExp(glob: string): RegExp {
  const hit = compiled.get(glob);
  if (hit) return hit;
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        source += "(?:.*/)?";
        i += 2;
      } else {
        source += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  const re = new RegExp(`^${source}$`);
  compiled.set(glob, re);
  return re;
}

/** Whether one glob (with an optional leading "!") matches a path. A slash-less glob is matched against the file name. */
function globMatches(path: string, pattern: string): boolean {
  const body = pattern.replace(/^\.\//, "").replace(/^\//, "");
  const target = body.includes("/") ? path : (path.split("/").pop() ?? path);
  return globRegExp(body).test(target);
}

/**
 * Whether a path is dropped from the diff check: the default list and then the extra globs, the last matching pattern
 * deciding. A "!" pattern re-includes a path that an earlier one dropped.
 */
export function isIgnored(path: string, extra: string[]): boolean {
  const clean = path.replace(/^\.\//, "").replace(/^\//, "");
  let ignored = false;
  for (const pattern of [...DEFAULT_DIFF_IGNORE, ...extra]) {
    const negated = pattern.startsWith("!");
    if (globMatches(clean, negated ? pattern.slice(1) : pattern)) ignored = !negated;
  }
  return ignored;
}

/** A framework config file (next, vite, astro, nuxt, svelte, tailwind, postcss) at the root, with any JS or TS extension. */
const FRAMEWORK_CONFIG = /^(?:next|vite|astro|nuxt|svelte|tailwind|postcss)\.config\.[cm]?[jt]s$/;
/** Root layouts and the app wrappers that every page renders inside (App Router, and Pages Router at the root or under src/). */
const ROOT_LAYOUT = /^(?:src\/)?(?:app\/layout\.(?:[cm]?[jt]sx?)|pages\/(?:_app|_document)\.(?:[cm]?[jt]sx?))$/;
/** Middleware at the root or under src/. */
const MIDDLEWARE = /^(?:src\/)?middleware\.[cm]?[jt]sx?$/;
/** Root lockfiles (the one set that describes the whole site's dependencies). */
const ROOT_LOCKFILE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;

/**
 * Why a changed path can affect every page, or undefined when it cannot. The result names the kind of change, and the caller
 * reports it as "site-wide: <path>". Only root-level files count, so a config inside one package of a monorepo is not site-wide.
 */
export function siteWideReason(path: string): string | undefined {
  const clean = path.replace(/^\.\//, "").replace(/^\//, "");
  if (ROOT_LOCKFILE.test(clean)) return "root lockfile";
  if (clean === "package.json") return "package.json";
  if (FRAMEWORK_CONFIG.test(clean)) return "framework config";
  if (ROOT_LAYOUT.test(clean)) return "root layout";
  if (MIDDLEWARE.test(clean)) return "middleware";
  return undefined;
}

/** Whether a changed path can affect every page (see siteWideReason). */
export function isSiteWide(path: string): boolean {
  return siteWideReason(path) !== undefined;
}

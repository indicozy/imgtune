// Writes redirect stubs for the old GitHub Pages docs, pointing each page to the new docs.
//
//   node scripts/redirect-stubs.mjs [--src .vitepress/dist] [--out .vitepress/redirect-stubs]
//
// --src is the VitePress build (base /imgtune/, cleanUrls off). Every built page gets a stub at the same relative
// path in --out, so foo.html and foo/index.html both work. A stub points to the same path under NEW_ORIGIN + NEW_BASE:
//   index.html         -> https://imgtune.indicozy.dev/docs/
//   guide/index.html   -> https://imgtune.indicozy.dev/docs/guide/
//   guide/foo.html     -> https://imgtune.indicozy.dev/docs/guide/foo.html
// 404.html sends any other path under the old base to the same path under the new docs root.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(HERE, "..");

// Keep in step with `base` in .vitepress/config.mts (no trailing slash).
const OLD_BASE = "/imgtune";
// The new docs: origin and base path (no trailing slash).
const NEW_ORIGIN = "https://imgtune.indicozy.dev";
const NEW_BASE = "/docs";

function parseArgs(argv) {
  const opts = { src: join(SITE, ".vitepress", "dist"), out: join(SITE, ".vitepress", "redirect-stubs") };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--src" && value) opts.src = resolve(value);
    else if (key === "--out" && value) opts.out = resolve(value);
    else throw new Error(`unknown or incomplete argument: ${key}`);
  }
  return opts;
}

// Lists the .html files under dir, as "/"-separated paths relative to dir.
function listHtml(dir, root = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listHtml(full, root));
    else if (entry.name.endsWith(".html")) files.push(relative(root, full).split(sep).join("/"));
  }
  return files.sort();
}

// "index.html" -> "/", "guide/index.html" -> "/guide/", "guide/foo.html" -> "/guide/foo.html"
export function routeFor(rel) {
  if (rel === "index.html") return "/";
  if (rel.endsWith("/index.html")) return "/" + rel.slice(0, -"index.html".length);
  return "/" + rel;
}

export function newUrlFor(rel) {
  return NEW_ORIGIN + NEW_BASE + routeFor(rel);
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function stubHtml(url) {
  const attr = escapeHtml(url);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This page moved | ImgTune</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${attr}">
<meta http-equiv="refresh" content="0; url=${attr}">
<script>location.replace(${JSON.stringify(url)} + location.search + location.hash);</script>
</head>
<body>
<p>This page moved to the new ImgTune docs: <a href="${attr}">${attr}</a></p>
</body>
</html>
`;
}

function notFoundHtml() {
  const root = NEW_ORIGIN + NEW_BASE;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This page moved | ImgTune</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${escapeHtml(root + "/")}">
<script>
(function () {
  var oldBase = ${JSON.stringify(OLD_BASE)};
  var newRoot = ${JSON.stringify(root)};
  var path = location.pathname;
  var rest = path === oldBase || path.indexOf(oldBase + "/") === 0 ? path.slice(oldBase.length) : "";
  location.replace(newRoot + (rest || "/") + location.search + location.hash);
})();
</script>
</head>
<body>
<p>This page moved to the new ImgTune docs: <a href="${escapeHtml(root + "/")}">${escapeHtml(root + "/")}</a></p>
</body>
</html>
`;
}

function main() {
  const { src, out } = parseArgs(process.argv.slice(2));
  if (src === out) throw new Error("--out must differ from --src");

  const pages = listHtml(src).filter((rel) => rel !== "404.html");
  if (pages.length === 0) throw new Error(`no built pages found in ${src}`);

  rmSync(out, { recursive: true, force: true });
  for (const rel of pages) {
    const file = join(out, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, stubHtml(newUrlFor(rel)));
  }
  writeFileSync(join(out, "404.html"), notFoundHtml());
  console.log(`wrote ${pages.length} redirect stubs and 404.html to ${out}`);
}

main();

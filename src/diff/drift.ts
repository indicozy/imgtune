// Drift-prone resource findings (drift.ts): a resource finding that changes between two scans of one commit without a code
// change. The diff check does not count these as added, grew or fixed unless the PR touched their file (see classifyFindings).
// Four reasons: a third-party host (its files are not the site's), a dev-server artifact (a dev server names its modules by
// hash or by query), a font (font load order moves its size), and a group (a JS or CSS finding over many files, not one URL).
// Images and videos are never drift-prone. Pure functions.
import type { ResourceFinding } from "../resources/types.js";

/** What a resource DiffItem keeps for the drift check: its kind, its URL, and whether it names a group of files. */
export interface ResourceRef {
  kind: string;
  url: string;
  group: boolean;
}

/** The part of a hostname that the site owns: the registrable domain (the last two labels, or three for a `co.uk`-style name). */
export function registrableOf(hostname: string): string {
  const labels = hostname.toLowerCase().split(".").filter((l) => l !== "");
  if (labels.length <= 2 || /^[\d.]+$/.test(hostname) || hostname.includes(":")) return labels.join(".");
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  const take = tld.length === 2 && second.length <= 3 ? 3 : 2;
  return labels.slice(-take).join(".");
}

/** A group finding: a JS or CSS finding over several files (a vendor's files, or a module copied across chunks). */
export function isGroupFinding(finding: ResourceFinding): boolean {
  return (finding.kind === "js" || finding.kind === "css") && /^(js|css):(vendor|dup):/.test(finding.id);
}

/** A source module that only a dev server serves as a module (a Vite, Svelte, Next or Astro source file, not a built file). */
const SOURCE_MODULE = /\.(?:svelte|vue|tsx?|mts|cts|jsx|astro|scss|sass|less|styl)$/;

/** The URL's path, percent-decoded (the path as it is when it does not decode). */
function decodedPathOf(url: URL): string {
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return url.pathname;
  }
}

/** The dev-server artifact in a URL's path or query, or false. `kind` is the resource kind (a JS or CSS source module counts). */
function isDevArtifact(url: URL, kind: string): boolean {
  const path = url.pathname;
  const text = `${path}${url.search}`;
  if (/\/node_modules\/\.vite\/|\/@vite\/|\/@fs\/|\/@id\/|\/@react-refresh|\/\.svelte-kit\/generated\/|__turbopack/.test(text)) return true;
  if ((kind === "js" || kind === "css") && SOURCE_MODULE.test(decodedPathOf(url))) return true;
  // Vite's cache-busting query on a script or style: ?v=<hash> or ?t=<digits>.
  return /\.(?:m?js|css)$/.test(path) && (url.searchParams.has("t") && /^\d+$/.test(url.searchParams.get("t") ?? "") || /^[0-9a-f]{6,}$/.test(url.searchParams.get("v") ?? ""));
}

/**
 * The reason a resource DiffItem is drift-prone, or undefined. `pageUrl` is the page the item was measured on. Reasons, in order:
 * "third-party" (the URL's host is not the page's registrable domain), "dev-server" (a dev server's module path or query),
 * "font", and "group". A non-resource item (an image or video) is never drift-prone.
 */
export function driftProneOf(item: { resource?: ResourceRef }, pageUrl: string): string | undefined {
  const ref = item.resource;
  if (ref === undefined) return undefined;
  let url: URL;
  let page: URL;
  try {
    url = new URL(ref.url, pageUrl);
    page = new URL(pageUrl);
  } catch {
    return undefined;
  }
  if (registrableOf(url.hostname) !== registrableOf(page.hostname)) return "third-party";
  if (isDevArtifact(url, ref.kind)) return "dev-server";
  if (ref.kind === "font") return "font";
  if (ref.group) return "group";
  return undefined;
}

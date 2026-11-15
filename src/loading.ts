// The loading findings of a page (kind loading): the LCP image's priority and laziness, the video preloads, the unused
// preloads and the embed scripts with no embed on the page. Pure: it reads the scan's records and per-viewport observations.

/**
 * Whether an image's file is not named in the page's response HTML, so a script inserts it. The file is matched by its path
 * (the query is left out: a CDN rewrites it). A data: or blob: URL, or the root path, is never a case.
 */
export function notInDocument(src: string, html: string): boolean {
  let path: string;
  try {
    const url = new URL(src);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    path = url.pathname;
  } catch {
    return false;
  }
  if (path.length <= 1) return false;
  return !html.includes(path);
}

// The known embed loaders: a third-party script that does nothing on a page with none of its embeds. Pure data and matching.
// The page script (resources/capture.ts readPageContext) counts each vendor's embed markup and visible iframes by the
// selectors and hosts below; loading.ts applies the rule.

export interface EmbedVendor {
  /** The vendor's short key, used in the findings and the page context: x, instagram, tiktok, facebook. */
  vendor: string;
  /** The name the findings print. */
  label: string;
  /** The loader's host (exact) and its path (a pattern). */
  loaderHost: string;
  loaderPath: RegExp;
  /** The embed markup a page has when it shows an embed (CSS selectors). */
  markup: string[];
  /** The hosts of the vendor's iframes: a host, or a subdomain of one. */
  frameHosts: string[];
}

export const EMBED_VENDORS: readonly EmbedVendor[] = [
  { vendor: "x", label: "X/Twitter", loaderHost: "platform.twitter.com", loaderPath: /^\/widgets\.js$/, markup: ["blockquote.twitter-tweet"], frameHosts: ["platform.twitter.com", "twitter.com", "x.com"] },
  { vendor: "instagram", label: "Instagram", loaderHost: "www.instagram.com", loaderPath: /^\/embed\.js$/, markup: [".instagram-media"], frameHosts: ["instagram.com"] },
  { vendor: "tiktok", label: "TikTok", loaderHost: "www.tiktok.com", loaderPath: /^\/embed\.js$/, markup: ["blockquote.tiktok-embed"], frameHosts: ["tiktok.com"] },
  { vendor: "facebook", label: "Facebook", loaderHost: "connect.facebook.net", loaderPath: /^\/[^/]+\/sdk\.js$/, markup: [".fb-post", ".fb-video"], frameHosts: ["facebook.com"] },
];

/** The vendor whose loader a script URL is, or undefined. A URL that does not parse is no loader. */
export function embedVendorOf(url: string, vendors: readonly EmbedVendor[] = EMBED_VENDORS): EmbedVendor | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase();
  return vendors.find((v) => v.loaderHost === host && v.loaderPath.test(parsed.pathname));
}

/** Whether a URL is served from one of a vendor's iframe hosts (the host itself or a subdomain of it). */
export function hostOfVendor(url: string, vendor: EmbedVendor): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return vendor.frameHosts.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

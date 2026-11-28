// Third-party scripts by vendor: the registrable domain of a third-party URL (the same first-party test as the request
// blocker in third-party.ts, so both agree on who is first-party), friendly names for the vendors people ask about, the
// per-vendor table (bytes per view and used share), and the files or vendors that every page loads and that are almost
// unused on all of them. Pure.

import { isFirstParty, siteDomainOf } from "../third-party.js";

/**
 * Friendly names of known vendors. A key is a host (matched on the host and its subdomains) or a host with a path prefix
 * ("www.google.com/recaptcha": a shared host is named only by its own path). Keys are checked in order.
 */
export const KNOWN_VENDORS: Readonly<Record<string, string>> = {
  "googletagmanager.com": "Google Tag Manager",
  "google-analytics.com": "Google Analytics",
  "facebook.net": "Meta Pixel",
  "facebook.com": "Meta Pixel",
  "hotjar.com": "Hotjar",
  "hotjar.io": "Hotjar",
  "intercom.io": "Intercom",
  "intercomcdn.com": "Intercom",
  "hubspot.com": "HubSpot",
  "hs-scripts.com": "HubSpot",
  "hsforms.net": "HubSpot",
  "segment.com": "Segment",
  "segment.io": "Segment",
  "twitter.com": "X widgets",
  "twimg.com": "X widgets",
  "x.com": "X widgets",
  "youtube.com": "YouTube",
  "youtube-nocookie.com": "YouTube",
  "ytimg.com": "YouTube",
  "vimeo.com": "Vimeo",
  "vimeocdn.com": "Vimeo",
  "maps.googleapis.com": "Google Maps",
  "maps.google.com": "Google Maps",
  "www.google.com/maps": "Google Maps",
  "js.stripe.com": "Stripe",
  "stripe.com": "Stripe",
  "stripe.network": "Stripe",
  "recaptcha.net": "reCAPTCHA",
  "www.google.com/recaptcha": "reCAPTCHA",
  "www.gstatic.com/recaptcha": "reCAPTCHA",
  "cloudflareinsights.com": "Cloudflare Insights",
  "analytics.tiktok.com": "TikTok",
  "tiktok.com": "TikTok",
  "tiktokcdn.com": "TikTok",
  "licdn.com": "LinkedIn",
  "linkedin.com": "LinkedIn",
};

/** The host of a network URL (http, https, ws, wss), lowercased; undefined for anything else. */
function hostOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return undefined;
    return parsed.hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** The registrable domain of a third-party URL, or undefined for a first-party URL or one that is not a network URL. */
export function vendorOf(url: string, pageUrl: string): string | undefined {
  const host = hostOf(url);
  if (host === undefined || isFirstParty(pageUrl, url)) return undefined;
  return siteDomainOf(host);
}

/** The friendly name of a URL's vendor from KNOWN_VENDORS, or undefined when the vendor is not listed. */
export function vendorName(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase();
  for (const [pattern, name] of Object.entries(KNOWN_VENDORS)) {
    const slash = pattern.indexOf("/");
    const patternHost = slash < 0 ? pattern : pattern.slice(0, slash);
    const prefix = slash < 0 ? "" : pattern.slice(slash);
    if ((host === patternHost || host.endsWith(`.${patternHost}`)) && parsed.pathname.startsWith(prefix)) return name;
  }
  return undefined;
}

/** One vendor's row of the table: its name, domain, the pages it loads on, its bytes per view and its used share. */
export interface VendorRow {
  /** The friendly name, or the registrable domain when the vendor is not listed. */
  vendor: string;
  domain: string;
  /** The scanned pages it loads on. */
  pages: number;
  /** Its bytes per page view, averaged over every scanned page (a page it is not on counts as 0). */
  bytesPerView: number;
  /** Used bytes over bytes, across all its scripts (0 to 1). */
  usedShare: number;
}

/**
 * The third-party scripts by vendor. A vendor is its friendly name when it has one (so a shared domain's products stay apart),
 * else its registrable domain. Rows are sorted by bytes per view. First-party scripts are not in the table.
 */
export function vendorTable(scripts: { url: string; bytes: number; usedBytes: number; pageUrl: string }[]): VendorRow[] {
  const allPages = new Set(scripts.map((s) => s.pageUrl));
  const groups = new Map<string, { domain: string; bytes: number; usedBytes: number; pages: Set<string> }>();
  for (const script of scripts) {
    const domain = vendorOf(script.url, script.pageUrl);
    if (domain === undefined) continue;
    const vendor = vendorName(script.url) ?? domain;
    const group = groups.get(vendor) ?? { domain, bytes: 0, usedBytes: 0, pages: new Set<string>() };
    group.bytes += script.bytes;
    group.usedBytes += script.usedBytes;
    group.pages.add(script.pageUrl);
    groups.set(vendor, group);
  }
  return [...groups.entries()]
    .map(([vendor, group]) => ({
      vendor,
      domain: group.domain,
      pages: group.pages.size,
      bytesPerView: allPages.size === 0 ? 0 : group.bytes / allPages.size,
      usedShare: group.bytes === 0 ? 0 : group.usedBytes / group.bytes,
    }))
    .sort((a, b) => b.bytesPerView - a.bytesPerView || a.vendor.localeCompare(b.vendor));
}

/** The share under which a file or vendor counts as almost unused (the test is strict: 5% itself is not under it). */
export const UNUSED_SHARE = 0.05;

/** A file or vendor that every scanned page loads, with its bytes per view and how many pages it is on. */
export interface UnusedEverywhere {
  key: string;
  pages: number;
  bytesPerView: number;
  usedShare: number;
}

/**
 * The files or vendors loaded on every scanned page whose used share is under UNUSED_SHARE on each of them. Items with the same
 * key on one page are added up. Sorted by bytes per view.
 */
export function unusedEverywhere(rowsPerPage: { pageUrl: string; items: { key: string; bytes: number; usedBytes: number }[] }[]): UnusedEverywhere[] {
  if (rowsPerPage.length === 0) return [];
  const perPage = rowsPerPage.map(({ items }) => {
    const sums = new Map<string, { bytes: number; usedBytes: number }>();
    for (const item of items) {
      const sum = sums.get(item.key) ?? { bytes: 0, usedBytes: 0 };
      sum.bytes += item.bytes;
      sum.usedBytes += item.usedBytes;
      sums.set(item.key, sum);
    }
    return sums;
  });
  const keys = new Set(perPage.flatMap((sums) => [...sums.keys()]));
  const flagged: UnusedEverywhere[] = [];
  for (const key of keys) {
    const sums = perPage.map((map) => map.get(key));
    if (sums.some((sum) => sum === undefined || sum.bytes === 0)) continue;
    const each = sums as { bytes: number; usedBytes: number }[];
    if (!each.every((sum) => sum.usedBytes / sum.bytes < UNUSED_SHARE)) continue;
    const bytes = each.reduce((total, sum) => total + sum.bytes, 0);
    const used = each.reduce((total, sum) => total + sum.usedBytes, 0);
    flagged.push({ key, pages: each.length, bytesPerView: bytes / each.length, usedShare: used / bytes });
  }
  return flagged.sort((a, b) => b.bytesPerView - a.bytesPerView || a.key.localeCompare(b.key));
}

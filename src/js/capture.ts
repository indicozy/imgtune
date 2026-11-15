// The browser side of the JS and CSS weight check: Chromium's coverage of one page load, read after the load group's last
// viewport (the scroll pass included), and kept only for the files the analysis reads. Coverage is Chromium-only: on any other
// browser the start fails and the load has no coverage, so the check is skipped without an error.

import type { Page } from "playwright";
import type { CssEntry, JsEntry, JsFunction } from "./coverage.js";
import { POLYFILL_PATTERNS } from "./polyfills.js";
import { vendorOf } from "./vendors.js";

/** A file below this size is not read by the analysis, unless it is a polyfill or a third-party script. */
export const KEEP_MIN_BYTES = 5 * 1024;

/** The coverage of one load group, for the files the analysis reads. */
export interface CoverageRead {
  js: JsEntry[];
  css: CssEntry[];
}

/** Playwright's JS coverage entry (its source is the file's text; anonymous scripts are not reported). */
interface RawJs {
  url: string;
  source?: string;
  functions: JsFunction[];
}

/** Playwright's CSS coverage entry: the ranges are the used parts of the stylesheet. */
interface RawCss {
  url: string;
  text?: string;
  ranges: { start: number; end: number }[];
}

/** Whether the analysis reads a file: an http(s) file with text, that is at least KEEP_MIN_BYTES, a polyfill, or a third-party script. */
export function keepsFile(url: string, text: string, pageUrl: string): boolean {
  if (!/^https?:/i.test(url) || text === "") return false;
  if (Buffer.byteLength(text, "utf8") >= KEEP_MIN_BYTES) return true;
  return POLYFILL_PATTERNS.some((p) => p.url?.test(url) === true) || vendorOf(url, pageUrl) !== undefined;
}

/** The coverage entries of a page load, with the text of the files the analysis reads and nothing else. */
export function keptCoverage(js: RawJs[], css: RawCss[], pageUrl: string): CoverageRead {
  return {
    js: js.flatMap((entry) => (entry.source !== undefined && keepsFile(entry.url, entry.source, pageUrl) ? [{ url: entry.url, text: entry.source, functions: entry.functions }] : [])),
    css: css.flatMap((entry) => (entry.text !== undefined && keepsFile(entry.url, entry.text, pageUrl) ? [{ url: entry.url, text: entry.text, ranges: entry.ranges }] : [])),
  };
}

/** Starts JS and CSS coverage on the page. False when the browser gives none (anything but Chromium): nothing is measured then. */
export async function startCoverage(page: Page): Promise<boolean> {
  try {
    await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
    await page.coverage.startCSSCoverage({ resetOnNavigation: false });
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops the coverage of the page and keeps the entries the analysis reads. Never throws: a stop that fails gives no entries
 * of that kind, and the page is analysed without it.
 */
export async function stopCoverage(page: Page, pageUrl: string): Promise<CoverageRead> {
  let js: RawJs[] = [];
  let css: RawCss[] = [];
  try {
    js = (await page.coverage.stopJSCoverage()) as RawJs[];
  } catch {
    js = [];
  }
  try {
    css = (await page.coverage.stopCSSCoverage()) as RawCss[];
  } catch {
    css = [];
  }
  return keptCoverage(js, css, pageUrl);
}

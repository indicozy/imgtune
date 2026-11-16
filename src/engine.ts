/**
 * The engine: scans pages in-process on one shared Chromium, with the results in memory. A long-running worker creates one
 * engine and calls scanPage; several calls may run at once, each with its own browser contexts.
 *
 * What is shared between scans: the browser, the user agent (probed once per engine), the result cache of each cacheDir
 * (opened once per engine), and process-wide caches keyed by content (the scores, the encodes, the wasm scorer). Everything
 * else is per scan: the fetcher, the robots cache, the estimates, the flat-image buffers, the source maps and the resource
 * run (see runStateOf in remote.ts). Timing counters are process-wide and are not reported by the engine.
 *
 * What a scan does not do, compared with `imgtune scan`: it has no media phase (no video encodes), no vector phase (no
 * SVG files), and it reads no project source (no `projectDir`, so every image stays unread). Its result has no `complete`
 * or `options` markers, because nothing is written. Writes to disk: only the result cache under cacheDir; the audio
 * analyzer may use a temporary folder that it deletes.
 */
import { resolve } from "node:path";
import type { Browser } from "playwright";
import { launchChromium } from "./browser.js";
import { ResultCache } from "./result-cache.js";
import { scanScope, type ScanScope } from "./scan-scope.js";
import { safeText } from "./text.js";
import {
  measureInMemory,
  probeUserAgent,
  runStateOf,
  scanPlan,
  throwIfAborted,
  viewportsOf,
  type CoreScanOptions,
  type PageResult,
  type ScanProgress,
} from "./remote.js";

export type { GroupReport, ImageReport, PageNumbers, PageResult, PageStatus, ScanProgress, ViewportReport } from "./remote.js";

export interface EngineOptions {
  /** A browser the caller started; the engine never closes it. Omitted: the engine launches one and closes it in close(). */
  browser?: Browser;
}

export interface ScanPageOptions {
  /** Viewport names, as the CLI's --viewports takes them. Default: all six, or the survey pair with `quick`. */
  viewports?: string[];
  /** The CLI's --survey: the iphone-15 and desktop viewports, no quality estimate, a short network-idle cap. Given viewports win. */
  quick?: boolean;
  /** No quality estimate (the CLI's --no-quality). */
  noQuality?: boolean;
  /** Cap on the network-idle wait after scrolling, in ms (the CLI's --idle-timeout). */
  idleTimeoutMs?: number;
  /** Aborts the scan: its browser contexts are closed and the call rejects with an AbortError. */
  signal?: AbortSignal;
  /** Progress events: load per viewport, images found, score (the estimates, which encode and score), log, and done. */
  onProgress?: (event: ScanProgress) => void;
  /** The result cache directory. Undefined: no cache, and nothing is written to disk. */
  cacheDir?: string;
}

export interface Engine {
  /** Scans one page. Several calls may run at once on the engine's browser. Rejects with an AbortError when aborted. */
  scanPage(url: string, opts?: ScanPageOptions): Promise<PageResult>;
  /** Aborts the scans in flight, waits for them to stop, and closes the browser when the engine launched it. */
  close(): Promise<void>;
}

/** Creates an engine. Without `browser` it launches headless Chromium (see launchChromium). */
export async function createEngine(opts: EngineOptions = {}): Promise<Engine> {
  if (opts.browser !== undefined) return new ScanEngine(opts.browser, false);
  return new ScanEngine(await launchChromium(), true);
}

const abortError = (): DOMException => new DOMException("The scan was aborted.", "AbortError");

class ScanEngine implements Engine {
  private closed = false;
  private readonly active = new Map<AbortController, Promise<PageResult>>();
  private readonly caches = new Map<string, Promise<ResultCache>>();
  private userAgent: Promise<string> | undefined;

  constructor(
    private readonly browser: Browser,
    private readonly owned: boolean,
  ) {}

  scanPage(url: string, opts: ScanPageOptions = {}): Promise<PageResult> {
    if (this.closed) return Promise.reject(new Error("the engine is closed"));
    const controller = new AbortController();
    const work = this.scan(url, opts, controller);
    this.active.set(controller, work);
    work.then(
      () => this.active.delete(controller),
      () => this.active.delete(controller),
    );
    return work;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const running = [...this.active];
    for (const [controller] of running) controller.abort();
    await Promise.allSettled(running.map(([, work]) => work));
    if (this.owned) await this.browser.close();
  }

  private async scan(url: string, opts: ScanPageOptions, controller: AbortController): Promise<PageResult> {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(`only http and https pages can be scanned: ${safeText(url)}`);
    const plan = scanPlan({
      viewports: opts.viewports,
      quality: opts.noQuality !== true,
      survey: opts.quick === true,
      idleTimeoutMs: opts.idleTimeoutMs,
    });
    const viewports = viewportsOf(plan.viewports);
    const external = opts.signal;
    if (external?.aborted) throw abortError();
    const onExternalAbort = (): void => controller.abort();
    external?.addEventListener("abort", onExternalAbort, { once: true });
    const scope: ScanScope = { signal: controller.signal, contexts: new Set() };
    // Closes every context the scan opened and waits for the closes: a rejected scan has no context left open.
    const closeContexts = (): Promise<void> =>
      Promise.allSettled([...scope.contexts].map((context) => context.close())).then(() => undefined);
    const onAbort = (): void => {
      void closeContexts();
    };
    controller.signal.addEventListener("abort", onAbort, { once: true });
    try {
      const resultCache = opts.cacheDir !== undefined ? await this.cacheFor(opts.cacheDir) : undefined;
      const userAgent = await this.userAgentOf();
      const core: CoreScanOptions = {
        browser: this.browser,
        userAgent,
        resultCache,
        projectDir: undefined,
        viewports,
        aggressive: false,
        quality: plan.quality,
        survey: plan.survey,
        idleTimeoutMs: plan.idleTimeoutMs,
        // No vector phase: the flat-image buffers are not kept.
        svgBudget: 0,
        log: (message) => opts.onProgress?.({ step: "log", message, url }),
        progress: opts.onProgress,
        signal: controller.signal,
      };
      const { run, robotsFor } = runStateOf(core, userAgent, undefined);
      const result = await scanScope.run(scope, () => measureInMemory(this.browser, run, robotsFor, url));
      throwIfAborted(controller.signal);
      opts.onProgress?.({ step: "done", message: result.status, pct: 100, url });
      return result;
    } catch (err) {
      if (controller.signal.aborted) {
        await closeContexts();
        throw abortError();
      }
      throw err;
    } finally {
      external?.removeEventListener("abort", onExternalAbort);
      controller.signal.removeEventListener("abort", onAbort);
      await closeContexts();
    }
  }

  /** The cache of a folder, opened and trimmed once per engine. */
  private cacheFor(dir: string): Promise<ResultCache> {
    const key = resolve(dir);
    let pending = this.caches.get(key);
    if (pending === undefined) {
      pending = (async () => {
        const cache = new ResultCache(key);
        await cache.trim();
        return cache;
      })();
      this.caches.set(key, pending);
      pending.catch(() => this.caches.delete(key));
    }
    return pending;
  }

  /** The browser's user agent, probed once per engine. A failed probe is probed again on the next scan. */
  private userAgentOf(): Promise<string> {
    if (this.userAgent === undefined) {
      this.userAgent = probeUserAgent(this.browser).catch((err: unknown) => {
        this.userAgent = undefined;
        throw err;
      });
    }
    return this.userAgent;
  }
}

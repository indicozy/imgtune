import { AsyncLocalStorage } from "node:async_hooks";
import type { BrowserContext } from "playwright";

/**
 * The scope of one engine scan (see engine.ts): the browser contexts it opens are tracked here, so an abort can close
 * them. Outside a scope (the CLI and scanOnce) nothing is tracked and nothing changes.
 */
export interface ScanScope {
  readonly signal: AbortSignal;
  readonly contexts: Set<BrowserContext>;
}

export const scanScope = new AsyncLocalStorage<ScanScope>();

/** Records a context opened by the current scan. A context opened after its scan was aborted is closed at once. */
export function trackContext(context: BrowserContext): void {
  const scope = scanScope.getStore();
  if (scope === undefined) return;
  scope.contexts.add(context);
  if (scope.signal.aborted) void context.close().catch(() => undefined);
}

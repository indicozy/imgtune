// Process-level backstop for a run of many pages. A navigation that ends in an error is not always reported to a caller: a
// redirect that lands on a 204 aborts with ERR_ABORTED, and Playwright's HAR replay starts such a navigation on its own
// (route redirect), with no promise of ours to catch it. Node exits on an unhandled rejection, which would lose every page
// of the run. A navigation abort is left alone: the page it belongs to has its own result (a failed main document is caught
// where the page loads). Any other unhandled rejection is printed, the run goes on, and the exit code becomes 1.

let installed = false;
let internalError = false;

/** Whether a rejection is a navigation that Chromium aborted (a redirect into a 204, a cancelled document load). */
export function isNavigationAbort(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false;
  return reason.name === "NavigationAbortedError" || /\bERR_ABORTED\b/.test(reason.message);
}

/** Installs the policy once per process. Idempotent: every scan entry point may call it. */
export function installRejectionPolicy(): void {
  if (installed) return;
  installed = true;
  // The run keeps its pages, but the exit code says something went wrong, so CI does not pass over an internal error.
  // Set on exit, because the commands assign their own exit code when they finish.
  process.on("exit", () => {
    if (internalError && !process.exitCode) process.exitCode = 1;
  });
  process.on("unhandledRejection", (reason) => {
    if (isNavigationAbort(reason)) return;
    const message = reason instanceof Error ? reason.message : String(reason);
    console.error(`imgtune: internal error, unhandled promise rejection (the run goes on): ${message}`);
    internalError = true;
  });
}

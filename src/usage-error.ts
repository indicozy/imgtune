/**
 * A command-line usage error: the message says what to pass, and the CLI exits 2 (the usage code of an unknown command).
 * Other errors exit 1.
 */
export class UsageError extends Error {
  override readonly name = "UsageError";
}

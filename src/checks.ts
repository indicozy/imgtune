// The opt-in checks (--checks): the checks that later releases turned off by default. One parser for every command that
// takes the flag (scan, check, audit, run), so the names, the errors and the note live in one place.

/** A check that is off unless --checks names it. */
export type OptInCheck = "audio" | "vector";

/** The valid names, in the order the messages list them. */
export const OPT_IN_CHECKS: readonly OptInCheck[] = ["audio", "vector"];

/** The valid names as the messages print them: `audio, vector, all`. */
const VALID_NAMES = "audio, vector, all";

const NEEDS_VALUE = `--checks needs a value (valid: ${VALID_NAMES})`;

/**
 * The checks named by a --checks value: a comma list, case-insensitive, whitespace trimmed. `all` is both checks. An empty
 * value, or an empty or unknown name, is an error: the scan never runs with silently fewer checks. Throws with the message
 * the CLI prints.
 */
export function parseChecks(value: string): Set<OptInCheck> {
  if (value.trim() === "") throw new Error(NEEDS_VALUE);
  const checks = new Set<OptInCheck>();
  for (const raw of value.split(",")) {
    const name = raw.trim().toLowerCase();
    if (name === "all") {
      for (const check of OPT_IN_CHECKS) checks.add(check);
    } else if ((OPT_IN_CHECKS as readonly string[]).includes(name)) {
      checks.add(name as OptInCheck);
    } else {
      throw new Error(`--checks: unknown check "${raw.trim()}" (valid: ${VALID_NAMES})`);
    }
  }
  return checks;
}

/**
 * The value of a --checks flag at `argv[index]`: the next argument, or "" when there is none (or it is another flag), so
 * the missing value gets the same message as an empty one.
 */
export function checksValueAt(argv: string[], index: number): string {
  const value = argv[index + 1];
  return value === undefined || value.startsWith("--") ? "" : value;
}

/**
 * The one-line note for --svg-budget without the vector check (it has no effect then), or undefined. Reads the raw
 * arguments, so every command that takes --svg-budget prints it the same way.
 */
export function svgBudgetNoteOf(argv: string[]): string | undefined {
  const budget = argv.indexOf("--svg-budget");
  if (budget === -1) return undefined;
  const at = argv.indexOf("--checks");
  let checks = new Set<OptInCheck>();
  if (at !== -1) {
    try {
      checks = parseChecks(checksValueAt(argv, at));
    } catch {
      checks = new Set();
    }
  }
  if (checks.has("vector")) return undefined;
  return "--svg-budget has no effect without --checks vector (the vector trace is opt-in)";
}

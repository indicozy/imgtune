// A colour-scheme pair: a light and a dark copy of one picture, where the page shows one of them by a class rather than by a
// media query. emulateMedia cannot flip a class, so the markThemeAtStep check (remote.ts) misses these. Tailwind writes the
// pair as `dark:hidden` on the light copy and `hidden dark:block` on the dark one, and a site can put the switch on a wrapper.
// The check is conservative: it only ever removes a hidden element from the never-shown and responsive advice. A pair is a
// copy the page keeps for the other scheme, so the advice must not tell the agent to remove it.

/** The display utilities a colour-scheme variant can switch: `dark:hidden`, `light:block` and the like. */
const THEME_DISPLAY = /(^|:)(dark|light):(hidden|block|flex|inline|inline-block|inline-flex|grid|contents|table|none)$/;
/** Any colour-scheme variant on a class: `dark:bg-x`, `md:dark:hidden`. */
const THEME_VARIANT = /(^|:)(dark|light):/;
/** The display utilities a plain class can set on the element itself. */
const DISPLAY_TOKEN = /^(hidden|block|flex|inline|inline-block|inline-flex|grid|contents|table)$/;
/** A class or attribute that marks a colour-scheme root (`.dark`, `.light`, `[data-theme]`). */
const SCHEME_ROOT_TOKEN = /^(dark|light)$/;
/** The marker the observer appends to an ancestor's classes when it carries a data-theme attribute. */
export const DATA_THEME_MARKER = "data-theme";

/** How far up the page the observer looks for a switch (the element itself is depth 0). */
export const THEME_ANCESTOR_DEPTH = 4;

/**
 * Whether a hidden element belongs to a colour-scheme pair. `classes[0]` is the element's own class attribute, `classes[1..]` its
 * ancestors' (nearest first, at most THEME_ANCESTOR_DEPTH of them). Undefined or empty input is not a pair.
 *
 * A pair when: the element has a colour-scheme variant on its own classes (`dark:hidden`); or an ancestor has a colour-scheme
 * variant that switches display (`dark:hidden` on a wrapper); or an ancestor is a scheme root (`.dark`, `.light`, a data-theme
 * attribute) and the element's own classes set a display utility (a class-toggled copy under a root).
 */
export function isThemePair(classes: readonly string[] | undefined): boolean {
  if (classes === undefined || classes.length === 0) return false;
  const own = (classes[0] ?? "").split(/\s+/).filter(Boolean);
  if (own.some((t) => THEME_VARIANT.test(t))) return true;
  const ancestors = classes.slice(1, THEME_ANCESTOR_DEPTH + 1).map((c) => c.split(/\s+/).filter(Boolean));
  if (ancestors.some((tokens) => tokens.some((t) => THEME_DISPLAY.test(t)))) return true;
  const root = ancestors.some((tokens) => tokens.some((t) => SCHEME_ROOT_TOKEN.test(t) || t === DATA_THEME_MARKER));
  return root && own.some((t) => DISPLAY_TOKEN.test(t));
}

// A colour-scheme pair: a light and a dark copy of one picture, where the page shows one of them by a class rather than by a
// media query. emulateMedia cannot flip a class, so the markThemeAtStep check (remote.ts) misses these. Tailwind writes the
// pair as `dark:hidden` on the light copy and `hidden dark:block` on the dark one, and a site can put the switch on a wrapper.
// The check is conservative: it only ever removes a hidden element from the never-shown and responsive advice. A pair is a
// copy the page keeps for the other scheme, so the advice must not tell the agent to remove it.

/** The display utilities a colour-scheme variant can switch: `dark:hidden`, `light:block` and the like (the own-class pattern). */
const DISPLAY = "(hidden|block|flex|inline|inline-block|inline-flex|grid|contents|table|none)";
// A variant whose display part is a utility or any class with `hidden` in it (`light:sl-hidden` in Starlight, `dark:tw-hidden`).
const THEME_DISPLAY = new RegExp(`(^|:)(dark|light):(${DISPLAY}|[\\w-]*hidden)$`);
/**
 * A named visibility switch: `uwu-visible` shows its copy only while <html> carries the `uwu` mode class (react-dev's logo; the
 * mode is set by a script, and the scan never sets it). Only the `-visible` form: a `mobile-hidden` helper is a breakpoint twin,
 * which the advice still names.
 */
const SWITCH_TOKEN = /^[a-z][\w]*-visible$/i;
/** The display utilities a plain class can set on the element itself. */
const DISPLAY_TOKEN = /^(hidden|block|flex|inline|inline-block|inline-flex|grid|contents|table)$/;
/** A class or attribute that marks a colour-scheme root (`.dark`, `.light`, a data-theme marker). */
const SCHEME_ROOT_TOKEN = /^(dark|light)$/;
/** The marker the observer appends to a root's classes when it carries a data-theme attribute. */
export const DATA_THEME_MARKER = "data-theme";

/** How far up the page the observer looks for a display switch (the element itself is depth 0). */
export const THEME_ANCESTOR_DEPTH = 4;

const tokensOf = (classes: string | undefined): string[] => (classes ?? "").split(/\s+/).filter(Boolean);

/**
 * Whether a hidden element belongs to a colour-scheme pair. The layout is fixed by the observer (remote.ts, themeClassesOf):
 * `classes[0]` is the element, `classes[1..4]` its nearest ancestors, `classes[5]` <html> and `classes[6]` <body>.
 *
 * A pair when: the element's own classes carry a colour-scheme display variant (`dark:hidden`, `hidden dark:block`, `light:sl-hidden`;
 * not a `dark:opacity-80`), or a named visibility switch (`uwu-visible`); or a wrapper among its ancestors carries one (a switch on the
 * wrapper); or <html> or <body> is a scheme root
 * (`dark`, `light`, a data-theme marker) and the element's own classes set a display utility. A nested `section.dark` is no root.
 */
export function isThemePair(classes: readonly string[] | undefined): boolean {
  if (classes === undefined || classes.length === 0) return false;
  const switchToken = (t: string): boolean => THEME_DISPLAY.test(t) || SWITCH_TOKEN.test(t);
  const own = tokensOf(classes[0]);
  if (own.some(switchToken)) return true;
  const wrappers = classes.slice(1, THEME_ANCESTOR_DEPTH + 1);
  if (wrappers.some((c) => tokensOf(c).some(switchToken))) return true;
  const roots = classes.slice(THEME_ANCESTOR_DEPTH + 1);
  const root = roots.some((c) => tokensOf(c).some((t) => SCHEME_ROOT_TOKEN.test(t) || t === DATA_THEME_MARKER));
  return root && own.some((t) => DISPLAY_TOKEN.test(t));
}

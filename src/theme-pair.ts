// A colour-scheme pair: a light and a dark copy of one picture, where the page shows one of them by a class rather than by a
// media query. emulateMedia cannot flip a class, so the markThemeAtStep check (remote.ts) misses these. Tailwind writes the
// pair as `dark:hidden` on the light copy and `hidden dark:block` on the dark one, and a site can put the switch on a wrapper.
// The check is conservative: it only ever removes a hidden element from the never-shown and responsive advice. A pair is a
// copy the page keeps for the other scheme, so the advice must not tell the agent to remove it.

/**
 * The display values a colour-scheme variant can switch: `dark:hidden`, `light:block` and the like. A namespaced hidden is taken only
 * for the two prefixes the common frameworks write (`light:sl-hidden` in Starlight, `dark:tw-hidden` in Tailwind); `dark:overflow-hidden`
 * sets overflow, not display, and is not a pair.
 */
const DISPLAY = "(hidden|none|block|inline|inline-block|inline-flex|flex|grid|contents|table)";
const THEME_DISPLAY = new RegExp(`(^|:)(dark|light):((?:sl-|tw-)?${DISPLAY})$`);
/**
 * A named visibility switch whose mode is known: `uwu-visible` shows its copy only while <html> carries the `uwu` mode class (react-dev's
 * logo; the scan never sets it). The mode is a known colour or site mode (MODE_CLASSES), a `theme-*` class, or a class on <html> or
 * <body> of this read. `overflow-visible`, `is-visible`, `focus-visible` and the breakpoint twins `mobile-visible` are not switches.
 */
const SWITCH_TOKEN = /^([a-z][\w-]*)-visible$/i;
const MODE_CLASSES = new Set(["dark", "light", "uwu"]);
const modeOf = (token: string, rootTokens: ReadonlySet<string>): boolean => {
  const m = SWITCH_TOKEN.exec(token);
  if (m === null) return false;
  const mode = m[1].toLowerCase();
  return MODE_CLASSES.has(mode) || mode.startsWith("theme") || rootTokens.has(mode);
};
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
  const rootTokens = new Set([...tokensOf(classes[THEME_ANCESTOR_DEPTH + 1]), ...tokensOf(classes[THEME_ANCESTOR_DEPTH + 2])]);
  const switchToken = (t: string): boolean => THEME_DISPLAY.test(t) || modeOf(t, rootTokens);
  const own = tokensOf(classes[0]);
  if (own.some(switchToken)) return true;
  const wrappers = classes.slice(1, THEME_ANCESTOR_DEPTH + 1);
  if (wrappers.some((c) => tokensOf(c).some(switchToken))) return true;
  const roots = classes.slice(THEME_ANCESTOR_DEPTH + 1);
  const root = roots.some((c) => tokensOf(c).some((t) => SCHEME_ROOT_TOKEN.test(t) || t === DATA_THEME_MARKER));
  return root && own.some((t) => DISPLAY_TOKEN.test(t));
}

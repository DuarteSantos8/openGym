// What an app style is (Settings → Look & Home → Style, docs/dev/THEMES.md).
//
// A style is a set of the design tokens index.css already draws everything with (the surfaces,
// the text, the lines, the corner radii), plus, if it wants, a little CSS of its own for touches
// that tokens cannot give (a stripe on the tab bar, an edge on the cards). It never sets the
// accent: the accent stays the user's own pick on top of every style.

/** The light/dark base a style is drawn on. */
export type StyleBase = 'dark' | 'light'

/**
 * The index.css custom properties a style may set. Nothing else is written.
 *
 * `--panel` fills cards, grouped lists and rows (a gradient is fine; plain `--surface` without it).
 * The edges are box-shadows drawn on every surface of the app: `--edge` on panels, `--edge-row` on
 * a row that is its own card (as `--edge` without it), `--edge-small` on chips, round buttons,
 * tiles, fields and anything inside a panel, `--edge-sheet` on an open sheet. The last two are a
 * fine line in the style's own `--sep` when it sets none (styleCss). `--seg-on` is the chosen part of
 * a segmented control in a dark style (a neutral grey without it).
 */
export type TokenName =
  | '--bg' | '--bg-el'
  | '--surface' | '--surface-2' | '--surface-3' | '--surface-raised' | '--raised-line'
  | '--label' | '--label-2' | '--label-3' | '--label-4' | '--label-dim'
  | '--sep' | '--sep-op'
  | '--panel' | '--edge' | '--edge-row' | '--edge-small' | '--edge-sheet'
  | '--seg-on'
  | '--r-sm' | '--r' | '--r-lg' | '--r-xl' | '--r-card'

export type Tokens = Partial<Record<TokenName, string>>

export interface AppStyle {
  /** A short lowercase word: the stored value and html[data-style]. Never renamed once shipped. */
  id: string
  /** The English name, shown through t(), so it needs an entry in every locale pack. */
  name: string
  /** Always drawn on this base, whatever Settings → Theme says. Classic alone has none. */
  base: StyleBase | null
  /** The style's tokens. A style with a base sets at least --bg, --surface, --label and --label-2. */
  tokens: Tokens
  /**
   * Optional CSS for decoration only. Every selector starts with `:style`, which becomes this
   * style's own scope (`:root[data-style="id"][data-theme="base"]`), so nothing of it applies
   * under another style. Keep it to colours, borders, shadows and type: no layout changes.
   */
  deco?: string
  /**
   * Fills text sits on that no token names (a gradient the deco paints somewhere). The stops of
   * `--panel` are known already. The contrast test and the text shades (styleInks) count these in.
   */
  textOn?: string[]
  /** A CSS background for the bar at the foot of the style's picture in Settings (its tab bar). */
  swatch?: string
  /** Extra variables the deco reads (`--hz-stripe`), written with the tokens. */
  vars?: Record<string, string>
}

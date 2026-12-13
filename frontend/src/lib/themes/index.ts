// App styles (Settings → Look & Home → Style): the registry and how one is put on the page.
// How to add one: docs/dev/THEMES.md.
//
// Stored as `appStyle` in the profile, synced like the accent (a plain setting, stamped by
// sync-merge like every other one). An app from before styles never reads it and draws Classic;
// a style this version does not know (added later) is kept as it is and drawn as Classic too.
//
// How the layers stack, from the bottom:
//   1. Settings → Theme (dark, light, system) sets html[data-theme], as before.
//   2. A style with a base of its own (Midnight, Paper, ...) overrides that: html[data-theme] is the
//      style's base, and Settings shows Theme as set by the style. Classic follows Theme.
//   3. The style's tokens and deco, scoped to html[data-style="id"][data-theme="base"]. Scoped to
//      the base too, so the rest timer's flash (components/TimerFlash.jsx, which flips data-theme)
//      still blinks: for its frames the page is plain Classic of the other base.
//   4. The accent on top of any style: the user's pick, or a seasonal theme's colours while that
//      theme shows and its colours are switched on. Styles never set --acc and friends.
//   5. Seasonal decorations (html[data-season]) over everything, as they only add their own art.
import type { AppStyle, StyleBase, Tokens } from './types.ts'
import classic, { CLASSIC_DARK, CLASSIC_LIGHT } from './classic.ts'
import midnight from './midnight.ts'
import paper from './paper.ts'
import hazard from './hazard.ts'
import quest from './quest.ts'

export type { AppStyle, StyleBase, Tokens } from './types.ts'
export { CLASSIC_DARK, CLASSIC_LIGHT }

// The order Settings shows them in. A new style: one line here (docs/dev/THEMES.md).
export const STYLES: readonly AppStyle[] = [classic, midnight, paper, hazard, quest]
export const DEFAULT_STYLE = 'classic'

/** The style to draw for a profile: its pick when this version knows it, else Classic. */
export function styleOf(S: { appStyle?: unknown } | null | undefined): AppStyle {
  const id = S?.appStyle
  return (typeof id === 'string' && STYLES.find(s => s.id === id)) || classic
}

/** The base the page is drawn on: the style's own, or the one Settings → Theme resolved to. */
export function modeFor(style: AppStyle, chosen: StyleBase): StyleBase {
  return style.base || chosen
}

/** The tokens a style shows on `mode`, Classic's own values filled in (for previews and tests). */
export function tokensOf(style: AppStyle, mode: StyleBase = style.base || 'dark'): Tokens {
  return { ...(mode === 'light' ? CLASSIC_LIGHT : CLASSIC_DARK), ...style.tokens }
}

const SAFE_VALUE = /^[#(),.%\w\s-]+$/

/** The CSS a style adds to the page, or '' for Classic. */
export function styleCss(style: AppStyle): string {
  if (!style.base) return ''
  const scope = `:root[data-style="${style.id}"][data-theme="${style.base}"]`
  const decl = Object.entries({ ...style.tokens, ...style.vars })
    .filter(([k, v]) => /^--[a-z0-9-]+$/.test(k) && typeof v === 'string' && SAFE_VALUE.test(v))
    .map(([k, v]) => `${k}:${v}`).join(';')
  return `${scope}{${decl}}\n${(style.deco || '').replaceAll(':style', scope).trim()}\n`
}

const STYLE_EL = 'app-style'

/**
 * Puts a style on the page: html[data-style] and one <style> with its CSS (removed for Classic).
 * Only the chosen style's CSS is ever on the page.
 */
export function applyStyle(de: HTMLElement, style: AppStyle, doc: Document = document): void {
  if (style.base) de.dataset.style = style.id
  else delete de.dataset.style
  const css = styleCss(style)
  let el = doc.getElementById(STYLE_EL)
  if (!css) { el?.remove(); return }
  if (!el) { el = doc.createElement('style'); el.id = STYLE_EL; doc.head.appendChild(el) }
  if (el.textContent !== css) el.textContent = css
}

/** The colour of the browser's and the phone's bars for a style: its page colour. */
export function barColor(style: AppStyle, mode: StyleBase): string {
  return tokensOf(style, mode)['--bg'] || (mode === 'light' ? '#f2f2f7' : '#000000')
}

// Dark animations (Settings → Look & Home): the catalogue's exercise pictures, black lines on
// white, drawn inverted so they sit on a dark tile (index.css, html[data-media="dark"]). Stored as
// `darkMedia`: 'on' always, 'auto' while the page is dark, anything else (or nothing) off.
export type DarkMedia = 'on' | 'auto' | 'off'
export function darkMediaOf(S: { darkMedia?: unknown } | null | undefined): DarkMedia {
  const v = S?.darkMedia
  return v === 'on' || v === 'auto' ? v : 'off'
}
export function darkMediaOn(S: { darkMedia?: unknown } | null | undefined, mode: StyleBase): boolean {
  const v = darkMediaOf(S)
  return v === 'on' || (v === 'auto' && mode === 'dark')
}

/** html[data-media="dark"] while Dark animations is on for this page's base, else no attribute. */
export function applyDarkMedia(de: HTMLElement, S: { darkMedia?: unknown } | null | undefined, mode: StyleBase): void {
  if (darkMediaOn(S, mode)) de.dataset.media = 'dark'
  else delete de.dataset.media
}

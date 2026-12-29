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
import { inkOver } from '../accent.js'
import { ACCENTS } from '../format.ts'
import type { AppStyle, StyleBase, Tokens } from './types.ts'
import classic, { CLASSIC_DARK, CLASSIC_LIGHT } from './classic.ts'
import midnight from './midnight.ts'
import paper from './paper.ts'
import hazard from './hazard.ts'
import quest from './quest.ts'
import gruvbox from './gruvbox.ts'

export type { AppStyle, StyleBase, Tokens } from './types.ts'
export { CLASSIC_DARK, CLASSIC_LIGHT }

// The order Settings shows them in. A new style: one line here (docs/dev/THEMES.md).
export const STYLES: readonly AppStyle[] = [classic, midnight, paper, hazard, quest, gruvbox]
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

/** The colours text sits on in a style: `bgs` as they are, `tinted` also under a tint of the accent. */
export interface Fills { bgs: string[]; tinted: string[] }

/** A style's fills, the stops of a gradient included; null for Classic, whose shades index.css picks. */
export function fillsOf(style: AppStyle): Fills | null {
  if (!style.base) return null
  const tk = tokensOf(style)
  const hex = (v?: string): string[] => v?.match(/#[0-9a-f]{6}\b/gi) || []
  // Where a tinted button or chip lies: the page, a sheet, a panel.
  const tinted = [...new Set([tk['--bg'], tk['--bg-el'], tk['--surface'], tk['--panel'], ...(style.textOn || [])].flatMap(hex))]
  return { tinted, bgs: [...new Set([...tinted, ...hex(tk['--surface-2']), ...hex(tk['--surface-raised'])])] }
}

// Each accent as index.css paints it, [fill, text], in the light theme (the dark one is ACCENTS,
// text and fill alike), and the status colours that are written in words. Copied for the sums
// below; themes.test.js holds them to index.css.
export const LIGHT_ACCENTS: Record<string, [string, string]> = {
  brand: ['#84cc16', '#4a7a0e'], lime: ['#34c759', '#1a7f37'], sky: ['#007aff', '#0062cc'], orange: ['#ff9500', '#a85200'],
  violet: ['#af52de', '#8944ab'], pink: ['#ff2d55', '#d70036'], red: ['#ff3b30', '#d70015'], teal: ['#30b0c7', '#0071a4'], gold: ['#ffcc00', '#8f5e00'],
}
export const STATUS_INKS: Record<StyleBase, Record<string, [string, string]>> = {
  dark: {
    '--red-ink': ['#ff453a', '#ff453a'], '--danger-ink': ['#ff453a', '#ff453a'], '--orange-ink': ['#ff9f0a', '#ff9f0a'], '--gold-ink': ['#ffd60a', '#ffd60a'],
    '--teal-ink': ['#40c8e0', '#40c8e0'], '--blue-ink': ['#0a84ff', '#0a84ff'],
  },
  light: {
    '--red-ink': ['#ff3b30', '#d70015'], '--danger-ink': ['#ff3b30', '#ff3b30'], '--orange-ink': ['#ff9500', '#a85200'], '--gold-ink': ['#ffcc00', '#8f5e00'],
    '--teal-ink': ['#30b0c7', '#0e7490'], '--blue-ink': ['#007aff', '#0058c4'],
  },
}

/**
 * The accent and the status colours as text on this style's fills, 4.5:1 or better, tinted buttons
 * included: only the ones index.css's own shade does not manage. A style never picks these itself.
 */
export function styleInks(style: AppStyle): { accents: Record<string, string>; status: Record<string, string> } {
  const fills = fillsOf(style), mode = style.base
  const accents: Record<string, string> = {}, status: Record<string, string> = {}
  if (!fills || !mode) return { accents, status }
  for (const [k, hex] of Object.entries(ACCENTS)) {
    const [fill, ink] = mode === 'light' ? LIGHT_ACCENTS[k]! : [hex, hex]
    const c = inkOver(ink, mode, { ...fills, fill })
    if (c !== ink) accents[k] = c
  }
  for (const [k, [fill, ink]] of Object.entries(STATUS_INKS[mode])) {
    const c = inkOver(ink, mode, { ...fills, fill })
    if (c !== ink) status[k] = c
  }
  return { accents, status }
}

// What every style gets unless it says otherwise: a fine line on small things and round an open
// sheet, and rows that let the panel under them show (a gradient has no flat patches then).
const BASE_VARS = { '--edge-small': 'inset 0 0 0 1px var(--sep-op)', '--edge-sheet': '0 0 0 1px var(--sep)', '--row-fill': 'transparent' }

const SAFE_VALUE = /^[#(),.%\w\s-]+$/

/** The CSS a style adds to the page, or '' for Classic. */
export function styleCss(style: AppStyle): string {
  if (!style.base) return ''
  const scope = `:root[data-style="${style.id}"][data-theme="${style.base}"]`
  const inks = styleInks(style)
  const decl = Object.entries({ ...BASE_VARS, ...style.tokens, ...style.vars, ...inks.status })
    .filter(([k, v]) => /^--[a-z0-9-]+$/.test(k) && typeof v === 'string' && SAFE_VALUE.test(v))
    .map(([k, v]) => `${k}:${v}`).join(';')
  const accents = Object.entries(inks.accents).map(([k, c]) => `${scope}[data-accent="${k}"]{--acc-ink:${c}}\n`).join('')
  return `${scope}{${decl}}\n${accents}${(style.deco || '').replaceAll(':style', scope).trim()}\n`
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

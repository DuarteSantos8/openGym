// The accent colour: one of the presets (lib/format.js ACCENTS) or a colour of the user's own.
//
// Stored as two synced settings: `accent` names the choice ('lime', 'sky', … or 'custom') and
// `accentCustom` keeps the user's own colour as '#rrggbb', also while a preset is picked, so
// going back to it brings the same colour back. An app from before this knows no 'custom' and
// draws its default green (App.jsx falls back on any key it does not know), and leaves
// `accentCustom` alone like any other key it does not read.
//
// Nothing here trusts the stored value: it comes from other devices, backups and the server, and
// the colour ends up in CSS custom properties and in the Android notification. Only a plain
// six-digit hex gets that far; anything else is the default accent.
//
// A preset has a dark and a light shade of its own (index.css). The user's colour is one colour,
// so for each theme it is checked against that theme's backgrounds and, when it would vanish into
// them (navy on black, pale yellow on white), made lighter or darker just far enough to be read.
// A grey goes further, so it never looks like a switched-off button (THEMES below, accent.test.js).
import { ACCENTS, ACCENT_INK } from './format.ts'

// Two defaults since 1.4.5, when the app took on the logo's green:
// - NEW_ACCENT is what a profile started from nothing on a device wears (useStore freshState and
//   restartedState, the demo). It is written into that copy, so it travels with it like a pick.
// - DEFAULT_ACCENT is what every other copy draws when it carries no usable choice: one saved
//   before accents existed, a server document, a backup, another profile, junk. Every loaded copy
//   is laid over useStore's DEF, whose accent is this, so a profile that never picked one keeps the
//   iOS green it always had and nothing changes under anyone on an update (accent.migration.test.js).
//   An older app reading 'brand' does not know it and draws its own default, this same green.
export const NEW_ACCENT = 'brand'
export const DEFAULT_ACCENT = 'lime'
export const CUSTOM = 'custom'

const HEX = /^#[0-9a-f]{6}$/i
// What a stored `accent` may be at all: a short lowercase word. One this version does not know
// (a preset added later) is kept as it is and drawn as the default until the app learns it.
const KEY = /^[a-z][a-z0-9-]{0,23}$/

/** '#rrggbb' in lowercase, or null for anything else ('#abc', 'red', 'url(…)', a number). */
export function cleanHex(v) {
  return typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : null
}

/**
 * A copy's accent fields made safe, in place: a malformed `accentCustom` is dropped and an
 * `accent` that is not even a word goes back to the default. Returns the copy.
 */
export function sanitizeAccent(s) {
  if (!s || typeof s !== 'object') return s
  if ('accentCustom' in s) {
    const hex = cleanHex(s.accentCustom)
    if (hex) s.accentCustom = hex; else delete s.accentCustom
  }
  if ('accent' in s && !(typeof s.accent === 'string' && KEY.test(s.accent))) s.accent = DEFAULT_ACCENT
  return s
}

/** The choice to draw: a known preset key, 'custom' with a usable colour, or the default. */
export function accentKey(S) {
  const k = S?.accent
  if (typeof k === 'string' && Object.hasOwn(ACCENTS, k)) return k
  if (k === CUSTOM && cleanHex(S?.accentCustom)) return CUSTOM
  return DEFAULT_ACCENT
}

/**
 * The value the rest of the app passes around (the rest alert, the native countdown): a preset
 * key, or the user's colour itself as '#rrggbb'.
 */
export function accentValue(S) {
  const k = accentKey(S)
  return k === CUSTOM ? cleanHex(S.accentCustom) : k
}

// --- colour maths (sRGB, WCAG 2 relative luminance) ---
const rgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
const toHex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')
const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }

export function luminance(hex) {
  const [r, g, b] = rgb(hex)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio of two '#rrggbb' colours, 1 to 21. */
export function contrast(a, b) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** `hex` moved `t` (0–1) of the way to `to`. */
export function mix(hex, to, t) {
  const a = rgb(hex), b = rgb(to)
  return toHex(a.map((v, i) => v + (b[i] - v) * t))
}

/** Black or white, whichever reads better on `hex` (black on a tie). */
export function inkOn(hex) {
  return contrast(hex, '#000000') >= contrast(hex, '#ffffff') ? '#000000' : '#ffffff'
}

// Each theme's page and card fill (index.css --bg / --surface), how far the user's colour has to
// stand out from the weaker of the two, and the theme's secondary label (index.css --label-2,
// laid over each fill). 3:1 is the WCAG bar for large text and controls: in dark mode the bluest
// presets sit at 4.7:1 on a card and stay untouched; in light mode a pastel or a bright yellow
// turns a darker shade of itself, so accent-coloured links and labels stay readable. The presets
// are not run through this: they keep their own index.css shades.
//
// A grey has no hue to keep, so lightening or darkening it only gives another grey, and one near
// --label-2 makes every button look switched off. A grey goes further: to text contrast (4.5:1)
// on the theme, and at least 2:1 away from --label-2.
export const THEMES = {
  dark: { bgs: ['#000000', '#1c1c1e'], min: 3, toward: '#ffffff', label2: ['#8d8d93', '#98989f'] },
  light: { bgs: ['#f2f2f7', '#ffffff'], min: 3, toward: '#000000', label2: ['#85858b', '#8a8a8e'] },
}
// Below this HSL saturation a colour counts as a grey (white, black, #808080, near-whites).
export const GREY_SAT = 0.25
export const GREY_TEXT = 4.5
export const GREY_GAP = 2

const worst = (hex, bgs) => Math.min(...bgs.map(b => contrast(hex, b)))

// HSL, for moving a colour's lightness without washing it out: mixing navy with white gives a
// greyish lilac, raising its lightness gives a clear blue (and a pale yellow turns gold, not khaki).
function toHsl(hex) {
  const [r, g, b] = rgb(hex).map(v => v / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function fromHsl([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return toHex([r, g, b].map(v => (v + m) * 255))
}

/** Whether `hex` is a grey for readableIn (see GREY_SAT). */
export const isGrey = hex => toHsl(hex)[1] < GREY_SAT

/**
 * `hex` as drawn in `theme`: unchanged when it already stands out enough, otherwise made lighter
 * (dark theme) or darker (light theme) in small steps of HSL lightness until it does, hue and
 * saturation kept. A grey has to clear the stricter grey bar (THEMES above).
 */
export function readableIn(hex, theme, min) {
  const th = THEMES[theme] || THEMES.dark
  const grey = isGrey(hex)
  const bar = min || th.min
  const ok = c => grey
    ? worst(c, th.bgs) >= Math.max(GREY_TEXT, bar) && worst(c, th.label2) >= GREY_GAP
    : worst(c, th.bgs) >= bar
  if (ok(hex)) return hex
  const [h, s, l] = toHsl(hex)
  const up = th.toward === '#ffffff'
  const hue = h < 0 ? h + 360 : h
  // A yellow darkened at its own hue turns olive; drifting it a little towards orange on the way
  // down gives the gold a light theme uses for yellow (#ffff00 ends as a dark gold, not khaki).
  const yellow = !up && hue >= 48 && hue <= 72
  for (let i = 1; i <= 50; i++) {
    const c = fromHsl([yellow ? Math.max(42, hue - i * 1.5) : hue, s, up ? Math.min(1, l + i * 0.02) : Math.max(0, l - i * 0.02)])
    if (ok(c)) return c
  }
  return th.toward
}

// The accent as words (links, Add set, the progression line, a focus ring) is 13-17 px text, so it
// needs the text bar, 4.5:1, where a fill or an icon gets by on 3:1. The presets carry a hand-picked
// --acc-ink per theme (index.css); the user's own colour gets the same: its readable shade, taken
// on in the same direction until it reaches 4.5:1 on both the page and a card (redesign 1.4.5, P12).
export const INK_TEXT = 4.5
/** The text shade of the user's colour in `theme`: 4.5:1 or better on that theme's page and card. */
export const inkIn = (hex, theme) => readableIn(readableIn(hex, theme), theme, INK_TEXT)

// --- text on an app style's fills (lib/themes) ---
// The shades above are picked for Classic's page and card. A style brings fills of its own, and an
// accent that reads on #1c1c1e may not on a blue panel, least of all on its own tint (.btn.tinted,
// 16 % of the accent over the fill). So for a style the text shade is worked out from its fills.
export const TINT = 0.16
/** The lowest contrast of `ink` on any of `bgs`, and on a tint of `fill` over any of `tinted`. */
export const inkContrast = (ink, { fill, bgs, tinted }) =>
  Math.min(...bgs.map(b => contrast(ink, b)), ...tinted.map(b => contrast(ink, mix(b, fill, TINT))))
/**
 * `ink` made lighter (dark `theme`) or darker (light) in its own hue until it holds 4.5:1 on all of
 * them; unchanged when it already does.
 */
export function inkOver(ink, theme, on) {
  if (inkContrast(ink, on) >= INK_TEXT) return ink
  const up = theme !== 'light'
  const [h, s, l] = toHsl(ink)
  for (let i = 1; i <= 100; i++) {
    const c = fromHsl([h < 0 ? h + 360 : h, s, up ? Math.min(1, l + i * 0.01) : Math.max(0, l - i * 0.01)])
    if (inkContrast(c, on) >= INK_TEXT) return c
  }
  return up ? '#ffffff' : '#000000'
}

/** Whether `hex` is drawn differently from itself in `theme` (Settings says so). */
export const adjustedIn = (hex, theme) => readableIn(hex, theme) !== hex

/**
 * The text colour for a button that is `acc` at rest and `acc2` while pressed: the one that reads
 * better on `acc` (inkOn), unless it drops under 3:1 (large text) on the pressed shade and the
 * other one holds up better across both. Over the whole sRGB cube that keeps at least 3:1 pressed
 * and about 4.35:1 at rest (accent.test.js).
 */
export function inkOnBoth(acc, acc2) {
  const ink = inkOn(acc)
  if (contrast(acc2, ink) >= 3) return ink
  const other = ink === '#000000' ? '#ffffff' : '#000000'
  const score = k => Math.min(contrast(acc, k), contrast(acc2, k))
  return score(other) > score(ink) ? other : ink
}

// A switch knob is white. On an accent nearly as light (white, pale yellow in dark mode) it would
// vanish into the track, so it gets a hairline ring there (index.css .sw.on .knob).
const KNOB_RING = 'rgba(0,0,0,.28)'

/**
 * The CSS custom properties for the user's colour in `theme`, the same set a preset defines in
 * index.css: the accent, its pressed shade, the text on it, the accent as text (4.5:1, inkIn) and
 * the switch knob's ring. The soft
 * and line tints are mixed from --acc in index.css and follow on their own. `fills` are an app
 * style's ({ bgs, tinted }, lib/themes fillsOf), so the text reads on those too. null for anything
 * but a valid hex.
 */
export function customAccentVars(hex, theme, fills = null) {
  const c = cleanHex(hex)
  if (!c) return null
  const acc = readableIn(c, theme)
  const ink = inkIn(acc, theme)
  const acc2 = mix(acc, '#000000', 0.25)
  return {
    '--acc': acc, '--acc-2': acc2, '--on-acc': inkOnBoth(acc, acc2), '--acc-ink': fills ? inkOver(ink, theme, { ...fills, fill: acc }) : ink,
    '--knob-ring': contrast('#ffffff', acc) < 1.5 ? KNOB_RING : 'transparent',
  }
}

/** The colour and its text colour for a preset key or a '#rrggbb' value (native notification). */
export function accentPair(v) {
  const hex = cleanHex(v)
  if (hex) return { accent: hex, ink: inkOn(hex) }
  const k = typeof v === 'string' && Object.hasOwn(ACCENTS, v) ? v : DEFAULT_ACCENT
  return { accent: ACCENTS[k], ink: ACCENT_INK[k] }
}

const CUSTOM_VARS = ['--acc', '--acc-2', '--on-acc', '--acc-ink', '--knob-ring']

/**
 * Puts the accent on the page root: a preset by `data-accent` (index.css does the rest), the
 * user's colour as inline custom properties for the resolved `theme`. `value` is accentValue's,
 * `fills` the app style's (a preset's text shade comes with the style's own CSS, lib/themes).
 */
export function applyAccent(el, value, theme, fills = null) {
  const vars = customAccentVars(value, theme, fills)
  if (vars) {
    el.dataset.accent = CUSTOM
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v)
  } else {
    el.dataset.accent = typeof value === 'string' && Object.hasOwn(ACCENTS, value) ? value : DEFAULT_ACCENT
    for (const k of CUSTOM_VARS) el.style.removeProperty(k)
  }
  applyTintFallback(el, vars?.['--acc'])
}

// Safari before 16.2 (the iOS app goes back to 15.5) has no color-mix(), so index.css's two accent
// tints, --acc-soft and --acc-line, fall back to grey there (its @supports block). Here they get
// the accent itself at the same strengths, as plain rgba. Everywhere else nothing is set.
const TINTS = [['--acc-soft', 0.16], ['--acc-line', 0.38]]
export function lacksColorMix() {
  try {
    return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', 'color-mix(in srgb, red 50%, blue)')
  } catch { return false }
}
export function applyTintFallback(el, acc, lacks = lacksColorMix()) {
  for (const [k] of TINTS) el.style.removeProperty(k)
  if (!lacks) return
  // A preset's accent is a token that depends on the theme: read what it came to.
  const hex = cleanHex(acc ?? (typeof getComputedStyle === 'function' ? getComputedStyle(el).getPropertyValue('--acc') : ''))
  if (!hex) return
  const n = parseInt(hex.slice(1), 16)
  for (const [k, a] of TINTS) el.style.setProperty(k, `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`)
}

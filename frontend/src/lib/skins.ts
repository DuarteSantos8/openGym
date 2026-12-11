// Skins (shown to people as "Theme", see docs/dev/THEMES.md): a flag-coloured glow, an accent and
// week-dot colours, kept as data. `S.theme` is light/dark, so the stored setting is `S.skin`.
// skins.test.ts holds the contrast checks every value below has to pass.
export type Skin = {
  name: string // English locale key
  flag: { dark: string[]; light: string[] } // stripes in order, '#rrggbb' or 'rgba(r,g,b,a)'
  alpha: { dark: number; light: number } // glow strength
  series: { dark: string[]; light: string[] } // week-dot colours, readable on a card
  accent: string
  chip?: string[] // the Settings chip, where the glow's stripes are not the flag's own
}

// Source of the --label-2 / --label-dim values under :root[data-skin] in index.css; keep the two together.
// Secondary text under a skin: the default --label-2 has no room left over a glow at the tested strengths.
export const SKIN_LABEL2 = { dark: 'rgba(235,235,245,.86)', light: 'rgba(60,60,67,.92)' }

const PRIDE = ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2']

export const SKINS: Record<string, Skin> = {
  pride: {
    name: 'Pride',
    flag: { dark: PRIDE, light: PRIDE },
    alpha: { dark: 0.42, light: 0.4 },
    series: { dark: PRIDE, light: ['#e5271f', '#c96a04', '#a08400', '#1a8a38', '#0a6fe0', '#9333ea'] },
    accent: '#bf5af2',
  },
  trans: {
    name: 'Trans pride',
    // A full white stripe at the spec's .58 fails 4.5:1 even for white text, so it is softened and the strength is .48.
    flag: { dark: ['#5bcefa', '#f5a9b8', 'rgba(255,255,255,.75)', '#f5a9b8', '#5bcefa'], light: ['#38bdf8', '#f472b6', '#ffffff', '#f472b6', '#38bdf8'] },
    alpha: { dark: 0.48, light: 0.5 },
    series: { dark: ['#5bcefa', '#f5a9b8', '#ffffff', '#f5a9b8', '#5bcefa'], light: ['#0284c7', '#ec4899', '#85858b', '#ec4899', '#0284c7'] },
    accent: '#5bcefa',
  },
  unity: {
    name: 'Black unity',
    // Black vanishes on the dark page, so dark draws it as grey and the dots skip it.
    flag: { dark: ['#e31b23', '#4a4a4e', '#00a651'], light: ['#e31b23', '#e31b23', 'rgba(0,0,0,.6)', '#00a651', '#00a651'] },
    alpha: { dark: 0.42, light: 0.38 },
    series: { dark: ['#e31b23', '#00a651'], light: ['#e31b23', '#008f44'] },
    chip: ['#e31b23', '#000000', '#00a651'],
    accent: '#30d158',
  },
}

/** The stored skin if this version knows it, else null (junk never reaches the page). */
export function skinKey(S: unknown): string | null {
  const k = (S as { skin?: unknown } | null | undefined)?.skin
  return typeof k === 'string' && Object.hasOwn(SKINS, k) ? k : null
}

export function skinAccent(S: unknown): string | null {
  const k = skinKey(S)
  return k ? (SKINS[k]?.accent ?? null) : null
}

/** CSS custom properties for the glow and the week dots; a short series list repeats. */
export function skinVars(key: string, mode: 'dark' | 'light'): Record<string, string> {
  const s = Object.hasOwn(SKINS, key) ? SKINS[key] : undefined
  if (!s) return {}
  const series = s.series[mode]
  const v: Record<string, string> = { '--flag-stops': s.flag[mode].join(','), '--glow-a': String(s.alpha[mode]) }
  for (let i = 0; i < 7; i++) v[`--series-${i + 1}`] = series[i % series.length] ?? ''
  return v
}

/** Draws a skin on an element (the page root): data-skin plus the inline properties, or clears every one it can set. */
export function applySkin(el: HTMLElement, key: string | null, mode: 'dark' | 'light'): void {
  const vars = key ? skinVars(key, mode) : {}
  for (const name of Object.keys(skinVars('pride', 'dark'))) {
    if (name in vars) el.style.setProperty(name, vars[name] ?? '')
    else el.style.removeProperty(name)
  }
  if (key && Object.keys(vars).length) el.dataset.skin = key
  else delete el.dataset.skin
}

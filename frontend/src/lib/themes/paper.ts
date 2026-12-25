import type { AppStyle } from './types.ts'

// Paper: a warm light style, like a notebook page in daylight. Soft greige page, off-white cards,
// brown-black ink instead of pure black, and lines the colour of pencil.
const paper: AppStyle = {
  id: 'paper',
  name: 'Paper',
  base: 'light',
  tokens: {
    '--bg': '#f4f2ed',
    '--bg-el': '#f8f6f2',
    '--surface': '#fcfbf8',
    '--surface-2': '#ebe7de',
    '--surface-3': '#e0dbcf',
    '--surface-raised': '#fffefb',
    '--raised-line': 'rgba(74,60,40,.14)',
    '--label': '#211c16',
    '--label-2': 'rgba(56,45,31,.78)',
    '--label-3': 'rgba(56,45,31,.34)',
    '--label-4': 'rgba(56,45,31,.17)',
    '--label-dim': 'rgba(56,45,31,.78)',
    '--sep': 'rgba(74,60,40,.26)',
    '--sep-op': 'rgba(74,60,40,.18)',
    '--edge': '0 1px 0 rgba(74,60,40,.10),0 0 0 .5px rgba(74,60,40,.10)',
    '--edge-small': '0 0 0 .5px rgba(74,60,40,.14)',
  },
  deco: `
:style #tabbar{background:#f8f6f2;background:color-mix(in srgb,var(--bg-el) 94%,transparent)}
`,
}
export default paper

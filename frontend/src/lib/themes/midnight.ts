import type { AppStyle } from './types.ts'

// Midnight: true black for OLED screens, and the most contrast of any style. Text is full white
// and the second voice is firmer than Classic's; cards, rows, chips and sheets lose their
// grey fill and keep only a fine edge, so on an OLED panel almost every pixel stays off.
const midnight: AppStyle = {
  id: 'midnight',
  name: 'Midnight',
  base: 'dark',
  tokens: {
    '--bg': '#000000',
    '--bg-el': '#000000',
    '--surface': '#000000',
    '--surface-2': '#17171a',
    '--surface-3': '#2a2a2e',
    '--surface-raised': '#111113',
    '--raised-line': 'rgba(255,255,255,.22)',
    '--label': '#ffffff',
    '--label-2': 'rgba(255,255,255,.78)',
    '--label-3': 'rgba(255,255,255,.50)',
    '--label-4': 'rgba(255,255,255,.30)',
    '--label-dim': 'rgba(255,255,255,.74)',
    '--sep': 'rgba(255,255,255,.26)',
    '--sep-op': 'rgba(255,255,255,.20)',
    '--edge': 'inset 0 0 0 1px rgba(255,255,255,.18)',
    '--edge-small': 'inset 0 0 0 1px rgba(255,255,255,.18)',
    '--edge-sheet': '0 0 0 1px rgba(255,255,255,.28)',
  },
  deco: `
:style #tabbar{background:#000;-webkit-backdrop-filter:none;backdrop-filter:none;border-top-color:rgba(255,255,255,.22)}
`,
}
export default midnight

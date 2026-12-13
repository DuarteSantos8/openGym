import type { AppStyle } from './types.ts'

// Hazard: a control-room screen at night. Violet-black panels with thin violet edges, square-ish
// corners, monospaced section labels, and a yellow-green warning stripe along the tab bar. The
// stripe and the edges are the deco; the accent is still yours (acid green suits it best).
const hazard: AppStyle = {
  id: 'hazard',
  name: 'Hazard',
  base: 'dark',
  tokens: {
    '--bg': '#0b0812',
    '--bg-el': '#110c1b',
    '--surface': '#171021',
    '--surface-2': '#241a34',
    '--surface-3': '#332548',
    '--surface-raised': '#221832',
    '--raised-line': 'rgba(190,150,255,.30)',
    '--label': '#f4f0fb',
    '--label-2': 'rgba(228,218,246,.72)',
    '--label-3': 'rgba(228,218,246,.40)',
    '--label-4': 'rgba(228,218,246,.20)',
    '--label-dim': 'rgba(228,218,246,.68)',
    '--sep': 'rgba(165,125,235,.40)',
    '--sep-op': 'rgba(165,125,235,.26)',
    '--r-sm': '3px',
    '--r': '5px',
    '--r-lg': '7px',
    '--r-xl': '10px',
    '--r-card': '6px',
  },
  swatch: 'repeating-linear-gradient(-45deg,#c8f53c 0 5px,#110c1b 5px 10px)',
  vars: { '--hz-stripe': '#c8f53c', '--hz-edge': 'rgba(165,125,235,.38)' },
  deco: `
:style :is(.card,.sect-b,.fold-h){box-shadow:inset 0 0 0 1px var(--hz-edge)}
:style :is(.card h2,h4.sec){font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-caption);text-transform:uppercase;letter-spacing:.08em}
:style .hdr h1{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:-.04em}
:style #tabbar{border-top:0}
:style #tabbar::before{content:'';position:absolute;inset-inline:0;top:0;height:3px;pointer-events:none;
  background:repeating-linear-gradient(-45deg,var(--hz-stripe) 0 7px,transparent 7px 14px)}
`,
}
export default hazard

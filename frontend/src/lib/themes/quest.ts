import type { AppStyle } from './types.ts'

// Quest: the menu windows of an old console RPG. Deep blue panels that fade down to navy, framed
// by a light double border, on a night-sky page. White text with a hard little shadow, like a
// pixel font that has grown up.
const TOP = '#1b2880', BOTTOM = '#0f1859'
const quest: AppStyle = {
  id: 'quest',
  name: 'Quest',
  base: 'dark',
  tokens: {
    '--bg': '#060a22',
    '--bg-el': '#0a1032',
    '--surface': '#16216f',
    '--surface-2': '#24319a',
    '--surface-3': '#3241b0',
    '--surface-raised': '#1b2780',
    '--raised-line': 'rgba(228,233,255,.60)',
    '--label': '#f5f7ff',
    '--label-2': 'rgba(222,228,255,.80)',
    '--label-3': 'rgba(222,228,255,.46)',
    '--label-4': 'rgba(222,228,255,.24)',
    '--label-dim': 'rgba(222,228,255,.76)',
    '--sep': 'rgba(200,212,255,.34)',
    '--sep-op': 'rgba(200,212,255,.24)',
    // The windows: one gradient and one double frame, on every panel and row alike.
    '--panel': `linear-gradient(180deg,${TOP},${BOTTOM})`,
    '--edge': 'inset 0 0 0 2px #e4e9ff,inset 0 0 0 4px #070b2a',
    '--seg-on': '#4353c4',
    '--edge-sheet': '0 0 0 2px #e4e9ff',
    '--r-card': '10px',
    '--r-lg': '12px',
  },
  swatch: `linear-gradient(180deg,${TOP},${BOTTOM})`,
  vars: { '--qs-top': TOP, '--qs-bottom': BOTTOM, '--qs-frame': '#e4e9ff' },
  deco: `
:style :is(.card-head-title,.hdr h1,.sp-title,.lrow-t){text-shadow:0 1px 0 rgba(0,0,0,.55)}
:style .focus-card{background:var(--panel);box-shadow:var(--edge)}
:style #tabbar{background:linear-gradient(180deg,var(--qs-top),var(--qs-bottom));border-top:2px solid var(--qs-frame)}
`,
}
export default quest

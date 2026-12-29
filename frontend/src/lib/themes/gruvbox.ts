import type { AppStyle } from './types.ts'

// Gruvbox: Designed as a bright theme with pastel 'retro groove' colors and light/dark mode
// switching in the way of solarized.
// Original author: https://github.com/morhetz/gruvbox
const gruvbox: AppStyle = {
  id: 'gruvbox',
  name: 'Gruvbox',
  base: 'dark',
  tokens: {
    '--bg': '#1d2021', '--bg-el': '#282828',
    '--surface': '#282828', '--surface-2': '#32302f', '--surface-3': '#3c3836',
    '--surface-raised': '#3c3836', '--raised-line': 'rgba(235,219,178,.14)',
    '--label': '#fbf1c7', '--label-2': 'rgba(235,219,178,.80)', '--label-3': 'rgba(235,219,178,.40)',
    '--label-4': 'rgba(235,219,178,.22)', '--label-dim': 'rgba(235,219,178,.76)',
    '--sep': 'rgba(168,153,132,.38)', '--sep-op': 'rgba(168,153,132,.24)',
    '--panel': '#282828',
    '--edge': '0 0 0 1px #504945',
    '--edge-small': '0 0 0 1px #504945',
    '--edge-sheet': '0 0 0 1px #665c54',
    '--seg-on': '#504945',
  },
  deco: `:style #tabbar{border-top:2px solid #98971a}
  // Gruvbox colors for animations (Maybe i should remove this)
		 :style[data-media="dark"] .exmedia.cat,
		 :style[data-media="dark"] .thumb.cat{filtet:invert(1) hue-rotate(180deg) contrast(.71) brightness(.88) sepia(.65)}`,
}
export default gruvbox

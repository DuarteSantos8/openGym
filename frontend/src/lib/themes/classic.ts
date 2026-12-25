import type { AppStyle, Tokens } from './types.ts'

// The app as it always looked: index.css draws it, so this style writes nothing and follows
// Settings → Theme (dark, light or the system's). The token values below are index.css's own,
// copied for the preview swatch in Settings and for the contrast test, which keeps them honest.
export const CLASSIC_DARK: Tokens = {
  '--bg': '#000000', '--surface': '#1c1c1e', '--surface-2': '#2c2c2e',
  '--label': '#ffffff', '--label-2': 'rgba(235,235,245,.60)', '--label-dim': 'rgba(235,235,245,.55)',
}
export const CLASSIC_LIGHT: Tokens = {
  '--bg': '#f2f2f7', '--surface': '#ffffff', '--surface-2': '#ececef',
  '--label': '#000000', '--label-2': 'rgba(60,60,67,.75)', '--label-dim': 'rgba(60,60,67,.75)',
}

const classic: AppStyle = { id: 'classic', name: 'Classic', base: null, tokens: {} }
export default classic

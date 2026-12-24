// Settings → Look & Home → Look: Ironvane's four looks (Blocks: flat colour blocks, kinetic/blocks.css), on top of the theme (dark/light) and the
// accent. Glass is the default: clear panels over the dumbbell's hexagon, and iron that fills
// with light as you lift and drains as you rest. Bold: tighter corners, Space Grotesk for page titles (upper case) and the
// numbers you log. Refined is the softer look the app had before. The choice syncs like the theme;
// a profile that never picked one is Glass. App.jsx puts it on the page root as data-look, and
// index.css does the rest (`:root[data-look="bold"]`).
export const LOOKS = ['glass', 'bold', 'refined', 'blocks']
export const DEFAULT_LOOK = 'glass'
export const lookOf = S => (LOOKS.includes(S?.look) ? S.look : DEFAULT_LOOK)

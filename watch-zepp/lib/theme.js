// openGym AMOLED palette and Zepp OS capsule states.
export const C = {
  bg: 0x000000,
  // The brand's green (#a3e635) and its pressed shade; it is light, so what sits on it is the
  // brand's near-black, 12.8:1 (ui-ux-pro-max color-contrast).
  lime: 0xa3e635,
  limePress: 0x7aad28,
  onLime: 0x0c0e12,
  tile: 0x1c1c1e,
  tileHi: 0x3c3c40,
  tileActive: 0x28331a,
  text: 0xffffff,
  quiet: 0xa1a1a6,
  warm: 0xff9f0a,
  red: 0xff7168,
  warningText: 0xffd9d6,
  warning: 0x421d20,
  warningPress: 0x672c31,
  warningArmed: 0x812e35,
  warningArmedPress: 0xa13b43,
  track: 0x222b14,
  // The logo, never the accent (gym-app/assets/logo): the mark and "Gym" in brand green, "open"
  // in the lockup's light ink. The accent above is the UI's (the same green today); the logo stays the brand's.
  brand: 0xa3e635,
  brandInk: 0xeef1f6,
}

// Type sizes in design pixels at the round and square benchmarks.
export const T = { hero: 108, number: 64, title: 32, body: 28, label: 24 }

export const TAP = 64
export const GAP = 12
export const INSET = 22

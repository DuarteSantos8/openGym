import { memo } from 'react'

// openGym icon set — hand-drawn on a 24×24 grid, stroke-based, single weight.
//
// Everything is one <svg> primitive with `currentColor`, so an icon inherits the
// text colour and optical size of whatever it sits in. No emoji anywhere in the
// chrome: emoji render differently on every platform, sit on their own baseline
// and can't take a theme colour, which is what made the old UI feel assembled
// rather than designed.
//
// Conventions, so a new icon never looks foreign next to an old one:
//   · 24×24 viewBox, live area 3…21 — 3px of optical padding all round
//   · strokes only (no fills) except where a shape reads better solid (star.fill)
//   · round caps + round joins, stroke width from --icon-stroke (1.7 default)
//   · geometry snapped to .5 so it lands on pixel edges at 24px

const P = {
  /* ---- navigation ---- */
  house: <path d="M3.5 10.7 12 3.8l8.5 6.9M5.9 9.4V19a1.4 1.4 0 0 0 1.4 1.4h9.4A1.4 1.4 0 0 0 18.1 19V9.4" />,
  calendar: <><rect x="3.4" y="5.2" width="17.2" height="15.4" rx="3.2" /><path d="M8.2 3.4v3.4M15.8 3.4v3.4M3.4 10.2h17.2" /></>,
  chart: <path d="M4.5 20.2V13M9.5 20.2V6.4M14.5 20.2v-5.1M19.5 20.2V9.6" />,
  magnifier: <><circle cx="11" cy="11" r="7" /><path d="m20.5 20.5-4.4-4.4" /></>,
  // A real cog outline (8 teeth, generated on a circle) — an earlier version drew
  // radial rays and was indistinguishable from `sun` at tab-bar size.
  gear: <><path d="M20.48 10.59 20.48 13.41 18.58 13.72 17.87 15.43 19 17 17 19 15.43 17.87 13.72 18.58 13.41 20.48 10.59 20.48 10.28 18.58 8.57 17.87 7 19 5 17 6.13 15.43 5.42 13.72 3.52 13.41 3.52 10.59 5.42 10.28 6.13 8.57 5 7 7 5 8.57 6.13 10.28 5.42 10.59 3.52 13.41 3.52 13.72 5.42 15.43 6.13 17 5 19 7 17.87 8.57 18.58 10.28Z" /><circle cx="12" cy="12" r="3.1" /></>,

  /* ---- training ---- */
  dumbbell: <><rect x="5.9" y="7.9" width="3.2" height="8.2" rx="1.3" /><rect x="14.9" y="7.9" width="3.2" height="8.2" rx="1.3" /><path d="M9.1 12h5.8M3.6 9.9v4.2M20.4 9.9v4.2" /></>,
  barbell: <path d="M2.9 12h18.2M7.4 7.4v9.2M9.8 9.3v5.4M16.6 7.4v9.2M14.2 9.3v5.4" />,
  figureRun: <><circle cx="14.2" cy="4.9" r="1.9" /><path d="M13.4 9.1 9.6 11.4l1.7 3.3-2.4 5.4M13.4 9.1l3.4 1.5 1.4 3.4M11.3 14.7l4.3.9 1.5 4.5M9.6 11.4 6 10.2" /></>,
  figureStrength: <><circle cx="12" cy="5.2" r="2" /><path d="M12 8.4v5.6M12 14 9.2 20.5M12 14l2.8 6.5M8 10.6h8M5.4 9.1v3M18.6 9.1v3" /></>,
  scale: <><rect x="3.4" y="4.4" width="17.2" height="16.2" rx="3.4" /><path d="M8.3 9.2a3.9 3.9 0 0 1 7.4 0" /><path d="M12 9.2v2.5M8.9 16.2h6.2" /></>,
  flame: <path d="M12 20.4c3.2 0 5.4-2.1 5.4-5.1 0-3.9-3.4-5.6-2.6-9.8-2.5.8-4 2.9-4 5.1 0 1-.5 1.6-1.2 1.6-.8 0-1.2-.7-1.2-1.8-1.1 1.2-1.8 2.9-1.8 4.9 0 3 2.2 5.1 5.4 5.1Z" />,
  // a streak freeze (lib/streak.js): a week off that did not break the streak
  snowflake: <path d="M12 3.4v17.2M4.6 7.7l14.8 8.6M4.6 16.3l14.8-8.6M9.8 4.8 12 6.6l2.2-1.8M9.8 19.2l2.2-1.8 2.2 1.8M4.2 10.5l2.7-.9-.5-2.8M19.8 13.5l-2.7.9.5 2.8M4.2 13.5l2.7.9-.5 2.8M19.8 10.5l-2.7-.9.5-2.8" />,
  timer: <><circle cx="12" cy="13.4" r="7.2" /><path d="M12 9.6v3.8h2.8M9.6 3.4h4.8" /></>,
  clock: <><circle cx="12" cy="12" r="8.2" /><path d="M12 7.4V12l3.1 1.9" /></>,

  /* ---- status / achievement ---- */
  trophy: <><path d="M7.6 4h8.8v4.6a4.4 4.4 0 0 1-8.8 0Z" /><path d="M7.6 5.6H4.9v1.5a3 3 0 0 0 2.9 3M16.4 5.6h2.7v1.5a3 3 0 0 1-2.9 3M12 13v3.4M8.6 20.4h6.8l-.7-4H9.3Z" /></>,
  medal: <><circle cx="12" cy="14.8" r="5.2" /><circle cx="12" cy="14.8" r="1.9" /><path d="M9.1 9.9 6.4 3.6M14.9 9.9l2.7-6.3" /></>,
  target: <><circle cx="12" cy="12" r="8.2" /><circle cx="12" cy="12" r="4.6" /><circle cx="12" cy="12" r="1.1" /></>,
  star: <path d="m12 3.9 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z" />,
  starFill: <path d="m12 3.9 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z" fill="currentColor" stroke="none" />,
  crown: <path d="M4.2 17.6h15.6M4.2 17.6 3.4 7.2l4.6 3.2L12 4.6l4 5.8 4.6-3.2-.8 10.4Z" />,
  bolt: <path d="M13.4 3.4 5.6 13.6h5.2l-.2 7 7.8-10.2h-5.2Z" />,
  // A bed seen from the side: the hotel-room starter plan.
  bed: <path d="M3.4 18.6V6.4M3.4 14.2h17.2v4.4M3.4 11.4h5.2a2 2 0 0 1 2 2v.8M10.6 10.4h7.4a2.6 2.6 0 0 1 2.6 2.6v1.2" />,
  // Steps going up: a skill ladder's next rung (lib/ladders.js).
  stairs: <path d="M3.6 19.4h4.6v-4.6h4.6v-4.6h4.6V5.6h3" />,
  // A half-full battery on its side: a deload week, recharging (components/DeloadCard.jsx).
  battery: <><rect x="3.4" y="7.6" width="15" height="8.8" rx="2.2" /><path d="M20.6 10.6v2.8" /><path d="M6.4 10.6v2.8M9.4 10.6v2.8" /></>,
  shield: <path d="M12 3.6 5 6.2v5.5c0 4 2.9 7.5 7 8.7 4.1-1.2 7-4.7 7-8.7V6.2Z" />,
  heart: <path d="M12 20c-.4 0-.8-.1-1-.4l-6.2-6a4.6 4.6 0 0 1 0-6.6 4.4 4.4 0 0 1 6.2 0l1 1 1-1a4.4 4.4 0 0 1 6.2 0 4.6 4.6 0 0 1 0 6.6l-6.2 6c-.2.3-.6.4-1 .4Z" />,
  rocket: <><path d="M12 3.6c2.8 2.5 4.2 5.7 4.2 9.1v4.5H7.8v-4.5c0-3.4 1.4-6.6 4.2-9.1Z" /><circle cx="12" cy="10.3" r="1.8" /><path d="M7.8 14 5.2 16.6v3.8l2.6-2M16.2 14l2.6 2.6v3.8l-2.6-2" /></>,
  sparkles: <><path d="m8.4 3.8 1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9L4.4 7.8l2.9-1.1Z" /><path d="m16.2 12.4.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8Z" /></>,
  lightbulb: <><path d="M9.2 16.4a5.6 5.6 0 1 1 5.6 0v1.8H9.2Z" /><path d="M10 20.6h4" /></>,

  /* ---- routine glyphs: what a training day actually is ---- */
  // Named after the split or the kit, because that's how people name routines
  // ("Push Day", "Leg Day", "Kettlebell") — an award icon says nothing about it.
  arm: <><circle cx="7" cy="5.8" r="1.9" /><path d="M7 8.8v4.6l-1.2 6.2M7 11.4l4.4 1.9" /><rect x="12.2" y="10.8" width="2.3" height="5" rx=".9" /><rect x="15.9" y="10.8" width="2.3" height="5" rx=".9" /><path d="M14.5 13.3h1.4" /></>,
  // Six-pack, not a grid: the centre seam runs down the gap between the crease
  // pairs and every crease stops short of the outline, so no stroke crosses another
  // (the old version drew full-width lines through a centre line — a see-through #).
  abs: <><path d="M7.8 4.4h8.4v10.4a4.2 4.2 0 0 1-8.4 0Z" /><path d="M12 6.2v9M9 8.9h2.2M12.8 8.9h2.2M9 11.6h2.2M12.8 11.6h2.2M9.3 14.2h1.9M12.9 14.2h1.9" /></>,
  legs: <><path d="M8.4 4.2h7.2" /><path d="M9.9 4.2v4.9l-1.3 4.4.9 6.3M14.1 4.2v4.9l1.3 4.4-.9 6.3" /><path d="M7.7 19.8h2.6M13.7 19.8h2.6" /></>,
  // Head lifted clear of the arm-V apex (was cy 10.5, right where the arm strokes
  // meet) so the body no longer reads as tangled lines behind a transparent head.
  pullup: <><path d="M3.6 5.1h16.8M8.5 5.5v2.3M15.5 5.5v2.3" /><circle cx="12" cy="9.6" r="1.8" /><path d="m8.5 7.8 3.5 5 3.5-5M12 13.3v3.9M12 17.2l-2.1 3.2M12 17.2l2.1 3.2" /></>,
  // The split days and kit: arrows for push and pull, garment shapes for upper and lower.
  splitPush: <><path d="M3.5 7v10"/><path d="M8 12h12.5M15 6.5l5.5 5.5-5.5 5.5"/></>,
  splitPull: <><path d="M20.5 7v10"/><path d="M16 12H3.5M9 6.5 3.5 12 9 17.5"/></>,
  splitUpper: <><path d="M8.4 3.6v3c0 1.7-1.2 3.1-2.9 3.5V19a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-8.9c-1.7-.4-2.9-1.8-2.9-3.5v-3"/><path d="M8.4 3.6c0 1.9 1.5 2.9 3.6 2.9s3.6-1 3.6-2.9"/></>,
  splitLower: <><path d="M6.5 4.5h11l1 14.2h-4.6L12 11.4l-1.9 7.3H5.5Z"/><path d="M6.3 8h11.4"/></>,
  splitFull: <><circle cx="12" cy="4.5" r="2"/><path d="M5 10.5 12 8.5l7 2M12 8.5V15M12 15l-3.2 5.8M12 15l3.2 5.8"/></>,
  gripHand: <><path d="M8 20.5v-5.2c-1.8-.8-3-2.4-3-4.4V8a3.4 3.4 0 0 1 3.4-3.4h7.2A3.4 3.4 0 0 1 19 8v2.9c0 2-1.2 3.6-3 4.4v5.2Z"/><path d="M2.5 11.2h9M19 11.2h2.5M12 4.8v3.8"/></>,
  suitcase: <><rect x="5.5" y="8.5" width="13" height="11" rx="2.5"/><path d="M9 8.5v-2a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5.5 13h13M8.5 19.5V21M15.5 19.5V21"/></>,
  homeGym: <><path d="M3.5 10.7 12 3.8l8.5 6.9M5.9 9.4V19a1.4 1.4 0 0 0 1.4 1.4h9.6a1.4 1.4 0 0 0 1.4-1.4V9.4"/><path d="M9.2 12.6v5.6M14.8 12.6v5.6M9.2 15.4h5.6"/></>,
  kettlebell: <><path d="M9.5 11V9.6a2.5 2.5 0 0 1 5 0V11" /><path d="M14.9 11.8c2.2 1.5 3.6 3.9 3.6 6.4a1.6 1.6 0 0 1-1.6 1.6H7.1a1.6 1.6 0 0 1-1.6-1.6c0-2.5 1.4-4.9 3.6-6.4Z" /></>,
  // An adjustable bench: the seat, its legs, and the backrest tilted up (Settings → Equipment → Bench).
  bench: <path d="M3.4 14.2h10.4M5.6 14.2v4.6M11.6 14.2v4.6M13.8 14.2l5.4-7.6M16.6 17.4l-1.8-2.2M16.6 17.4v1.4" />,
  plate: <><circle cx="12" cy="12" r="8.2" /><circle cx="12" cy="12" r="2.7" /></>,
  machine: <><path d="M12 3.6v3.1" /><rect x="6.6" y="6.7" width="10.8" height="12.9" rx="1.9" /><path d="M9 10.1h6M9 13.2h6M9 16.3h6" /></>,
  // "Not at my gym" (#923): the machine, struck through
  machineOff: <><path d="M12 3.6v3.1" /><rect x="6.6" y="6.7" width="10.8" height="12.9" rx="1.9" /><path d="M9 10.1h2.4M9 13.2h1.2M13.6 16.3H15" /><path d="M4.2 4.2 19.8 19.8" /></>,
  bike: <><circle cx="6.2" cy="16.2" r="3.5" /><circle cx="17.8" cy="16.2" r="3.5" /><path d="m6.2 16.2 4.3-7.4h4.9l2.4 7.4M9.3 8.8h4.5M13.8 8.8l-2.6 7.4" /></>,
  swim: <><circle cx="8.8" cy="8.2" r="1.8" /><path d="m10.9 10 4.6-2.2 3.3 3.4" /><path d="M3.5 15.6c1.6-1.3 3.1-1.3 4.7 0s3.1 1.3 4.7 0 3.1-1.3 4.7 0c.9.7 1.7.9 2.6.5" /></>,
  boxing: <><path d="M7.6 8.6A4.6 4.6 0 0 1 12.2 4h1.6a5.4 5.4 0 0 1 5.4 5.4v2.4a3 3 0 0 1-3 3H7.6Z" /><path d="M7.6 14.8v2.3a2.6 2.6 0 0 0 2.6 2.6h5.2a2.6 2.6 0 0 0 2.6-2.6v-2.3" /><path d="M7.6 9.8H6.3a1.8 1.8 0 0 0 0 3.6h1.3" /></>,
  stretch: <><circle cx="14.4" cy="5.4" r="1.9" /><path d="M14.4 8.2c-3 1.4-5 4-5.8 7.4" /><path d="M8.6 15.6 6.2 20M8.6 15.6l4.6 4.4" /><path d="M12.6 9.6 18 12" /></>,

  /* ---- actions ---- */
  plus: <path d="M12 5.2v13.6M5.2 12h13.6" />,
  minus: <path d="M5.2 12h13.6" />,
  check: <path d="m4.8 12.6 4.8 4.8L19.2 6.8" />,
  checkCircle: <><circle cx="12" cy="12" r="8.2" /><path d="m8.2 12.2 2.7 2.7 5.1-5.4" /></>,
  xmark: <path d="M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8" />,
  pencil: <><path d="M17.1 3.9a2.1 2.1 0 0 1 3 3l-9.9 9.9-4 1 1-4Z" /><path d="m15.1 5.9 3 3" /></>,
  trash: <><path d="M4.8 6.6h14.4M9.4 6.6V4.8a1.2 1.2 0 0 1 1.2-1.2h2.8a1.2 1.2 0 0 1 1.2 1.2v1.8" /><path d="M6.6 6.6 7.4 19a1.6 1.6 0 0 0 1.6 1.4h6a1.6 1.6 0 0 0 1.6-1.4l.8-12.4" /><path d="M10.4 10.2v6.4M13.6 10.2v6.4" /></>,
  link: <><path d="M10.2 13.8a3.6 3.6 0 0 0 5.4.4l2.6-2.6a3.6 3.6 0 0 0-5.1-5.1l-1.5 1.5" /><path d="M13.8 10.2a3.6 3.6 0 0 0-5.4-.4l-2.6 2.6a3.6 3.6 0 0 0 5.1 5.1l1.5-1.5" /></>,
  linkSlash: <><path d="M10.2 13.8a3.6 3.6 0 0 0 5.4.4l2.6-2.6a3.6 3.6 0 0 0-5.1-5.1l-1.5 1.5" /><path d="M13.8 10.2a3.6 3.6 0 0 0-5.4-.4l-2.6 2.6a3.6 3.6 0 0 0 5.1 5.1l1.5-1.5" /><path d="M4 4l16 16" /></>,
  help: <><circle cx="12" cy="12" r="8.2" /><path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 1.7-2.2 3.2" /><circle cx="12" cy="16.6" r=".9" fill="currentColor" stroke="none" /></>,
  bars: <path d="M6 17.6v-2.4M10 17.6v-5M14 17.6v-7.6M18 17.6V6.4" />,
  linkDashed: <><path d="M10.2 13.8a3.6 3.6 0 0 0 5.4.4l2.6-2.6a3.6 3.6 0 0 0-5.1-5.1l-1.5 1.5" strokeDasharray="2.2 2.2" /><path d="M13.8 10.2a3.6 3.6 0 0 0-5.4-.4l-2.6 2.6a3.6 3.6 0 0 0 5.1 5.1l1.5-1.5" strokeDasharray="2.2 2.2" /></>,
  play: <path d="M8.4 5.6 18 12l-9.6 6.4Z" />,
  pause: <path d="M9.4 5.8v12.4M14.6 5.8v12.4" />,
  // Settings → Timer alerts → Voice: recording a clip of your own, and stopping it.
  mic: <><rect x="9" y="3.6" width="6" height="10.4" rx="3" /><path d="M5.8 11.2a6.2 6.2 0 0 0 12.4 0M12 17.4v3" /></>,
  stop: <rect x="6.6" y="6.6" width="10.8" height="10.8" rx="2" />,
  skipForward: <><path d="M6.4 5.8 15.2 12l-8.8 6.2Z" /><path d="M18.2 5.8v12.4" /></>,
  reset: <><path d="M4.4 12a7.6 7.6 0 1 0 2.3-5.4" /><path d="M4 4.4v4.4h4.4" /></>,
  // undo: an arrow curling back to the start
  undo: <><path d="M8.6 14.4 4.2 10l4.4-4.4" /><path d="M4.6 10h9.6a5.4 5.4 0 0 1 0 10.8h-3" /></>,
  bell: <><path d="M6.6 10.4a5.4 5.4 0 0 1 10.8 0c0 4 1.4 5.6 1.4 5.6H5.2s1.4-1.6 1.4-5.6Z" /><path d="M10.1 19.2a2.1 2.1 0 0 0 3.8 0" /></>,
  bellSlash: <><path d="M8.1 6.6a5.4 5.4 0 0 1 9.3 3.8c0 4 1.4 5.6 1.4 5.6H9.4M6.6 16H5.2s1.4-1.6 1.4-5.6v-.6" /><path d="M10.1 19.2a2.1 2.1 0 0 0 3.8 0M4 3.6l16 16.8" /></>,
  chevronRight: <path d="m9.6 5.6 6.6 6.4-6.6 6.4" />,
  chevronLeft: <path d="m14.4 5.6-6.6 6.4 6.6 6.4" />,
  chevronDown: <path d="m5.6 9.4 6.4 6.2 6.4-6.2" />,
  chevronUp: <path d="m5.6 14.6 6.4-6.2 6.4 6.2" />,
  arrowUp: <path d="M12 19.6V4.4M6.2 10.6 12 4.4l5.8 6.2" />,
  arrowDown: <path d="M12 4.4v15.2M6.2 13.4 12 19.6l5.8-6.2" />,
  expand: <path d="M14.4 4.4h5.2v5.2M9.6 19.6H4.4v-5.2M19.6 4.4 13.8 10.2M4.4 19.6l5.8-5.8" />,
  minimize: <path d="M19.6 9.6h-5.2V4.4M4.4 14.4h5.2v5.2M14.4 9.6l5.2-5.2M9.6 14.4l-5.2 5.2" />,

  /* ---- objects ---- */
  person: <><circle cx="12" cy="8" r="3.8" /><path d="M4.8 20.4a7.2 7.2 0 0 1 14.4 0" /></>,
  personCircle: <><circle cx="12" cy="12" r="8.4" /><circle cx="12" cy="10" r="2.9" /><path d="M6.6 18.4a5.8 5.8 0 0 1 10.8 0" /></>,
  clipboard: <><rect x="5.4" y="4.8" width="13.2" height="15.8" rx="2.6" /><path d="M9 4.8a1.6 1.6 0 0 1 1.6-1.6h2.8A1.6 1.6 0 0 1 15 4.8v1.4H9Z" /><path d="M9.2 11.6h5.6M9.2 15.2h4" /></>,
  list: <path d="M8.4 6.6h11.2M8.4 12h11.2M8.4 17.4h11.2M4.6 6.6h.01M4.6 12h.01M4.6 17.4h.01" />,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" /></>,
  folder: <path d="M3.6 7.4a2 2 0 0 1 2-2h3.1l2 2.4h6.7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2Z" />,
  // a box with a lid: the Archive
  archive: <><rect x="3.6" y="4.8" width="16.8" height="4.2" rx="1.4" /><path d="M5.2 9v8.6a2 2 0 0 0 2 2h9.6a2 2 0 0 0 2-2V9M9.6 13h4.8" /></>,
  globe: <><circle cx="12" cy="12" r="8.2" /><path d="M3.8 12h16.4M12 3.8c2.1 2.2 3.2 5.1 3.2 8.2s-1.1 6-3.2 8.2c-2.1-2.2-3.2-5.1-3.2-8.2s1.1-6 3.2-8.2Z" /></>,
  // Seasonal themes (lib/seasonal.js): two halves of a pumpkin and its stem.
  pumpkin: <><path d="M12 7.4c-1.6-1.2-4.9-1.4-6.8.6-2.4 2.6-2.4 8.4 0 11 1.9 2 5.2 1.8 6.8.6 1.6 1.2 4.9 1.4 6.8-.6 2.4-2.6 2.4-8.4 0-11-1.9-2-5.2-1.8-6.8-.6Z" /><path d="M12 7.4c-1.4 2.2-1.4 10 0 12.2M12 7.4c.1-1.6.6-2.9 1.8-3.8" /></>,
  // ... and a present with its bow, for Christmas.
  gift: <><rect x="4.4" y="9.6" width="15.2" height="10.4" rx="1.8" /><path d="M3.8 9.6h16.4M12 9.6V20M12 9.6C10.9 6.8 7.6 5.4 6.8 7.3c-.6 1.6 1.9 2.3 5.2 2.3Zm0 0c1.1-2.8 4.4-4.2 5.2-2.3.6 1.6-1.9 2.3-5.2 2.3Z" /></>,
  // The advent door that introduces openNutrition (1.4.6).
  apple: <><path d="M12 7.6c-1.4-1-3.2-1.3-4.7-.6-2.4 1.1-3.3 4.3-2.2 7.6 1 3.2 3.1 5.6 5 5.6.7 0 1.2-.3 1.9-.3s1.2.3 1.9.3c1.9 0 4-2.4 5-5.6 1.1-3.3.2-6.5-2.2-7.6-1.5-.7-3.3-.4-4.7.6Z" /><path d="M12 7.6c0-1.8.6-3.2 1.8-4.1" /><path d="M12.8 5.2c1.3-.9 2.9-1 4-.3-.8 1.2-2.4 1.7-4 .3Z" /></>,
  moon: <path d="M19.4 14.2A7.8 7.8 0 0 1 9.8 4.6a8.2 8.2 0 1 0 9.6 9.6Z" />,
  sun: <><circle cx="12" cy="12" r="4.4" /><path d="M12 3.6v2M12 18.4v2M20.4 12h-2M5.6 12h-2M17.94 6.06l-1.42 1.42M7.48 16.52l-1.42 1.42M17.94 17.94l-1.42-1.42M7.48 7.48 6.06 6.06" /></>,
  key: <><circle cx="8.2" cy="15.8" r="3.8" /><path d="m10.9 13.1 8-8M16.6 7.4l2 2M14.6 9.4l2 2" /></>,
  lock: <><rect x="5" y="10.4" width="14" height="10" rx="2.8" /><path d="M8.4 10.4V7.8a3.6 3.6 0 0 1 7.2 0v2.6" /></>,
  envelope: <><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="m4.5 7 7.5 6 7.5-6" /></>,
  // the connection to the server (components/SyncBanner.jsx): there, and not there
  cloud: <path d="M7 18.2h10.2a3.6 3.6 0 0 0 .1-7.2 5.4 5.4 0 0 0-10.4.6A3.3 3.3 0 0 0 7 18.2Z" />,
  cloudSlash: <><path d="M7 18.2h10.2a3.6 3.6 0 0 0 .1-7.2 5.4 5.4 0 0 0-10.4.6A3.3 3.3 0 0 0 7 18.2Z" /><path d="M4 3.6l16 16.8" /></>,
  download: <path d="M12 3.8v11.4M7.6 11.2 12 15.6l4.4-4.4M4.6 19.4h14.8" />,
  wrench: <path d="M15.2 3.9a5 5 0 0 0-4.8 6.6l-6 6a2.1 2.1 0 0 0 3 3l6-6a5 5 0 0 0 6.1-6.3l-2.9 2.9-2.8-.7-.7-2.8Z" />,
  // checkered, not a pennant — this marks "finish workout", and a 2×2 grid is
  // what reads as a finish line at 16px
  flag: <><path d="M6 20.4V4.2" /><path d="M6.4 5.2h13v9.2h-13" /><path d="M12.9 5.2v9.2M6.4 9.8h13" /></>,
  chartLine: <path d="M3.6 20.2V4.4M3.6 20.2h16.8M6.4 16.4l3.9-4.8 3.1 2.7 5.2-6.6" />,
  dot: <circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none" />,
  more: <><circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
  // the drag handle: two columns of three dots, the grip a pointer-device user looks for
  grip: <>{[6.2, 12, 17.8].map(y => [9.2, 14.8].map(x => <circle key={x + '-' + y} cx={x} cy={y} r="1.5" fill="currentColor" stroke="none" />))}</>,
  // reorder by dragging: up and down chevrons stacked, where the grip above is for a mouse
  chevronsUpDown: <path d="m7.6 9.4 4.4-4.4 4.4 4.4M7.6 14.6l4.4 4.4 4.4-4.4" />,
  // a rotation: the routines go round in a loop (shuffle stays for freestyle)
  repeat: <><path d="m17.6 4.4 2.4 2.4-2.4 2.4" /><path d="M4.4 11.6V10a3.2 3.2 0 0 1 3.2-3.2H20" /><path d="m6.4 19.6-2.4-2.4 2.4-2.4" /><path d="M19.6 12.4V14a3.2 3.2 0 0 1-3.2 3.2H4" /></>,
  // share or export: out of the box (download is the way in)
  share: <><path d="M12 14.4V3.8M8.4 7.4 12 3.8l3.6 3.6" /><path d="M8 10.2H6.6a2 2 0 0 0-2 2v6.2a2 2 0 0 0 2 2h10.8a2 2 0 0 0 2-2v-6.2a2 2 0 0 0-2-2H16" /></>,
  note: <><rect x="4.6" y="3.6" width="14.8" height="16.8" rx="2.6" /><path d="M8.4 8.6h7.2M8.4 12h7.2M8.4 15.4h4" /></>,
  history: <><path d="M4.5 12.2a7.6 7.6 0 1 0 2.5-5.6" /><path d="M4.1 4.4v4.3h4.3" /><path d="M12 8.3v4.2l3.1 1.9" /></>,
  signOut: <><path d="M14.2 4.6H7a1.9 1.9 0 0 0-1.9 1.9v11a1.9 1.9 0 0 0 1.9 1.9h7.2" /><path d="m16.8 8.4 3.6 3.6-3.6 3.6M20.4 12H10.2" /></>,
  shuffle: <><path d="M3.6 7.2h2.9c1.6 0 2.8.9 3.8 2.4l3 4.8c1 1.5 2.2 2.4 3.8 2.4h2.9M3.6 16.8h2.9c1.6 0 2.8-.9 3.8-2.4l.7-1.1M15.6 9.9l.7-1.1c1-1.5 2.2-2.4 3.8-2.4h1.9" /><path d="m17.9 4.3 2.8 2.1-2.8 2.1M17.9 14.7l2.8 2.1-2.8 2.1" /></>,
  info: <><circle cx="12" cy="12" r="8.2" /><path d="M12 11v5.4" /><circle cx="12" cy="7.9" r=".9" fill="currentColor" stroke="none" /></>,
  // Three position-detection squares plus a scatter of modules — reads as "QR / scan this"
  // at tab-bar size without trying to draw a real (unscannable) code.
  qr: <><rect x="3.6" y="3.6" width="6" height="6" rx="1.2" /><rect x="14.4" y="3.6" width="6" height="6" rx="1.2" /><rect x="3.6" y="14.4" width="6" height="6" rx="1.2" /><path d="M14.4 14.4h2.4v2.4M20.4 14.4v.01M14.4 20.4h.01M17.4 17.4h3M17.4 20.4h3" /></>,
  // NFC sticker: a rounded tag with the contactless waves
  nfc: <><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="3.4" /><path d="M9 9.2a4 4 0 0 1 0 5.6M11.8 7.4a6.6 6.6 0 0 1 0 9.2M14.6 5.8a9 9 0 0 1 0 12.4" /></>,
  camera: <><path d="M3.6 8.8a2 2 0 0 1 2-2h1.9l1.3-2.1h6.4l1.3 2.1h1.9a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2Z" /><circle cx="12" cy="12.8" r="3.3" /></>,
  image: <><rect x="3.6" y="4.8" width="16.8" height="14.4" rx="2.6" /><circle cx="8.6" cy="9.6" r="1.7" /><path d="m4.4 17.4 4.8-4.6 3.3 3 3-2.6 4.1 4" /></>,
  warning: <><path d="M12 3.4 21.2 19.4H2.8Z" /><path d="M12 9.6v4.4" /><circle cx="12" cy="16.6" r=".9" fill="currentColor" stroke="none" /></>,

  /* ---- v1.3.11: one icon per concept (the Settings redesign names them) ---- */
  // sound, not "notification": a speaker with two waves
  speaker: <><path d="M4.6 9.4h3.2l4.6-3.8v12.8l-4.6-3.8H4.6Z" /><path d="M15.6 9.2a4 4 0 0 1 0 5.6M18 6.8a7.4 7.4 0 0 1 0 10.4" /></>,
  // a phone with buzz marks on both sides
  vibrate: <><rect x="8" y="4.2" width="8" height="15.6" rx="2" /><path d="M4.8 9v6M19.2 9v6M2.6 10.6v2.8M21.4 10.6v2.8" /></>,
  // keep the screen on (sun stays flash and the light theme)
  phoneScreen: <><rect x="6.6" y="3.4" width="10.8" height="17.2" rx="2.4" /><path d="M10.6 5.8h2.8" /></>,
  ruler: <><rect x="3.4" y="8" width="17.2" height="8" rx="1.6" /><path d="M7 8v3M10.4 8v2M13.8 8v3M17.2 8v2" /></>,
  palette: <><path d="M12 3.6a8.4 8.4 0 0 0 0 16.8c1.2 0 1.8-.7 1.8-1.6 0-1.1-.9-1.4-.9-2.4 0-.9.7-1.5 1.6-1.5h2.2a3.6 3.6 0 0 0 3.6-3.6c0-4.3-3.8-7.7-8.3-7.7Z" /><circle cx="8" cy="11.2" r="1.1" /><circle cx="11" cy="7.6" r="1.1" /><circle cx="15.2" cy="8.4" r="1.1" /></>,
  // swap or replace: two opposed arrows
  swap: <path d="M4.4 8.2h14.4M15.2 4.6l3.6 3.6-3.6 3.6M19.6 15.8H5.2M8.8 12.2l-3.6 3.6 3.6 3.6" />,
  // the workout layout, and its Cards option: two stacked cards
  layout: <><rect x="4" y="4" width="16" height="7" rx="2" /><rect x="4" y="13" width="16" height="7" rx="2" /></>,
  // per side: one line down the middle, an arrow out to each side
  sides: <><path d="M12 3.6v16.8" /><path d="M8.6 8.4 5.2 12l3.4 3.6M15.4 8.4l3.4 3.6-3.4 3.6" /></>,
  hourglass: <path d="M6.8 3.8h10.4M6.8 20.2h10.4M8 3.8v2.6c0 2.2 4 3.6 4 5.6s-4 3.4-4 5.6v2.6M16 3.8v2.6c0 2.2-4 3.6-4 5.6s4 3.4 4 5.6v2.6" />,
  // effort per set (RIR / RPE)
  gauge: <><path d="M4.2 16.6a8 8 0 1 1 15.6 0" /><path d="m12 14.4 3.6-4.6" /><circle cx="12" cy="14.6" r="1.2" /></>,
  // don't count for progression, and a deload routine (pause is only for pausing)
  chartLineSlash: <><path d="M3.6 20.2V4.4M3.6 20.2h16.8M6.4 16.4l3.9-4.8 3.1 2.7 5.2-6.6" /><path d="M4.6 4.6 19.8 19.8" /></>,
  // warm-up (flame is the streak only)
  sunrise: <path d="M3.6 17.4h16.8M7.6 17.4a4.4 4.4 0 0 1 8.8 0M12 6.4v2.4M5.4 10.2 7 11.8M18.6 10.2 17 11.8M8.4 20.4h7.2" />,
  plusCircle: <><circle cx="12" cy="12" r="8.2" /><path d="M12 8.2v7.6M8.2 12h7.6" /></>,
  // a timed set's clock (timer stays the rest timer)
  stopwatch: <><circle cx="12" cy="13.4" r="7.2" /><path d="M12 9.6v3.8M9.6 3.4h4.8M18 7.2l1.4-1.4" /></>,
  watch: <><rect x="6.6" y="6.4" width="10.8" height="11.2" rx="3" /><path d="M9 6.4l.6-3h4.8l.6 3M9 17.6l.6 3h4.8l.6-3M12 9.6V12l1.6 1" /></>,
  // exercise settings: two sliders
  slider: <><path d="M4.4 7.4h9.2M17.8 7.4h1.8M4.4 16.6h1.8M10.4 16.6h9.2" /><circle cx="15.7" cy="7.4" r="2.1" /><circle cx="8.3" cy="16.6" r="2.1" /></>,

  /* ---- v1.3.11 icon sweep: the meanings shuffle, pause and friends used to share ---- */
  // the Compact layout: four tight rows, where `list` has three with bullets
  compact: <path d="M4.4 6.4h15.2M4.4 10.1h15.2M4.4 13.9h15.2M4.4 17.6h15.2" />,
  // convert the numbers to the other unit
  calculator: <><rect x="5.4" y="3.4" width="13.2" height="17.2" rx="2.6" /><path d="M8.6 7.6h6.8M9 12h.01M12 12h.01M15 12h.01M9 16.2h.01M12 16.2h.01M15 16.2h.01" /></>,
  // merge an import into what is already here: two lines that become one
  merge: <><path d="M6.4 3.8v3.4c0 3 5.6 4.6 5.6 8.2v4.8M17.6 3.8v3.4c0 3-5.6 4.6-5.6 8.2" /><path d="m8.8 17 3.2 3.2 3.2-3.2" /></>,
  // pyramid sets: the weight steps up set by set
  steps: <path d="M3.6 19.8h4.6v-4.6h4.6v-4.6h4.6V6h3" />,
  // a note pinned to show next time (flag is Finish workout)
  pin: <path d="M9.2 3.8h5.6M10.2 3.8v5.4l-3.4 3.8h10.4l-3.4-3.8V3.8M12 13v7.2" />,
  // a push-pin, tilted as if stuck in a board: the current plan (a round tile; mapPin means a
  // place). Drawn upright, turned 45 degrees and nudged down-left so it sits centred in a circle.
  pushpin: <g transform="translate(-.9 .9) rotate(45 12 12)"><path d="M8.6 3.4h6.8M10 3.4v4.3c-2.2 1-3.7 2.7-3.7 4.8h11.4c0-2.1-1.5-3.8-3.7-4.8V3.4M12 12.5v8" /></g>,
  // a folder crossed out: Move to No folder
  folderOff: <><path d="M3.6 7.4a2 2 0 0 1 2-2h3.1l2 2.4h6.7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2Z" /><path d="M4.4 4.4l15.2 15.2" /></>,
  // a place on a map (the gym reminder, #614)
  mapPin: <><path d="M12 20.6s-6.4-5.6-6.4-10.6a6.4 6.4 0 0 1 12.8 0c0 5-6.4 10.6-6.4 10.6Z" /><circle cx="12" cy="10" r="2.4" /></>,
  // The gym map (1.4.4): "I'm here right now" (a location arrow) and "Open in Google Maps".
  location: <path d="M19.8 4.2 4.6 10.5l6.5 2.4 2.4 6.5 6.3-15.2Z" />,
  map: <path d="M3.8 6.5 9 4.6l6 2.2 5.2-1.9v12.6L15 19.4l-6-2.2-5.2 1.9V6.5ZM9 4.6v12.6M15 6.8v12.6" />,
  // copy to the clipboard: two overlapping sheets
  copy: <><rect x="8.4" y="8.4" width="11.6" height="11.6" rx="2.4" /><path d="M15.6 8.4v-2A2.4 2.4 0 0 0 13.2 4H6.4A2.4 2.4 0 0 0 4 6.4v6.8a2.4 2.4 0 0 0 2.4 2.4h2" /></>,
  // a passkey (key is the password, lock is "stays on this device")
  fingerprint: <><path d="M5.2 9.2a7.8 7.8 0 0 1 13.6 0" /><path d="M4.8 14.4v-1.2a7.2 7.2 0 0 1 .4-2.4M18.8 9.2a7.6 7.6 0 0 1 .4 2.6v3" /><path d="M8.6 20a9.6 9.6 0 0 1-1.2-4.6v-2.2a4.6 4.6 0 0 1 9.2 0v1.6" /><path d="M12 13v2.6a9.4 9.4 0 0 0 1.6 5" /><path d="M16.6 18.2v.6c0 .6.1 1.2.2 1.6" /></>,
  // how a message sounds (the nudge tone)
  // Settings → Integrations (v1.4.4): a plug for the page, three linked nodes for webhooks, and a
  // ring for the "works with" list (smart rings). Drawn for openGym, nobody's logo.
  plug: <><path d="M9.2 3.6v4M14.8 3.6v4" /><path d="M6.6 7.6h10.8v3a5.4 5.4 0 0 1-10.8 0Z" /><path d="M12 16v4.4" /></>,
  webhook: <><circle cx="12" cy="6.4" r="2.6" /><circle cx="6.2" cy="16.8" r="2.6" /><circle cx="17.8" cy="16.8" r="2.6" /><path d="M10.7 8.7 7.5 14.5M13.3 8.7l3.2 5.8M8.8 16.8h6.4" /></>,
  ring: <><circle cx="12" cy="13.8" r="6.4" /><path d="m9.7 5.4 2.3-1.8 2.3 1.8-2.3 1.8Z" /></>,
  chat: <path d="M5.6 4.8h12.8a2.2 2.2 0 0 1 2.2 2.2v8a2.2 2.2 0 0 1-2.2 2.2H11l-4.4 3.4v-3.4h-1a2.2 2.2 0 0 1-2.2-2.2V7a2.2 2.2 0 0 1 2.2-2.2Z" />,
  // The seasonal set (v1.4.5): the advent calendar's tree, and its little joke of the day.
  tree: <path d="M12 3.4 7.6 9.4h2.3l-3.5 4.8h2.7L5.6 19h12.8l-3.5-4.8h2.7l-3.5-4.8h2.3ZM12 19v2" />,
  smile: <><circle cx="12" cy="12" r="8.2" /><path d="M8.7 14a3.9 3.9 0 0 0 6.6 0M9.4 9.7v.4M14.6 9.7v.4" /></>,
  // The advent calendar's present (door 19): the streak flame in a Santa hat (owner's pick B, 1.4.6).
  // The flame stops at the brim with flat ends, so nothing of it shows through the hat.
  flameHat: <><path strokeLinecap="butt" d="M11.8 11.2C11.32 11.87 11.06 12.66 11.06 13.47C11.06 14.25 10.67 14.72 10.13 14.72C9.5 14.72 9.19 14.17 9.19 13.31C8.33 14.25 7.79 15.57 7.79 17.13C7.79 19.47 9.5 21.11 12 21.11C14.5 21.11 16.21 19.47 16.21 17.13C16.21 14.68 14.49 13.34 14.15 11.2" /><path d="M8.4 9.6C8.6 6 10.6 3.6 13.4 3.4c2.4-.2 4.3 1.2 5.2 3.4" /><path d="M15.4 9.4c.2-1.4.9-2.4 2.2-2.8" /><rect x="7.4" y="8.8" width="9.4" height="2.6" rx="1.3" /><circle cx="19.2" cy="7.6" r="1.3" /></>,
}

export const ICON_NAMES = Object.keys(P)

/**
 * <Icon name="flame" />           — inherits font-size via `1em` sizing
 * <Icon name="flame" size={28} /> — explicit pixel size
 */
function Icon({ name, size, className = '', style, ...rest }) {
  const d = P[name]
  if (!d) return null
  const s = size ? { width: size, height: size } : null
  return (
    <svg
      className={'icn ' + className}
      data-icon={name}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={s ? { ...s, ...style } : style}
      {...rest}
    >
      {d}
    </svg>
  )
}

// Memoised: an icon draws the same for the same props, and a workout screen holds a few dozen of
// them (steppers, checks, swipe actions). A set tick re-rendered ~80 of them for nothing.
export default memo(Icon)

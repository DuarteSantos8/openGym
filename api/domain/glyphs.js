// A routine's icon, as a plan bundle carries it (#311).
//
// A routine's `emoji` holds an icon key now ('figureStrength'), a legacy emoji only on old state —
// and a plan written elsewhere (an assistant over MCP, a shared file) copies whichever it sees. It
// is stored in the routine and travels with the plan, so it is not free text: an icon key a
// routine can hold, or a legacy emoji made of pictographs and their joiners only — no letter,
// digit or tag character in any script, so no words fit through. Anything else becomes the
// default icon.
//
// The keys are the app's (frontend/src/lib/glyphs.js); frontend/src/lib/glyphs-parity.test.js
// holds the two lists together, so a round trip through a plan never resets an icon the app shows.

// What the picker offers today.
export const ROUTINE_GLYPHS = [
  'figureStrength', 'arm', 'abs', 'legs', 'pullup',
  'dumbbell', 'barbell', 'kettlebell', 'plate', 'machine',
  'figureRun', 'bike', 'swim', 'boxing', 'timer',
  'stretch', 'moon', 'heart', 'flame', 'bolt'
];
// What a routine may still hold: the first picker's keys, and the icons old emoji map onto.
export const LEGACY_ROUTINE_GLYPHS = ['trophy', 'medal', 'crown', 'flag', 'star', 'target', 'shield'];
export const DEFAULT_GLYPH = 'figureStrength';

const KNOWN = new Set([...ROUTINE_GLYPHS, ...LEGACY_ROUTINE_GLYPHS]);
// Pictographs with their joiners, variation selectors and skin tones — or a single flag, which is
// the one emoji spelled with letters (two regional indicators). A run of them is not a flag but
// a word, so no more than the one pair, and nothing else beside it.
const PICTOGRAPHS = /^(?:\p{Extended_Pictographic}|[‍️\u{1F3FB}-\u{1F3FF}])+$/u;
const FLAG = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;

export const glyphStr = v => {
  if (typeof v !== 'string' || !v) return DEFAULT_GLYPH;
  if (KNOWN.has(v)) return v;
  return v.length <= 16 && (PICTOGRAPHS.test(v) || FLAG.test(v)) ? v : DEFAULT_GLYPH;
};

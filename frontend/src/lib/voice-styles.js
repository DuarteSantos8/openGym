// What the spoken cues sound like (Settings → Timer alerts → Voice, v1.4.5): a style, which is a
// pack of lines per moment, written for openGym, translated like every other string, and said by
// the device's own voice (lib/speech.js). Nothing here imitates anyone: the personality is in
// the words, the voice is whichever one the phone has.
//
//   S.cueStyle   'plain' (the default: only the facts, as before), 'calm', 'drill', 'hype',
//                'deadpan', or 'own' for lines written by the person (S.cueLines)
//   S.cueLines   { [moment]: string[] }: the own lines, at most LINES_MAX per moment
//
// The moments:
//   restStart  after the next set is announced as a rest begins
//   lastSet    instead of restStart when that next set is the exercise's last work set
//   tenLeft    10 s before the end of a rest (rests of 20 s or more)
//   restOver   the rest ran out
//   record     a set just earned a record trophy (lib/set-records.js)
//
// A clip of one's own for a moment (lib/voice-clips.js) is played instead of that moment's line.
// The count of a hold ("3", "2", "1", "Go!") is not a moment: it stays a number in every style.
import { t } from './i18n-core.ts'

export const MOMENTS = ['restStart', 'tenLeft', 'restOver', 'lastSet', 'record']
export const STYLE_IDS = ['plain', 'calm', 'drill', 'hype', 'deadpan', 'own']
export const LINES_MAX = 8
export const LINE_MAX = 120

export const STYLE_COPY = {
  plain: ['Just the facts', 'The set and how it went, nothing else.'],
  calm: ['Calm coach', 'Soft words, steady breathing.'],
  drill: ['Drill sergeant', 'Loud, strict, secretly proud of you.'],
  hype: ['Hype man', 'ALL CAPS ENERGY.'],
  deadpan: ['Deadpan', 'Dry as a rice cake.'],
  own: ['Your own lines', 'Written by you, said by your phone.'],
}

// How much the app says (S.cueLevel): only records and the end, one line after each set (the
// default), or trainer mode: a short word after every work set (S.cueShortSets and S.cueStakes
// switch two parts of it off; style `own` keeps the old behaviour).
export const CUE_LEVELS = ['end', 'rest', 'every']
export const LEVEL_COPY = {
  end: ['Records and the end', 'A record, and a line when you finish.'],
  rest: ['Once per rest', 'One line after each set.'],
  every: ['Trainer mode', 'A word after every set, and the next set called before it starts.'],
}

// The lines that know the numbers, English source; callers pass them through t() with their
// {0}/{1} (locales/*.js hold the translations, which check-source-strings cannot see from here).
export const NEWS = {
  intro: 'Last time, {0} for {1}.',
  beatLast: '{0} more than last time.',
  beatPlan: 'More than the plan.',
  short: 'A bit short of the plan. Stay steady on the next one.',
  hard: 'That one was hard. Take the full rest.',
  last: 'Last set of {0}.',
  record: 'That’s a new best on {0}.',
  closer: 'Done in {0}.',
}

// Trainer mode's debrief lines (R80-R88), English source; the two counted ones are [one, other] pairs for tn().
export const TRAINER = {
  setsLeft: ['{0} set left.', '{0} sets left.'],
  moves: 'It moves to {0} next time.',
  firstDay: 'First day at this weight.',
  longerRest: 'A longer rest is there if you want it.',
  same: 'Same again next time.',
  deloadNext: 'Next time it goes to {0}.',
  allOfIt: '{0}, and that was all of it.',
  shortPlain: 'A bit short of the plan.',
  stakes: 'All {0} on the last one and it moves to {1}.',
  invite: ['{0} rep would be a new best at this weight. Only if it’s there.', '{0} reps would be a new best at this weight. Only if it’s there.'],
  workSets: 'Work sets now.',
  call: '{0}. 10 seconds.', // 10 s before a set, the next set's numbers first
  callEx: '{0}, {1}. 10 seconds.', // inside a superset, name the exercise after the numbers
  call30: '30 seconds. {0}.',
  callEx30: '30 seconds. {0}, {1}.',
  go: 'When you’re ready.',
  nextOne: 'Next one: {0}.',
  jobUp: '{0} moves up to {1} today.',
  jobMain: 'Main lift today: {0} at {1}.',
  jobShortLast: 'Last time a set stopped at {0}.',
  finishAllOnTarget: 'Every work set on target.',
  finishOnTarget: '{0} of {1} work sets on target.',
  finishMoves: '{0} moves to {1} next time.',
  finishStays: '{0} stays at {1} next time.',
}

// Style-tuned go lines for trainer mode (plain keeps TRAINER.go).
export const TRAINER_GO = {
  plain: TRAINER.go,
  calm: 'In your own time.',
  drill: 'On the bar.',
  hype: 'Let’s go!',
  deadpan: 'Off you go, then.',
}

export const trainerGoLine = S => t(TRAINER_GO[cueStyleOf(S)] || TRAINER.go)

// The exercise briefing's lines without a count (the counted ones are tn() calls in spoken-cues.js).
export const BRIEF = {
  for: '{0} for {1}',
  member: '{0}, {1}.',
  superset: 'Now a superset: {0}.',
  circuit: 'Now a circuit: {0}.',
  rest: 'You have {0} to rest. Get everything ready.',
}

// The neutral lines for the facts (lib/voice-facts.js), the same in every style, English source.
export const FACT_LINES = {
  morning: 'Good morning. Let’s get to work.',
  afternoon: 'Good afternoon. Let’s get to work.',
  evening: 'Good evening. Let’s get to work.',
  night: 'A late one. Let’s get to work.',
  morningBare: 'Good morning.',
  afternoonBare: 'Good afternoon.',
  eveningBare: 'Good evening.',
  nightBare: 'A late one.',
  weekCount: 'Workout {0} this week.',
  planToday: 'Welcome to {0}, workout {1} of {2} this week.',
  planTodayTrainer: '{0}, workout {1} of {2} this week.',
  planTodayFree: 'Workout {0} of {1} this week.',
  tomorrow: 'Tomorrow: {0}.',
  tomorrowRest: 'Tomorrow is a rest day.',
  nextTime: 'Next time: {0}.',
  nextRest: 'Next is a rest day.',
  weekVsSamePoint: '{0} this week, {1} at this point last week.',
  weekTotal: '{0} lifted this week, more than at this point last week.',
  weekTotalAbout: 'About {0} lifted this week, more than at this point last week.',
  trend4w: 'Your estimated max on {0} is up {1} over 4 weeks.',
  todayVsUsual: 'More work than your usual {0}.',
  workouts: 'Workout number {0}.',
  sets: '{0} sets, all time.',
  tonnes: '{0} lifted, all time.',
  weekDone: 'That’s your week done.',
  weekMore: '{0} more to hit your week.',
  recordOne: 'A new best on {0} today.',
  // Closers that replace the style's: the week's last workout, and a day with a record (the week's wins).
  weekFull: 'Well earned. Enjoy it.',
  recordDay: 'A day for the record books. Good work.',
  recordBooks: 'A day for the record books.', // trainer mode: said before its rotating closer (R98)
}

// Only the closer follows the style. Style `own` says none of these lines.
export const CLOSERS = {
  plain: 'Good work.', // trainer mode rotates it with the two lines below (voice-news.js CLOSER_ROTATION)
  calm: 'Well done. Rest well.',
  drill: 'Job done.',
  hype: 'That’s how it’s done!',
  deadpan: 'That will do.',
}

export const MOMENT_COPY = {
  restStart: 'When a rest starts',
  tenLeft: '10 seconds left',
  restOver: 'When the rest is over',
  lastSet: 'Before the last set',
  record: 'New record',
}

// The English source of every line; t() finds each one's translation (locales/*.js).
export const PACKS = {
  plain: {
    restStart: [],
    tenLeft: ['10 seconds'],
    restOver: ['Rest is over'],
    lastSet: [],
    record: [],
  },
  calm: {
    restStart: ['Breathe. You earned this break.', 'Shoulders down, slow breaths.'],
    tenLeft: ['Ten seconds. Ease back in.', 'Ten seconds left. No rush, just ready.'],
    restOver: ['Whenever you’re ready. Now is good.', 'Back to it, nice and steady.'],
    lastSet: ['Last set. Make it a tidy one.', 'Final set. Steady all the way.'],
    record: ['That’s a new record. Quietly brilliant.', 'New personal best. Well done, really.'],
  },
  drill: {
    restStart: ['Rest is a privilege, not a hobby.', 'Hydrate. Do not get comfortable.'],
    tenLeft: ['Ten seconds, recruit. On your feet.', 'Ten seconds. The bar misses you.'],
    restOver: ['Break’s over. Move it!', 'Back on the bar. That was not a request.'],
    lastSet: ['Last set. Leave nothing in the tank!', 'Final set. Make it count, soldier!'],
    record: ['New record. I am almost impressed.', 'Personal best! Don’t let it go to your head.'],
  },
  hype: {
    restStart: ['LET’S GO! YOU’RE ON FIRE!', 'WHAT A SET! CATCH YOUR BREATH, CHAMP!'],
    tenLeft: ['TEN SECONDS! GET HYPED!', 'TEN SECONDS! THE BAR IS CALLING YOUR NAME!'],
    restOver: ['LET’S GO! ONE MORE, CHAMP!', 'BACK TO WORK! YOU CAN DO IT!'],
    lastSet: ['LAST SET! EMPTY THE TANK!', 'FINAL SET! THIS IS YOUR MOMENT!'],
    record: ['NEW RECORD! UNREAL EFFORT!', 'PERSONAL BEST! SOMEBODY CALL THE NEWS!'],
  },
  deadpan: {
    restStart: ['Rest. The weights aren’t going anywhere.', 'Nice set. Probably.'],
    tenLeft: ['Ten seconds. Brace yourself, emotionally.', 'Ten seconds. I’d start getting up.'],
    restOver: ['Rest is over. I don’t make the rules. I do, actually.', 'Time to lift the heavy thing again.'],
    lastSet: ['Last set. Then you can sit down forever.', 'Final set. Nearly over now.'],
    record: ['New record. I’ll alert absolutely nobody.', 'Personal best. The weights have filed a complaint.'],
  },
}

/** The style a profile speaks in. */
export const cueStyleOf = S => (STYLE_IDS.includes(S?.cueStyle) ? S.cueStyle : 'plain')

/** How much a profile has the app say. */
export const cueLevelOf = S => (CUE_LEVELS.includes(S?.cueLevel) ? S.cueLevel : 'rest')

/** Whether the profile has each exercise's note read aloud (off until switched on). */
export const readNotesOn = S => S?.readNotes === true

/** Whether trainer mode says what a short set's number is and what comes next (on unless switched off). */
export const shortSetsOn = S => S?.cueShortSets !== false

/** Whether trainer mode names what is at stake before a last set and invites an extra rep (on unless switched off). */
export const stakesOn = S => S?.cueStakes !== false

/** Whether spoken cues keep playing while the phone is locked (on by default). */
export const lockedVoiceOn = S => S?.spokenLocked !== false

const cleanLine = l => String(l ?? '').replace(/\s+/g, ' ').trim().slice(0, LINE_MAX)

/** The own lines of a moment, cleaned (blank ones dropped, at most LINES_MAX). */
export function ownLines (S, moment) {
  const map = S?.cueLines
  const raw = map && typeof map === 'object' && !Array.isArray(map) ? map[moment] : null
  return (Array.isArray(raw) ? raw : []).map(cleanLine).filter(Boolean).slice(0, LINES_MAX)
}

/** The lines a style has for a moment, in the app's language. */
export function packLines (style, moment) {
  return (PACKS[style]?.[moment] || []).map(l => t(l))
}

/** The lines a profile would say at a moment, in the app's language. */
export function linesFor (S, moment) {
  const style = cueStyleOf(S)
  return style === 'own' ? ownLines(S, moment) : packLines(style, moment)
}

// The line said last per moment, so the same one does not come twice in a row.
const lastSaid = {}
/** One of the moment's lines, never the one said just before when there is a choice; '' for none.
 *  `keep: false` picks without using up the turn (a line handed over to be said later, not said now). */
export function pickLine (S, moment, rnd = Math.random, { keep = true } = {}) {
  const lines = linesFor(S, moment)
  if (!lines.length) return ''
  const pool = lines.length > 1 ? lines.filter(l => l !== lastSaid[moment]) : lines
  const line = pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))]
  if (keep) lastSaid[moment] = line
  return line
}
export function _resetPicks () { for (const k of Object.keys(lastSaid)) delete lastSaid[k] }

/**
 * Sets a moment's own lines on a store draft and makes the style 'own'. The first edit of a pack
 * starts the own lines from that pack, every moment of it, in the language on screen, so editing
 * one line of Hype man keeps the other four moments shouting.
 */
export function setOwnLines (s, moment, lines) {
  if (!MOMENTS.includes(moment)) return
  const style = cueStyleOf(s)
  const map = style === 'own' && s.cueLines && typeof s.cueLines === 'object' && !Array.isArray(s.cueLines)
    ? { ...s.cueLines }
    : Object.fromEntries(MOMENTS.map(m => [m, packLines(style, m)]))
  map[moment] = (Array.isArray(lines) ? lines : []).map(cleanLine).filter(Boolean).slice(0, LINES_MAX)
  s.cueLines = map
  s.cueStyle = 'own'
}

/** Whether the profile has own lines written (kept while another style is picked). */
export const hasOwnLines = S => MOMENTS.some(m => ownLines(S, m).length > 0)

/** Starts the own lines from a pack on a store draft (replacing any there were), style 'own'. */
export function startOwnFrom (s, style) {
  s.cueLines = Object.fromEntries(MOMENTS.map(m => [m, PACKS[style] ? packLines(style, m) : []]))
  s.cueStyle = 'own'
}

/** A line for the Settings preview: what a style says at the end of a rest. */
export const sampleLine = S => linesFor(S, 'restOver')[0] || linesFor(S, 'restStart')[0] || t('Rest is over')

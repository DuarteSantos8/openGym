// Why this session (BadgeFit, the day sheet): one line on what the session does for the test,
// and where that comes from, so the plan's reasons can be checked. Pure. The sources are real
// papers, named the way a coach would cite them; the lines say what each one found, in plain words.

const SRC = {
  base: 'Seiler, 2010: how the best endurance athletes split easy and hard training',
  vo2: 'Helgerud and colleagues, 2007: four-minute intervals raised VO2 max more than steady running',
  intervals: 'Billat, 2001: interval training for performance',
  tempo: 'Faude and colleagues, 2009: the lactate threshold and how to train it',
  beep: 'Léger and colleagues, 1988: the 20 m shuttle run test, as they designed it',
  gym: 'Lauersen and colleagues, 2014: strength training cut sports injuries to under a third',
  taper: 'Bosquet and colleagues, 2007: a lighter week before a test keeps the fitness and sheds the fatigue',
  first: 'Fogg, 2019, Tiny Habits: start so small it is easy to say yes',
}

const RUN = {
  base: 'Easy running builds the aerobic base the beep test sits on. Most of your running should feel this easy.',
  vo2: 'Hard minutes near your max raise VO2 max: the engine the beep test measures.',
  intervals: 'Fast repeats with rest teach speed and the ability to go again, like each new beep level.',
  tempo: 'Comfortably hard running pushes back the point where you start to fade.',
  beep: 'Practising the turns and the pace of the test itself makes test day feel familiar.',
  recovery: 'Very easy movement between hard days helps you recover, and adds training without the tiredness.',
  walk: 'A walk keeps the legs moving and adds easy minutes on a lighter day.',
}

/**
 * { line, source } for a stop on the Road: `kind` gym | run | walk | rest | first, `run` the run
 * (its `cat` picks the line), `testWeek` the seven days before the test (the taper). null for a
 * rest day, which needs no case made for it.
 */
export function whyFor({ kind, run = null, testWeek = false } = {}) {
  if (kind === 'first') return { line: 'Ten easy minutes: the first win, small enough to start today.', source: SRC.first }
  if (kind === 'rest' || !kind) return null
  if (testWeek && kind !== 'first') return { line: 'A lighter week keeps the fitness you built and sheds the tiredness, so you arrive fresh.', source: SRC.taper }
  if (kind === 'gym') return { line: 'Strength makes push-ups, the bridge and grip easier, and protects you as the running builds.', source: SRC.gym }
  const cat = run?.cat || (kind === 'walk' ? 'walk' : 'base')
  const line = RUN[cat] || RUN.base
  return { line, source: SRC[cat] || (cat === 'recovery' || cat === 'walk' ? null : SRC.base) }
}

/** The line under every standard: where the marks come from, and who we are not. */
export const STANDARDS_SOURCE = 'Built on the published NSW applicant standards. Not affiliated with any police service.'

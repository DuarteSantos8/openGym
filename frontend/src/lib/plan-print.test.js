// The printable plan (#149) and one routine on its own page (#282).
import { afterEach, describe, it, expect, vi } from 'vitest'
import { planPrintHTML, printPlan } from './plan-share.js'
import { PLACEHOLDER_PICTURE, MEDIA_CREDIT } from './print-pictures.js'
import { EXIDX, registerCustom } from './exercises.ts'
import { printDocument } from './print-doc.js'

vi.mock('./print-doc.js', async orig => ({ ...await orig(), printDocument: vi.fn(() => Promise.resolve()) }))
import { ownCasedNameLang, EXERCISE_NAME_LANGS, _setLangState } from './i18n-core.ts'

const S = {
  unit: 'kg',
  week: { 1: ['push'], 3: ['pull'] },
  routines: [
    { id: 'push', name: 'Push day', ex: [
      { id: '0025', sets: 3, mode: 'reps', reps: 5, weight: 80, note: 'pause on the chest' },
      { id: '0289', sets: 3, mode: 'reps', reps: 10, weight: 24, sg: 'g' },
      { id: '0662', sets: 3, mode: 'reps', reps: 12, weight: 0, sg: 'g' },
    ] },
    { id: 'pull', name: 'Pull day', ex: [{ id: '0027', sets: 4, mode: 'reps', reps: 8, weight: 60 }] },
  ],
}
const text = html => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('planPrintHTML', () => {
  it('prints the week and every routine by default', () => {
    const html = planPrintHTML(S, 'Ana')
    expect(html).toContain('<title>Weekly Training Plan</title>')
    expect(text(html)).toContain('Week schedule')
    expect(text(html)).toContain('Push day')
    expect(text(html)).toContain('Pull day')
  })

  it('prints one routine on its own: its name as the title, its exercises, sets × reps, weights and notes', () => {
    const html = planPrintHTML(S, 'Ana', { routineId: 'push' })
    expect(html).toContain('<title>Push day</title>')
    expect(html).toMatch(/<h1>Push day<\/h1>/)
    const body = text(html)
    // No week around it, and no other routine.
    expect(body).not.toContain('Week schedule')
    expect(body).not.toContain('Weekly Training Plan')
    expect(body).not.toContain('Pull day')
    // The masthead: the openGym logo, who it is for, the count under the title.
    expect(html).toContain('class="logo-mark"')
    expect(html).toMatch(/<div class="mast-meta"><b>Ana<\/b><br>/)
    expect(html).toMatch(/<div class="facts">3 exercises<\/div>/)
    expect(body).toContain('barbell bench press')
    expect(body).toContain('3 × 5 · 80 kg')
    expect(body).toContain('pause on the chest')
    expect(body).toContain('3 × 10 · 24 kg')
    // The superset is printed as one, as in the weekly printout.
    expect(html.match(/class="ss"/g)).toHaveLength(1)
    // The name is the page heading; the routine's block does not repeat it.
    expect(html.match(/Push day/g)).toHaveLength(2)   // <title> and <h1>
  })

  it('prints nothing it does not have for a routine that is gone', () => {
    const body = text(planPrintHTML(S, '', { routineId: 'nope' }))
    expect(body).toContain('No routines yet.')
    expect(body).not.toContain('Push day')
  })
})

// The printout title-cases a name with the same class the screen uses (exerciseNameClass): the
// lower-case packs get it back, German keeps its own casing.
describe('planPrintHTML exercise-name casing per language', () => {
  const packs = import.meta.glob('../exercise-names/*.js', { eager: true, import: 'default' })
  const nameClass = html => html.match(/<div class="ex-n ([^"]*)">/)?.[1].trim()
  afterEach(() => _setLangState('en', {}, null, null))

  for (const lang of EXERCISE_NAME_LANGS) {
    it(`${lang}: ${ownCasedNameLang(lang) ? 'no title-casing on the translated name' : 'the translated name is title-cased'}`, () => {
      _setLangState(lang, {}, null, packs[`../exercise-names/${lang}.js`])
      const html = planPrintHTML(S, 'Ana', { routineId: 'pull' })
      expect(nameClass(html)).toBe(ownCasedNameLang(lang) ? '' : 'capitalize')
      expect(html).toContain('.ex-n.capitalize { text-transform: capitalize; }')
    })
  }
})

// QA 1.3.9: the printout read "3 × 12" for an 8–12 range, left the drop-set out, and glued an
// untranslated body part onto the name ("…Curlupper Legs").
describe('planPrintHTML prints the exercise as it is prescribed', () => {
  const S2 = {
    unit: 'kg', week: {},
    routines: [{ id: 'r', name: 'Legs', ex: [
      { id: '0025', sets: 3, mode: 'reps', reps: 12, repsMin: 8, weight: 60, intensifier: { type: 'dropset', count: 2, pct: 20 } },
      { id: '0027', sets: 1, mode: 'reps', reps: 8, weight: 40, intensifier: { type: 'restpause', totalReps: 20, restSec: 15 } },
    ] }],
  }
  afterEach(() => _setLangState('en', {}, null, null))

  it('keeps the rep range and names the intensifier', () => {
    const body = text(planPrintHTML(S2, '', { routineId: 'r' }))
    expect(body).toContain('3 × 8–12 · 60 kg · Drop-set 2× −20%')
    expect(body).toContain('1 × 8 · 40 kg · Rest-pause 20 reps')
  })

  it('translates the body part and keeps it a separate word', () => {
    _setLangState('de', { chest: 'Brust', 'Drop-set': 'Dropsatz' }, null, null)
    const html = planPrintHTML(S2, '', { routineId: 'r' })
    expect(html).toContain(' <span class="part">Brust</span>')
    expect(text(html)).toContain('Dropsatz 2×')
  })
})

// The redesign (v1.4.3): what keeps a printout readable across pages.
describe('planPrintHTML page breaks', () => {
  const many = { unit: 'kg', week: { 1: ['r'] }, routines: [{ id: 'r', name: 'Long day', ex: Array.from({ length: 6 }, (_, i) => ({ id: '0025', sets: 3, mode: 'reps', reps: 5, weight: 60 + i, ...(i === 2 || i === 3 ? { sg: 's' } : {}) })) }] }

  it('keeps every exercise and superset in a block of its own, and the routine heading with the first one', () => {
    const html = planPrintHTML(many, '')
    // 6 exercises, two of them a superset: 5 blocks, plus the week table.
    expect(html.match(/<div class="keep">/g)).toHaveLength(6)
    // The routine heading is inside the first exercise block, never on its own.
    expect(html).toMatch(/<div class="keep"><h3 class="sec-h">Routines<\/h3><div class="r-head"><h2>Long day<\/h2>[^]*?<div class="ex">/)
    // The whole routine is not one unbreakable block any more (it left pages blank).
    expect(html).not.toMatch(/\.routine \{[^}]*break-inside: avoid/)
  })

  it('numbers the exercises and gives the single-routine sheet a box per set', () => {
    const html = planPrintHTML(many, '', { routineId: 'r' })
    expect(html.match(/<div class="ex-num">/g)).toHaveLength(6)
    expect(html.match(/<div class="ticks">(<i><\/i>){3}<\/div>/g)).toHaveLength(6)
    expect(planPrintHTML(many, '')).not.toContain('class="ticks"')
  })

  it('puts the English title of a translated name on its own line instead of in parentheses', () => {
    _setLangState('de', {}, null, { '0025': 'Bankdrücken mit Langhantel' })
    try {
      const html = planPrintHTML(many, '', { routineId: 'r' })
      expect(html).toContain('>Bankdrücken mit Langhantel <span class="part">')
      expect(html).toContain('<div class="ex-en">barbell bench press</div>')
    } finally { _setLangState('en', {}, null, null) }
  })

  it('carries page numbers in the reader’s language and no probe marks unless asked', () => {
    _setLangState('de', { 'Page {0} of {1}': 'Seite {0} von {1}' }, null, null)
    try {
      const html = planPrintHTML(many, '')
      expect(html).toContain('@bottom-right { content: "Seite " counter(page) " von " counter(pages); }')
      expect(html).not.toContain('class="probe"')
      expect(planPrintHTML(many, '', { probe: true })).toContain('<i class="probe">~s:')
    } finally { _setLangState('en', {}, null, null) }
  })
})

// #817: the plan as a grid of cells with a picture each, like a paper plan from the gym.
describe('planPrintHTML with pictures', () => {
  const P = PLACEHOLDER_PICTURE
  const S3 = {
    unit: 'kg', week: { 1: ['r'] },
    routines: [{ id: 'r', name: 'Mixed', ex: [
      { id: '0025', sets: 3, mode: 'reps', reps: 5, weight: 80, restSec: 90, note: 'pause on the chest' },
      { id: '0289', sets: 3, mode: 'reps', reps: 10, weight: 24, sg: 'g' },
      { id: '0662', sets: 3, mode: 'reps', reps: 12, weight: 0, sg: 'g' },
      { id: '0027', sets: 4, mode: 'reps', reps: 8, weight: 60, side: true },
      { id: '0027', sets: 1, mode: 'reps', reps: 8, weight: 60 },
    ] }],
  }
  const cardioId = Object.keys(EXIDX).find(k => EXIDX[k].bp === 'cardio')
  const cells = html => html.match(/<div class="gc">/g) || []

  it('without pictures is the plain list, with no credit line', () => {
    for (const pictures of [undefined, null, {}, { '0025': 'exercise-media/still/x.webp' }]) {
      const html = planPrintHTML(S3, '', { routineId: 'r', pictures })
      expect(html).toContain('<div class="ex">')
      expect(html).not.toContain('class="g-row"')
      expect(html).not.toContain('<img')
      expect(html).not.toContain('Makatserchyk')
    }
  })

  it('lays the exercises out two to a row, each row a block that stays whole, the heading in the first', () => {
    const pictures = { '0025': P, '0289': P, '0662': P, '0027': P }
    const html = planPrintHTML(S3, '', { pictures })
    expect(cells(html)).toHaveLength(5)
    expect(html.match(/<img src="data:image\/svg\+xml;base64,[^"]+" alt="" width="180" height="180">/g)).toHaveLength(5)
    // A row of one (the first exercise; the superset closes it), the superset, then the last two.
    expect(html.match(/<div class="g-row">/g)).toHaveLength(3)
    expect(html).toContain('<div class="gc gc-empty"></div>')
    expect(html).toMatch(/<div class="keep"><h3 class="sec-h">Routines<\/h3><div class="r-head"><h2>Mixed<\/h2>[^]*?<div class="g-row"><div class="gc">/)
    const ss = html.match(/<div class="keep"><div class="ss"><div class="ss-tag">Superset<\/div>([^]*?)<\/section>/)[1]
    expect(cells(ss.split('<div class="keep">')[0])).toHaveLength(2)
    expect(html).toContain('.g-row { display: table;')
  })

  it('keeps the sets, the rest, the note, the per-side split and the tick boxes in each cell', () => {
    const html = planPrintHTML(S3, '', { routineId: 'r', pictures: { '0025': P } })
    const body = text(html)
    expect(body).toContain('3 × 5 · 80 kg')
    expect(body).toContain('Rest 1:30')
    expect(body).toContain('pause on the chest')
    expect(body).toContain('4 × 8 · 60 kg · 4/side')
    expect(html.match(/<div class="ticks">/g)).toHaveLength(5)
  })

  it('a missing picture is a text-only cell', () => {
    const html = planPrintHTML(S3, '', { routineId: 'r', pictures: { '0025': P } })
    expect(cells(html)).toHaveLength(5)
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html.match(/<div class="gc-in no-pic">/g)).toHaveLength(4)
  })

  it('a cardio entry still reads as time and speed', () => {
    const S4 = { unit: 'kg', week: {}, routines: [{ id: 'c', name: 'Run', ex: [{ id: cardioId, sets: 1, mode: 'cardio', min: 25, speed: 10 }] }] }
    const body = text(planPrintHTML(S4, '', { routineId: 'c', pictures: { [cardioId]: P } }))
    expect(body).toContain('25 min @ 10 km/h')
    expect(body).not.toContain('Rest ')
  })

  it('prints the media credit only when a catalogue picture is on the page', () => {
    const html = planPrintHTML(S3, '', { pictures: { '0025': P } })
    expect(text(html)).toContain(MEDIA_CREDIT)
    expect(MEDIA_CREDIT).toContain('© Aliaksandr Makatserchyk, Gym visual, gymvisual.com')
    // A picture for an exercise that is not on the page does not count.
    expect(planPrintHTML(S3, '', { pictures: { '0001': P } })).not.toContain('Makatserchyk')
  })

  it('a custom exercise\'s own photo prints without the catalogue credit', () => {
    registerCustom([{ id: 'c_mine', n: 'my move', custom: true, bp: 'chest' }])
    try {
      const S5 = { unit: 'kg', week: {}, routines: [{ id: 'm', name: 'Mine', ex: [{ id: 'c_mine', sets: 3, reps: 8 }, { id: '0025', sets: 3, reps: 5 }] }] }
      const html = planPrintHTML(S5, '', { routineId: 'm', pictures: { c_mine: 'data:image/jpeg;base64,AAAA' } })
      expect(html).toContain('<img src="data:image/jpeg;base64,AAAA"')
      expect(html).not.toContain('Makatserchyk')
      expect(planPrintHTML(S5, '', { routineId: 'm', pictures: { c_mine: P, '0025': P } })).toContain('Makatserchyk')
    } finally { registerCustom([]) }
  })

  it('reads right to left in Arabic, and never inverts a picture on paper', () => {
    _setLangState('ar', {}, null, null)
    try {
      const html = planPrintHTML(S3, '', { pictures: { '0025': P } })
      expect(html).toContain('dir="rtl"')
      expect(html).toContain('padding-inline-start')
      expect(html).toContain('filter: none !important')
      expect(html).toContain('color-scheme: light')
    } finally { _setLangState('en', {}, null, null) }
  })

  it('carries probe marks on every row for the layout check', () => {
    const html = planPrintHTML(S3, '', { pictures: { '0025': P }, probe: true })
    expect(html.match(/~s:r0-\d~/g)).toHaveLength(3)
    expect(html.match(/~e:r0-\d~/g)).toHaveLength(3)
    expect(html).toContain('~h:r0-0~')
  })
})

describe('printPlan', () => {
  it('loads the pictures for the routine only when asked, then prints', async () => {
    const loadPictures = vi.fn(async () => ({ '0025': PLACEHOLDER_PICTURE }))
    const beforePrint = vi.fn(() => true)
    printDocument.mockClear()
    await printPlan(S, 'Ana', { routineId: 'push', withPictures: true, loadPictures, beforePrint })
    expect(loadPictures).toHaveBeenCalledWith(S, { routineId: 'push' })
    expect(beforePrint).toHaveBeenCalledOnce()
    const [html, name] = printDocument.mock.calls[0]
    expect(name).toBe('Push day')
    expect(html).toContain('class="g-row"')
    expect(html).toContain('Makatserchyk')
    await printPlan(S, 'Ana', { loadPictures })
    expect(loadPictures).toHaveBeenCalledOnce()
    expect(printDocument.mock.calls[1][1]).toBe('Weekly Training Plan')
    expect(printDocument.mock.calls[1][0]).not.toContain('<img')
  })

  it('prints without pictures when loading them fails, and nothing when the sheet went away', async () => {
    printDocument.mockClear()
    await printPlan(S, '', { withPictures: true, loadPictures: async () => { throw new Error('x') } })
    expect(printDocument).toHaveBeenCalledOnce()
    expect(printDocument.mock.calls[0][0]).toContain('<div class="ex">')
    await printPlan(S, '', { beforePrint: () => false })
    expect(printDocument).toHaveBeenCalledOnce()
  })
})

describe('the routine note on paper (#1742)', () => {
  it('prints under the routine heading, escaped, in the list and the grid', () => {
    const withNote = { ...S, routines: S.routines.map(r => (r.id === 'push' ? { ...r, note: 'Strict rests <90 s' } : r)) }
    const html = planPrintHTML(withNote, 'Ana')
    expect(html).toContain('<div class="r-note">Strict rests &lt;90 s</div>')
    expect(planPrintHTML(S, 'Ana')).not.toContain('class="r-note"')
    const one = planPrintHTML(withNote, 'Ana', { routineId: 'push', pictures: {} })
    expect(text(one)).toContain('Strict rests')
  })
})

// QA 1.4.7 #5: in rotation mode the printout listed the loop's routines on their old weekdays.
describe('planPrintHTML in rotation mode', () => {
  const rot = {
    ...S,
    week: { 1: ['push'], 3: ['pull'], 5: ['legs'] },
    routines: [...S.routines, { id: 'legs', name: 'Leg day', ex: [{ id: '0043', sets: 3, mode: 'reps', reps: 5, weight: 100 }] }],
    rotation: { id: 'rot1', sequence: ['pull', 'rest', 'push'], label: '', at: 0 },
    queue: { ids: ['pull'], since: 1, startsOn: '2026-12-01', label: '', rotationId: 'rot1' },
  }
  it('prints the loop in its order, rest days included, and only the other routines on weekdays', () => {
    const body = text(planPrintHTML(rot, 'Ana'))
    expect(body).toContain('Rotation 1 Pull day 2 Rest day 3 Push day')
    expect(body).toContain('Week schedule Friday Leg day')
    expect(body).not.toMatch(/Monday Push day/)
    expect(body).not.toMatch(/Wednesday Pull day/)
  })
  it('a fixed week prints as before', () => {
    const body = text(planPrintHTML({ ...rot, queue: null }, 'Ana'))
    expect(body).not.toContain('Rotation')
    expect(body).toMatch(/Monday Push day/)
  })
})

describe('plan notes on paper carry no markers', () => {
  it('the exercise note and the routine note print as plain text, in the list and the grid', () => {
    const marked = { ...S, routines: S.routines.map(r => (r.id === 'push' ? { ...r, note: '**strict** rests', ex: r.ex.map((e, i) => (i === 0 ? { ...e, note: '*pause* on the chest' } : e)) } : r)) }
    for (const html of [planPrintHTML(marked, 'Ana'), planPrintHTML(marked, 'Ana', { routineId: 'push', pictures: {} })]) {
      expect(html).toContain('<div class="r-note">strict rests</div>')
      expect(html).toContain('<div class="ex-note">pause on the chest</div>')
      expect(html).not.toContain('**')
    }
  })
})

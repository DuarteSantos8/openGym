// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

const sheets = vi.hoisted(() => ({
  confirmSheet: vi.fn(), exerciseDetailSheet: vi.fn(), customExSheet: vi.fn(), startBuiltSession: vi.fn(), startFlow: vi.fn(), planImportSheet: vi.fn()
}))
vi.mock('../sheets.jsx', () => sheets)
const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { ActionCards, Sources, runAction } = await import('./CoachActions.jsx')
const { CoachSeesSection } = await import('./CoachSees.jsx')
const { dailyTotals } = await import('../lib/nutrition/diary.js')

// The words of a React node, so a card that lists things can be read in a test.
const textOf = node => {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node.props?.children != null) return textOf(node.props.children)
  return ''
}
const mealCard = (over = {}) => ({
  type: 'meal', day: '2026-12-13', meal: 'lunch',
  items: [
    { label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10 },
    { label: 'Milk', amount: 200, unit: 'ml', proteinG: 7 }
  ],
  ...over
})
// The meal card writes to the diary, so the diary has to be the person's: the module on and
// the diary shared with the Coach (the switch under "What the Coach sees").
const shareDiary = () => useStore.setState(s => ({ S: { ...s.S, modules: { ...(s.S.modules || {}), nutrition: true }, coach: { ...s.S.coach, share: { ...(s.S.coach?.share || {}), nutrition: true } } } }))
// The card in a line of the thread: the line and the card's place in it are its identity.
const inThread = (card, id = 'c1') => useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [{ id, role: 'coach', kind: 'text', text: 'Here it is.', actions: [card] }] } } }))
const toastOf = () => useUI.getState().toast

let host, root
beforeEach(() => {
  Object.values(sheets).forEach(f => f.mockReset())
  useStore.setState(s => {
    // A clean diary for every test: what one card writes is not the next card's business.
    const S = { ...s.S, active: null, routines: [{ id: 'r1', name: 'Legs', ex: [] }], coach: { profile: { notes: 'likes squats' }, share: {} } }
    delete S.nutritionEntries
    return { S }
  })
  useUI.setState({ toast: vi.fn() })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('what the Coach offers to do', () => {
  it('a one-off workout is previewed and only started on yes', async () => {
    runAction({ type: 'workout', name: 'Quick one', items: [{ id: '0662', sets: 2, reps: 15 }, { id: '0463', sets: 3, sec: 40 }] })
    expect(sheets.startBuiltSession).not.toHaveBeenCalled()
    const opts = sheets.confirmSheet.mock.calls[0][0]
    expect(opts.title).toContain('Quick one')
    expect(opts.message.split('\n')).toHaveLength(2)
    opts.onConfirm()
    expect(sheets.startBuiltSession.mock.calls[0][0]).toEqual([
      { id: '0662', sets: 2, mode: 'reps', reps: 15, weight: 0 }, { id: '0463', sets: 3, mode: 'time', sec: 40, weight: 0 }
    ])
    expect(sheets.startBuiltSession.mock.calls[0][1]).toBe('Quick one')
  })

  it('a note is added to the profile notes after the confirm, never before', () => {
    runAction({ type: 'note', text: 'Left knee is sensitive.' })
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats')
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats\nLeft knee is sensitive.')
  })

  it('confirming the same note card twice appends it once', () => {
    runAction({ type: 'note', text: 'Left knee is sensitive.' })
    const confirm = sheets.confirmSheet.mock.calls[0][0].onConfirm
    confirm()
    confirm()
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats\nLeft knee is sensitive.')
  })

  it('opening the note card twice and confirming both still appends once', () => {
    const card = { type: 'note', text: 'Left knee is sensitive.' }
    runAction(card)
    runAction(card)
    expect(sheets.confirmSheet).toHaveBeenCalledTimes(2)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats\nLeft knee is sensitive.')
  })

  it('a note that merely ends the notes as a substring is still a new line', () => {
    runAction({ type: 'note', text: 'squats' })
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats\nsquats')
    runAction({ type: 'note', text: 'Prefers mornings.' })
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.coach.profile.notes).toBe('likes squats\nsquats\nPrefers mornings.')
  })

  it('start, own exercise and exercise card open the app’s own screens', () => {
    runAction({ type: 'start', routineId: 'r1' })
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(sheets.startFlow).toHaveBeenCalledWith(['r1'])
    runAction({ type: 'exercise', name: 'Towel row', bp: 'back', mode: 'reps' })
    expect(sheets.customExSheet.mock.calls[0][2]).toBe('Towel row')
    runAction({ type: 'show', exId: '0043' })
    expect(sheets.exerciseDetailSheet).toHaveBeenCalled()
  })

  it('cards render with titles, and sources as links, http(s) only', async () => {
    await act(async () => { root.render(<><ActionCards actions={[{ type: 'start', routineId: 'r1' }, { type: 'bogus' }]} /><Sources list={[{ url: 'https://e.org/a', title: 'A study' }, { url: 'javascript:alert(1)' }]} /></>) })
    expect(host.querySelectorAll('.coach-act')).toHaveLength(1)
    expect(host.textContent).toContain('Legs')
    const links = [...host.querySelectorAll('.coach-src a')]
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://e.org/a'])
    expect(links[0].getAttribute('rel')).toContain('noopener')
  })
})

describe('a meal the Coach proposed for the diary', () => {
  it('the card lists the food, the amounts and the numbers it knows, and says they are estimates', () => {
    runAction(mealCard())
    const opts = sheets.confirmSheet.mock.calls[0][0]
    expect(opts.title).toBe('Add to diary')
    const text = textOf(opts.message)
    expect(text).toContain('Lunch')
    expect(text).toContain('Oats')
    expect(text).toContain('80 g')
    expect(text).toContain('Milk')
    expect(text).toContain('200 mL')
    expect(text).toContain('Energy (kcal)')
    expect(text).toContain('300')
    expect(text).toContain('Estimate')
  })

  it('nothing is written until the person says yes', () => {
    runAction(mealCard())
    expect(sheets.confirmSheet).toHaveBeenCalledTimes(1)
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
  })

  it('yes writes one diary entry per food, and the numbers it did not know stay unknown', () => {
    shareDiary()
    runAction(mealCard())
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    const entries = useStore.getState().S.nutritionEntries
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      day: '2026-12-13', meal: 'lunch', label: 'Oats', amountG: 80,
      energyKcal: 300, proteinG: 10, source: 'coach'
    })
    expect(entries[0].sourceSnapshot).toBeUndefined()
    expect(entries[1]).toMatchObject({ label: 'Milk', amountMl: 200, proteinG: 7 })
    expect('energyKcal' in entries[1]).toBe(false)
    // The diary's own totals add them up.
    const totals = dailyTotals(useStore.getState().S, '2026-12-13')
    expect(totals.energyKcal.value).toBe(300)
    expect(totals.energyKcal.unknown).toBe(1)
    expect(totals.proteinG.value).toBe(17)
  })

  it('confirming the same card twice writes the rows once', () => {
    shareDiary()
    runAction(mealCard())
    const confirm = sheets.confirmSheet.mock.calls[0][0].onConfirm
    confirm()
    confirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
  })

  it('the card is marked applied once it is in the diary', async () => {
    shareDiary()
    const card = mealCard()
    inThread(card)
    runAction(card)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    const chat = useStore.getState().S.coach.chat
    expect(chat[0].actions[0].applied).toBe(true)
    // And the card says so, with a tick instead of the arrow.
    await act(async () => { root.render(<ActionCards actions={chat[0].actions} />) })
    expect(host.textContent).toContain('Added')
    expect(host.querySelector('.coach-act .chev')).toBeNull()
  })

  it('the second confirm says the food is already there, and claims no write', () => {
    shareDiary()
    const card = mealCard()
    inThread(card)
    runAction(card)
    const confirm = sheets.confirmSheet.mock.calls[0][0].onConfirm
    confirm()
    expect(toastOf()).toHaveBeenLastCalledWith('Added')
    confirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
    expect(toastOf()).toHaveBeenLastCalledWith('Already in your diary.')
    expect(toastOf()).not.toHaveBeenLastCalledWith('Added')
  })

  it('a card the thread read again keeps its identity, and writes its rows once', () => {
    shareDiary()
    const card = mealCard()
    inThread(card)
    runAction(card)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    const ids = useStore.getState().S.nutritionEntries.map(e => e.id)
    expect(ids).toHaveLength(2)
    // The thread is read again (a sync, a reload), so the card is another object now.
    const reread = mealCard()
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [{ id: 'c1', role: 'coach', kind: 'text', text: 'Here it is.', actions: [reread] }] } } }))
    // The card the thread was drawn from is confirmed again, the stale one.
    runAction(card)
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    const entries = useStore.getState().S.nutritionEntries
    expect(entries).toHaveLength(2)
    expect(entries.map(e => e.id)).toEqual(ids)
  })

  it('two cards with the same food are two cards: each writes its own entries', () => {
    shareDiary()
    // The same banana at 10:00 and again at 16:00, proposed in two answers.
    const first = mealCard()
    const second = mealCard()
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [
      { id: 'c1', role: 'coach', kind: 'text', text: 'At 10:00.', actions: [first] },
      { id: 'c2', role: 'coach', kind: 'text', text: 'At 16:00.', actions: [second] }
    ] } } }))
    runAction(first)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
    // The first card is applied; the second one is still to do.
    let chat = useStore.getState().S.coach.chat
    expect(chat[0].actions[0].applied).toBe(true)
    expect(chat[1].actions[0].applied).toBeUndefined()
    runAction(second)
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(4)
    chat = useStore.getState().S.coach.chat
    expect(chat[1].actions[0].applied).toBe(true)
  })

  it('a card confirmed after the food diary is switched off writes nothing', () => {
    shareDiary()
    runAction(mealCard())
    // The diary was shared when the Coach proposed the meal, and is not shared now.
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, share: { ...(s.S.coach?.share || {}), nutrition: false } } } }))
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
    expect(toastOf()).toHaveBeenLastCalledWith('Could not log this food')
  })

  it('a card confirmed with the nutrition module off writes nothing', () => {
    shareDiary()
    runAction(mealCard())
    useStore.setState(s => ({ S: { ...s.S, modules: { ...(s.S.modules || {}), nutrition: false } } }))
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
    expect(toastOf()).toHaveBeenLastCalledWith('Could not log this food')
  })

  it('a card the diary cannot take says so instead of throwing', () => {
    shareDiary()
    runAction({ type: 'meal', day: 'sometime', meal: 'lunch', items: [{ label: 'Oats', amount: 80, unit: 'g' }] })
    expect(() => sheets.confirmSheet.mock.calls[0][0].onConfirm()).not.toThrow()
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
    expect(toastOf()).toHaveBeenLastCalledWith('Could not log this food')
  })
})

describe('a meal card is one card wherever its reply landed', () => {
  it('the same reply written on two devices is one card: confirming both writes the rows once', () => {
    shareDiary()
    // Two devices each wrote the Coach's reply to the same job (pid) under their own line id,
    // and the sync kept both lines.
    const first = mealCard()
    const second = mealCard()
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [
      { id: 'phone', pid: 'job-1', role: 'coach', kind: 'text', text: 'Here it is.', actions: [first] },
      { id: 'laptop', pid: 'job-1', role: 'coach', kind: 'text', text: 'Here it is.', actions: [second] }
    ] } } }))
    runAction(first)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    runAction(second)
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
    expect(toastOf()).toHaveBeenLastCalledWith('Already in your diary.')
    // Both copies of the reply say the card is done.
    const chat = useStore.getState().S.coach.chat
    expect(chat.map(m => m.actions[0].applied)).toEqual([true, true])
  })

  it('two replies to two jobs are two cards, even with the same food', () => {
    shareDiary()
    const first = mealCard()
    const second = mealCard()
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [
      { id: 'c1', pid: 'job-1', role: 'coach', kind: 'text', text: 'At 10:00.', actions: [first] },
      { id: 'c2', pid: 'job-2', role: 'coach', kind: 'text', text: 'At 16:00.', actions: [second] }
    ] } } }))
    runAction(first)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    runAction(second)
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(4)
  })

  it('a reply read again from the server keeps its identity by its job, and writes once', () => {
    shareDiary()
    const card = mealCard()
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [{ id: 'phone', pid: 'job-1', role: 'coach', kind: 'text', text: 'x', actions: [card] }] } } }))
    runAction(card)
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    // The thread now holds both devices' copies, as other objects: the stale card falls back
    // to what it says, and both copies name the same job.
    useStore.setState(s => ({ S: { ...s.S, coach: { ...s.S.coach, chat: [
      { id: 'phone', pid: 'job-1', role: 'coach', kind: 'text', text: 'x', actions: [mealCard()] },
      { id: 'laptop', pid: 'job-1', role: 'coach', kind: 'text', text: 'x', actions: [mealCard()] }
    ] } } }))
    runAction(card)
    sheets.confirmSheet.mock.calls[1][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
  })
})

describe('a meal card belongs to the account it was opened in', () => {
  afterEach(() => useStore.setState({ user: null }))
  it('another account signed in while the card was open: nothing is written', () => {
    useStore.setState({ user: { id: 'one' } })
    shareDiary()
    runAction(mealCard())
    // Another tab switched this browser to another account; its diary is on and shared too.
    useStore.setState({ user: { id: 'two' } })
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
    expect(toastOf()).toHaveBeenLastCalledWith('Could not log this food')
  })

  it('signed out while the card was open: nothing is written', () => {
    useStore.setState({ user: { id: 'one' } })
    shareDiary()
    runAction(mealCard())
    useStore.setState({ user: null })
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toBeUndefined()
  })

  it('the same account still writes', () => {
    useStore.setState({ user: { id: 'one' } })
    shareDiary()
    runAction(mealCard())
    sheets.confirmSheet.mock.calls[0][0].onConfirm()
    expect(useStore.getState().S.nutritionEntries).toHaveLength(2)
  })
})

describe('what the Coach sees', () => {
  it('health starts off, a switch writes S.coach.share, web needs the admin', async () => {
    useStore.setState({ config: { coach: { web: false } } })
    await act(async () => { root.render(<CoachSeesSection />) })
    const sw = [...host.querySelectorAll('[role="switch"]')]
    expect(sw.map(s => s.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false', 'false', 'false'])
    expect(sw[4].disabled).toBe(true)   // records, measurements, health, nutrition (fork, off), web
    await act(async () => { sw[2].click() })
    expect(useStore.getState().S.coach.share.health).toBe(true)
    await act(async () => { sw[3].click() })
    expect(useStore.getState().S.coach.share.nutrition).toBe(true)
  })
})

// Pass it on (BadgeFit): someone who passed leaves one tip for the next class, and the people
// still training see the newest ones on the Road. A tip is a Community post with the topic 'tip'
// (api/community.js), so the same rules, word filter, reporting and blocking hold for it.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { communityPost } from './CommunityRules.jsx'
import { stageOf, stageLabel } from '../lib/police/community.js'
import { HaydenMood, botSvg } from './HaydenBot.jsx'
import Icon from './Icon.jsx'
import '../road.css'

const MAX = 140

/** The composer: one line for the next class. */
function TipSheet({ close }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true)
    try {
      // Only reachable once you passed: an Applicant stage left over from before still posts as passed.
      const st = stageOf(useStore.getState().S.police)
      await communityPost('/api/community/post', { text: t, topic: 'tip', stage: st === 'applicant' ? 'passed' : st })
      useStore.getState().update(s => { s.police = { ...(s.police || {}), tipLeft: todayISO() } })
      useTips.setState({ at: 0 })
      close(); useUI.getState().toast('Passed on')
    } catch (e) { useUI.getState().toast(e?.message || 'Could not send it. Try again.') } finally { setBusy(false) }
  }
  return <div className="tip-sheet">
    <div className="pl-said"><HaydenMood mood="cap" size={48} head /><p className="hq-bubble">One thing you'd tell the next class.</p></div>
    <textarea id="tip-text" className="tip-in" maxLength={MAX} rows={3} value={text} onChange={e => setText(e.target.value)} placeholder="Run the turns, not the straights." aria-label="Your tip for the next class" />
    <div className="tip-f"><span>{text.length}/{MAX}</span>
      <button type="button" className="ds-go tip-go" disabled={!text.trim() || busy} onClick={send} aria-label="Pass it on"><Icon name="arrowUp" /></button></div>
  </div>
}

export const openTip = () => {
  if (!useStore.getState().user) { useUI.getState().toast('Sign in to pass it on'); return }
  useUI.getState().openSheet(close => <TipSheet close={close} />)
}

/** The newest tips, fetched once a while (they change slowly). */
export const useTips = create(() => ({ tips: [], at: 0 }))
const EVERY_MS = 30 * 60000

/** On the Road: two tips from people who passed, newest first. Members only; nothing if none. */
export function PassedOn() {
  const user = useStore(s => s.user)
  const { tips, at } = useTips()
  useEffect(() => {
    if (!user || Date.now() - at < EVERY_MS) return
    let live = true
    api('/api/community?topic=tip').then(r => { if (live) useTips.setState({ tips: (r?.posts || []).filter(p => !p.hidden).slice(0, 2), at: Date.now() }) }).catch(() => {})
    return () => { live = false }
  }, [user, at])
  if (!user || !tips.length) return null
  return <div className="tips">
    <p className="tips-h"><Icon name="chat" /> Passed on by people who passed</p>
    {tips.map(t => <div key={t.id} className="tips-i">
      <span className="tips-bot" aria-hidden="true" dangerouslySetInnerHTML={{ __html: botSvg({ line: t.colour || '#f2b81a', eyes: 'happy', head: true, gear: ['cap'] }) }} />
      <p>"{t.text}"<cite>{t.name} · {stageLabel(t.stage) || 'Passed PCT'}</cite></p>
    </div>)}
  </div>
}

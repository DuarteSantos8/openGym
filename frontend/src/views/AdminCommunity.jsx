// Admin → Community (library design 6.2): what was reported, what waits for a look (SHARE_REVIEW),
// and everything shared. Approve, hide, restore, remove, and pause sharing for a person, each with
// a short reason that lands in the activity log. Uses the admin locale packs; English is the fallback.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { fmtDate, isoOf } from '../lib/format.js'
import { libraryOf, adminShared, moderateShared, banSharing } from '../lib/shared-api.js'
import { TYPE, typeWords } from '../lib/shared-items.js'
import { Button } from '../components/ui.jsx'
import { adminHasPack, adminT } from '../lib/admin-i18n.js'
import { getLang } from '../lib/i18n-core.js'
import { useLang } from '../lib/i18n.js'

const day = ms => fmtDate(isoOf(new Date(ms || 0)))
const reasonWords = () => ({
  spam: adminT('spam'), offensive: adminT('rude or not okay'), 'not-theirs': adminT('not theirs'),
  licensed: adminT('licensed material'), personal: adminT('personal data'), other: adminT('other'),
  reports: adminT('reports'),
})
const verbWords = () => ({
  approve: adminT('Approve'), hide: adminT('Hide'), restore: adminT('Restore'), remove: adminT('Remove for good'),
  'auto-hide': adminT('auto-hide'), ban: adminT('ban'), unban: adminT('unban'),
})

export default function AdminCommunity({ tick }) {
  useLang()
  const config = useStore(s => s.config)
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const [tab, setTab] = useState('reported')
  const [d, setD] = useState(null)
  const on = !!libraryOf(config)
  const load = () => adminShared(tab === 'reported' ? { reported: true } : tab === 'pending' ? { status: 'pending' } : {})
    .then(setD).catch(e => toast(e.message))
  useEffect(() => { if (on) load() }, [tab, tick, on]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return null
  const reasons = reasonWords()
  const verbs = verbWords()
  // Type words come from the main packs, which cover every app language. Use them only when the
  // admin page itself has a pack; elsewhere the rest of the sentence falls back to English.
  const localizedTypes = adminHasPack(getLang())
  const words = localizedTypes ? typeWords() : null
  const act = (item, action) => {
    const verb = verbs[action]
    openSheet(close => <ReasonSheet title={adminT('{0} “{1}”?', verb, item.title)}
      lead={action === 'remove'
        ? adminT('Final. The files leave the shared folder and the folders of the {0} people who took a copy, and can never be shared again. Text copies (a routine, a tip) stay with them.', item.importers)
        : action === 'hide' ? adminT('Nobody new can see or take it. Copies people took stay theirs. You can restore it later.') : adminT('Everyone on the server can see and take it again.')}
      danger={action === 'remove' || action === 'hide'} confirm={verb}
      onDone={reason => moderateShared(item.id, action, reason).then(r => { toast(action === 'remove' ? adminT('Removed, {0} copies too', r.copiesRemoved || 0) : adminT('Done')); close(); load() }).catch(e => toast(e.message))}
      close={close} />)
  }
  const ban = item => openSheet(close => <ReasonSheet title={item.owner.banned ? adminT('Let {0} share again?', item.owner.name) : adminT('Pause sharing for {0}?', item.owner.name)}
    lead={item.owner.banned ? adminT('What the pause hid comes back. What you hid for another reason stays hidden.') : adminT('They cannot share or edit anything, and what they shared steps out of sight until you let them again.')}
    danger={!item.owner.banned} confirm={item.owner.banned ? adminT('Let them share') : adminT('Pause sharing')} optional={item.owner.banned}
    onDone={reason => banSharing(item.owner.id, !item.owner.banned, reason).then(r => { toast(adminT('{0} item(s) changed', r.items)); close(); load() }).catch(e => toast(e.message))}
    close={close} />)
  const counts = d?.counts || {}
  return <div className="card">
    <div className="row between"><h2 style={{ margin: 0 }}>{adminT('Community')}</h2>
      {counts.reported > 0 && <span className="adm-pill bad">{adminT('{0} reported', counts.reported)}</span>}</div>
    <div className="adm-lead">{adminT('What people chose to share with everyone here. Three reports from different people, or one about licensed material, take an item out of sight until you decide.')}{d?.review ? adminT(' SHARE_REVIEW is on: new items wait for your approval.') : ''}</div>
    <div className="row" style={{ gap: 6, margin: '4px 0 8px', flexWrap: 'wrap' }}>
      {[['reported', adminT('Reported')], ['pending', counts.pending ? adminT('Waiting ({0})', counts.pending) : adminT('Waiting')], ['all', adminT('All')]].map(([k, l]) =>
        <button key={k} className={'chip nocap' + (tab === k ? ' on' : '')} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
    </div>
    {d && !d.items.length && <div className="adm-empty">{tab === 'reported' ? adminT('No reports. Quiet in here.') : tab === 'pending' ? adminT('Nothing waiting.') : adminT('Nobody shared anything yet.')}</div>}
    {(d?.items || []).map(it => {
      const typeWord = (localizedTypes && words[it.type]?.[1]) || TYPE[it.type]?.one || it.type
      const owner = it.owner.name || adminT('a deleted profile')
      const paused = it.owner.banned ? adminT(' (paused)') : ''
      const mod = it.mod ? adminT(', last: {0} by {1} ({2})', verbs[it.mod.action] || it.mod.action, it.mod.by || adminT('auto'), reasons[it.mod.reason] || it.mod.reason || '') : ''
      return <div key={it.id} style={{ padding: '10px 0', borderBottom: 'var(--hair) solid var(--sep)', opacity: it.status === 'removed' || it.status === 'withdrawn' ? 0.55 : 1 }}>
        <div className="row between" style={{ gap: 8 }}>
          <div className="small" style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{it.title}</div>
          <span className={'adm-pill' + (it.status === 'live' ? ' acc' : it.status === 'pending' || it.status === 'hidden' ? ' bad' : '')}>{adminT(it.status)}</span></div>
        <div className="dim" style={{ fontSize: 'var(--fs-caption2)' }}>{adminT('{0} by {1}{2}, {3}, {4} took a copy{5}', typeWord.toLowerCase(), owner, paused, day(it.createdAt), it.importers, mod)}</div>
        {it.desc && <div className="small" style={{ margin: '4px 0', whiteSpace: 'pre-line' }}>{it.desc}</div>}
        {it.reports.length > 0 && <ul className="small" style={{ margin: '4px 0', paddingInlineStart: 18 }}>
          {it.reports.map((r, i) => <li key={i}><b>{reasons[r.reason] || r.reason}</b>{r.note
            ? adminT(' from {0}, {1}: {2}', r.by || adminT('a deleted profile'), day(r.at), r.note)
            : adminT(' from {0}, {1}', r.by || adminT('a deleted profile'), day(r.at))}</li>)}</ul>}
        {it.status !== 'removed' && <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          {it.status === 'pending' && <button className="btn xs" onClick={() => act(it, 'approve')}>{verbs.approve}</button>}
          {it.status === 'live' && <button className="btn xs" onClick={() => act(it, 'hide')}>{verbs.hide}</button>}
          {it.status === 'hidden' && <button className="btn xs" onClick={() => act(it, 'restore')}>{verbs.restore}</button>}
          <button className="btn xs" style={{ color: 'var(--red)' }} onClick={() => act(it, 'remove')}>{adminT('Remove')}</button>
          {it.owner.id && <button className="btn xs" onClick={() => ban(it)}>{it.owner.banned ? adminT('Let them share') : adminT('Pause their sharing')}</button>}
        </div>}
      </div>
    })}
  </div>
}

function ReasonSheet({ title, lead, confirm, danger, optional, onDone, close }) {
  useLang()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const ok = optional || reason.trim().length > 0
  return <>
    <h3>{title}</h3>
    <div className="adm-lead">{lead}</div>
    <input className="field" placeholder={adminT('A short reason, for the activity log')} value={reason} maxLength={200} onChange={e => setReason(e.target.value)} aria-label={adminT('reason')} />
    <div style={{ height: 12 }} />
    <Button variant={danger ? 'danger' : 'primary'} disabled={!ok || busy} onClick={() => { setBusy(true); onDone(reason.trim()) }}>{confirm}</Button>
    <Button variant="ghost" onClick={close}>{adminT('Cancel')}</Button>
  </>
}

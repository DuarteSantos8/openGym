// Settings → Modules (v1.4.4): whole feature areas on and off (lib/modules.js has the rules).
//
// A preset row on top (Just training, Training and body, Everything, or Custom once the switches
// below make a mix of their own), then one row per module in three groups, each with its switch.
// Off hides; it never deletes. A module that is connected to something (webhooks, the Coach)
// says what pauses and asks once before it goes off.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { DEMO } from '../lib/demo.js'
import { api } from '../lib/api.js'
import { libraryOn } from '../lib/shared-api.js'
import { MODULES, GROUPS, PRESETS, isOn, presetOf, presetModules, applyPreset, setModule, turnedOff } from '../lib/modules.js'
import { moduleCopy, groupCopy, presetCopy } from '../lib/modules-copy.js'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, SelectRow, Switch } from '../components/ui.jsx'

/* What is connected right now, read once when the page opens. Each answer is a promise that never
   rejects: a check that fails counts as nothing connected, and the switch simply goes off. */
function useConnections() {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const [found, setFound] = useState({})
  useEffect(() => {
    let gone = false
    const put = patch => { if (!gone) setFound(f => ({ ...f, ...patch })) }
    if (user && !DEMO) {
      if ((config?.integrations?.providers || []).includes('webhook')) {
        api('/api/integrations').then(d => {
          const n = (d?.connections || []).filter(c => c.provider === 'webhook' && !c.paused).length
          if (n) put({ webhooks: n })
        }).catch(() => {})
      }
    }
    return () => { gone = true }
  }, [user, config]) // eslint-disable-line react-hooks/exhaustive-deps
  const cadence = S.coach?.cadence
  return { ...found, coach: (!!S.coach?.consent?.agreedAt && !!cadence && cadence !== 'off') }
}

/** The sentence per module that is connected, for the modules about to go off. */
export function connectionNotes(ids, conn) {
  const out = []
  for (const id of ids) {
    if (id === 'integrations' && conn.webhooks) out.push(t('Your webhooks stop sending while Integrations is off. They stay set up.'))
    if (id === 'coach' && conn.coach) out.push(t('Scheduled Coach reviews take a break while the AI Coach is off. Your setup and chats stay.'))
  }
  return out
}

export default function ModulesPage() {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const conn = useConnections()
  const preset = presetOf(S)

  // Applies a change, after one question when it pauses something that is connected.
  const change = (next, title, apply) => {
    const notes = connectionNotes(turnedOff(S, next), conn)
    if (!notes.length) { update(apply); return }
    confirmSheet({
      title,
      message: notes.map((n, i) => <p key={i} style={{ margin: i ? '8px 0 0' : 0 }}>{n}</p>),
      confirmText: t('Switch off'),
      onConfirm: () => update(apply),
    })
  }
  const mc = moduleCopy(), gc = groupCopy(), pc = presetCopy()
  const pickPreset = id => {
    if (id === 'custom' || id === preset) return
    const next = presetModules(id)
    const off = turnedOff(S, next)
    change(next, off.length === 1 ? t('Switch off {0}?', mc[off[0]][0]) : t('Switch these off?'), s => applyPreset(s, id))
  }
  const flip = (id, on) => {
    if (on) { update(s => setModule(s, id, true)); return }
    change({ [id]: false }, t('Switch off {0}?', mc[id][0]), s => setModule(s, id, false))
  }

  const options = [
    ...PRESETS.map(p => ({ value: p.id, label: pc[p.id][0], subtitle: pc[p.id][1] })),
    { value: 'custom', label: t('Custom'), subtitle: t('Your own mix. Flip the switches below.') },
  ]
  // Community only where the server has a library (LIBRARY=on): elsewhere it would switch nothing.
  const libOn = useStore(st => libraryOn(st.config, st.user))
  const shown = MODULES.filter(m => m.id !== 'community' || libOn)
  return <div className="modules">
    <p className="sect-f modules-intro">{t('Switch off what you don’t use. Nothing gets deleted: switch it back on and it’s all still there.')}</p>
    <Section footer={preset === 'custom' ? t('{0} of {1} modules on.', shown.filter(m => isOn(S, m.id)).length, shown.length) : null}>
      <SelectRow icon="slider" iconTint="var(--blue)" title={t('Start from')} sheetTitle={t('Modules')}
        value={preset} onChange={pickPreset} options={options} />
    </Section>
    {GROUPS.map((g, gi) => <Section key={g.id} title={gc[g.id]}
      footer={gi === GROUPS.length - 1 ? t('Logging, plans, history, the exercise library and the basic stats are always on.') : null}>
      {shown.filter(m => m.group === g.id).map(m => (
        <Row key={m.id} icon={m.icon} iconTint={m.tint} title={mc[m.id][0]} subtitle={mc[m.id][1]} className="module-row" tour={'module-' + m.id}>
          <Switch aria-label={mc[m.id][0]} checked={isOn(S, m.id)} onChange={v => flip(m.id, v)} />
        </Row>
      ))}
      {g.id === 'body' && isOn(S, 'nutrition') && <Link className="btn" style={{ minHeight: 44 }} to="/nutrition">{t('Open nutrition diary')}</Link>}
    </Section>)}
  </div>
}

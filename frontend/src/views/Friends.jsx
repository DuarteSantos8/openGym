// Friends on the same server (docs/FRIENDS.md): opt-in list, QR code generation,
// cross-platform QR scanning (native ML Kit on iOS/Android, CameraScan + photo import on web/PWA/F-Droid),
// manual code entry, opt-in server search, incoming/outgoing requests, and privacy settings.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, baseLang } from '../lib/i18n.js'
import { fmtDaysAgo, fmtDate, todayISO } from '../lib/format.ts'
import { webScanner, scanCode, MODULE_MISSING } from '../lib/scan.js'
import {
  FRIEND_CATEGORIES, FRIEND_DEFAULTS, friendsOn, extractFriendCode,
  getFriends, saveFriendsSettings, discoverFriends, makeFriendCode, revokeFriendCode,
  lookupFriendCode, sendFriendRequest, answerFriendRequest, unblockFriend,
  getFriendChallenges,
  friendConsentWords, friendCategoryLabel, friendError,
} from '../lib/friends-api.ts'
import { Avatar, FlagPill } from '../components/TrainerMember.jsx'
import { CodeCard } from '../components/TrainerSheets.jsx'
import FriendChallenges from '../components/FriendChallenges.jsx'
import CameraScan from '../components/CameraScan.jsx'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, Switch, Button, SearchField, TextField } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'

const CAT_ICON = { metrics: 'gauge', plans: 'calendar', workouts: 'dumbbell', bodyweight: 'scale' }
const CAT_TINT = { metrics: 'var(--blue)', plans: 'var(--orange)', workouts: 'var(--green)', bodyweight: 'var(--teal)' }

export function FriendScopeSwitches({ scopes, onChange }) {
  return FRIEND_CATEGORIES.map(cat => (
    <Row key={cat} icon={CAT_ICON[cat]} iconTint={CAT_TINT[cat]} title={friendCategoryLabel(cat)}>
      <Switch
        aria-label={friendCategoryLabel(cat)}
        checked={scopes?.[cat] === 'view'}
        onChange={on => onChange({ ...scopes, [cat]: on ? 'view' : 'off' })}
      />
    </Row>
  ))
}

function WeekDots({ week }) {
  if (!week) return null
  const total = Math.max(week.planned || 0, week.done || 0)
  if (!total) return null
  return <span className="tr-dots" aria-label={t('{0} of {1} this week', week.done, week.planned || week.done)}>
    {Array.from({ length: Math.min(total, 7) }, (_, i) => <i key={i} className={i < week.done ? 'on' : ''} />)}
  </span>
}

function metaLine(s, today) {
  if (!s || !('lastWorkout' in s)) {
    const labels = (s?.shares || []).map(friendCategoryLabel)
    return labels.length ? t('Shares: {0}', labels.join(', ')) : t('Shares nothing right now')
  }
  const parts = [s.lastWorkout ? t('Trained {0}', fmtDaysAgo(s.lastWorkout, today)) : t('No workout yet')]
  if (s.streak) parts.push(t('{0} wk streak', s.streak))
  return parts.join(' · ')
}

function InviteFriendSheet({ close, onChanged }) {
  const toast = useUI(s => s.toast)
  const [made, setMade] = useState(null)
  const [busy, setBusy] = useState(false)
  const create = () => {
    setBusy(true)
    makeFriendCode({ maxUses: 1, days: 7 })
      .then(res => { setMade(res); onChanged?.() })
      .catch(e => toast(friendError(e)))
      .finally(() => setBusy(false))
  }
  useEffect(() => { create() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <h3>{t('My friend code')}</h3>
    <p className="intg-lead">{t('Your friend scans this QR code or opens the link to send you a request. You confirm before anything is shared.')}</p>
    {made ? <>
      <CodeCard code={made.code} link={made.link} expires={made.expires} uses={made.maxUses > 1 ? made.maxUses : 0} />
      <p className="intg-lead">{t('This is the only time the code is shown. You can make a new one any time.')}</p>
    </> : <p className="muted small">{busy ? t('Loading…') : ''}</p>}
    <Button onClick={close}>{t('Done')}</Button>
  </>
}

function RequestConsentSheet({ target, code, defaults, consent, lang, close, done }) {
  const toast = useUI(s => s.toast)
  const [scopes, setScopes] = useState(defaults || FRIEND_DEFAULTS)
  const [busy, setBusy] = useState(false)
  const send = () => {
    setBusy(true)
    sendFriendRequest({ ...(code ? { code } : { userId: target.id }), scopes, consent, lang })
      .then(() => { close(); toast(t('Request sent to {0}', target.name)); done() })
      .catch(e => { setBusy(false); toast(friendError(e)) })
  }
  return <>
    <h3>{t('Add {0} as a friend?', target.name)}</h3>
    <Section title={t('{0} can see', target.name)} footer={t('Friends are always read-only. You can change this anytime.')}>
      <FriendScopeSwitches scopes={scopes} onChange={setScopes} />
    </Section>
    <p className="intg-lead">{friendConsentWords(consent)}</p>
    <Button variant="primary" disabled={busy} onClick={send}>{t('Send request')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close} disabled={busy}>{t('Cancel')}</Button>
  </>
}

function AcceptRequestSheet({ req, defaults, consent, lang, close, done }) {
  const toast = useUI(s => s.toast)
  const [scopes, setScopes] = useState(defaults || FRIEND_DEFAULTS)
  const [busy, setBusy] = useState(false)
  const accept = () => {
    setBusy(true)
    answerFriendRequest({ id: req.id, accept: true, scopes, consent, lang })
      .then(() => { close(); toast(t('You are now friends with {0}', req.friend.name)); done() })
      .catch(e => { setBusy(false); toast(friendError(e)) })
  }
  return <>
    <h3>{t('Accept {0}?', req.friend.name)}</h3>
    <Section title={t('{0} can see', req.friend.name)} footer={t('Friends are always read-only. You can change this anytime.')}>
      <FriendScopeSwitches scopes={scopes} onChange={setScopes} />
    </Section>
    <p className="intg-lead">{friendConsentWords(consent)}</p>
    <Button variant="primary" disabled={busy} onClick={accept}>{t('Accept')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close} disabled={busy}>{t('Cancel')}</Button>
  </>
}

function DiscoverSheet({ defaults, consent, lang, close, done }) {
  const openSheet = useUI(s => s.openSheet)
  const toast = useUI(s => s.toast)
  const [q, setQ] = useState('')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let gone = false
    const tm = setTimeout(() => {
      setLoading(true)
      discoverFriends(q)
        .then(r => { if (!gone) setUsers(r.users || []) })
        .catch(e => { if (!gone) toast(friendError(e)) })
        .finally(() => { if (!gone) setLoading(false) })
    }, 150)
    return () => { gone = true; clearTimeout(tm) }
  }, [q, toast])
  const pick = u => {
    close()
    openSheet(c => <RequestConsentSheet target={u} defaults={defaults} consent={consent} lang={lang} close={c} done={done} />)
  }
  return <>
    <h3>{t('Find friends')}</h3>
    <p className="intg-lead">{t('Only people who turned on “Findable on this server” show up here.')}</p>
    <SearchField value={q} onChange={setQ} placeholder={t('Search by name')} />
    <div style={{ height: 10 }} />
    {loading && <p className="muted small">{t('Loading…')}</p>}
    {!loading && !users.length && <p className="muted small">{t('No one found.')}</p>}
    {!loading && users.length > 0 && <Section>
      {users.map(u => (
        <Row key={u.id} title={u.name} accessory="chevron" onClick={() => pick(u)} />
      ))}
    </Section>}
    <Button onClick={close}>{t('Close')}</Button>
  </>
}

function FriendsSettingsSheet({ data, close, reload }) {
  const toast = useUI(s => s.toast)
  const [discoverable, setDiscoverable] = useState(!!data.discoverable)
  const [notifications, setNotifications] = useState(data.notifications !== false)
  const [defaults, setDefaults] = useState(data.defaults || FRIEND_DEFAULTS)
  const [busy, setBusy] = useState(false)
  const save = patch => {
    setBusy(true)
    saveFriendsSettings(patch)
      .then(() => { reload() })
      .catch(e => toast(friendError(e)))
      .finally(() => setBusy(false))
  }
  const toggleDiscover = v => { setDiscoverable(v); save({ discoverable: v }) }
  const toggleNotify = v => { setNotifications(v); save({ notifications: v }) }
  const changeDefaults = next => { setDefaults(next); save({ defaults: next }) }
  const unblock = u => unblockFriend(u.id).then(() => { toast(t('{0} unblocked', u.name)); reload() }).catch(e => toast(friendError(e)))
  const turnOff = () => {
    confirmSheet({
      title: t('Turn off Friends?'),
      message: t('This immediately ends all your friendships and cancels pending requests and codes.'),
      confirmText: t('Turn off'),
      danger: true,
      onConfirm: () => {
        saveFriendsSettings({ enabled: false })
          .then(() => { close(); toast(t('Friends turned off')); reload() })
          .catch(e => toast(friendError(e)))
      },
    })
  }
  return <>
    <h3>{t('Friends settings')}</h3>
    <Section title={t('Privacy')} footer={t('Leave this off if you only want to connect using your QR code.')}>
      <Row icon="search" iconTint="var(--blue)" title={t('Findable on this server')} subtitle={t('Let others find your name in search')}>
        <Switch aria-label={t('Findable on this server')} checked={discoverable} disabled={busy} onChange={toggleDiscover} />
      </Row>
      <Row icon="bell" iconTint="var(--orange)" title={t('Friend notifications')} subtitle={t('Requests, kudos and challenge invites')}>
        <Switch aria-label={t('Friend notifications')} checked={notifications} disabled={busy} onChange={toggleNotify} />
      </Row>
    </Section>
    <Section title={t('Default sharing for new friends')} footer={t('You can adjust this for each friend individually.')}>
      <FriendScopeSwitches scopes={defaults} onChange={changeDefaults} />
    </Section>
    {(data.blocks || []).length > 0 && <Section title={t('Blocked')}>
      {data.blocks.map(b => (
        <Row key={b.user.id} title={b.user.name} subtitle={fmtDate(new Date(b.at).toISOString().slice(0, 10))}>
          <Button size="xs" variant="tinted" onClick={() => unblock(b.user)}>{t('Unblock')}</Button>
        </Row>
      ))}
    </Section>}
    {(data.codes || []).length > 0 && <Section title={t('Active invite codes')}>
      {data.codes.map(c => (
        <Row key={c.id} title={t('Valid until {0}', fmtDate(new Date(c.expires).toISOString().slice(0, 10)))}
          subtitle={t('{0} of {1} used', c.uses, c.maxUses)}>
          <Button size="xs" variant="plain" className="tr-danger" onClick={() => revokeFriendCode(c.id).then(reload).catch(e => toast(friendError(e)))}>{t('Revoke')}</Button>
        </Row>
      ))}
    </Section>}
    <Button variant="plain" className="tr-danger" onClick={turnOff}>{t('Turn off Friends')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close}>{t('Done')}</Button>
  </>
}

export default function Friends() {
  const nav = useNavigate()
  const loc = useLocation()
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const lang = baseLang(useStore(s => s.S?.lang) || 'en')
  const openSheet = useUI(s => s.openSheet)
  const toast = useUI(s => s.toast)

  const [data, setData] = useState(null)
  const [challenges, setChallenges] = useState([])
  const [loading, setLoading] = useState(true)
  const [codeInput, setCodeInput] = useState('')
  const [optInDiscover, setOptInDiscover] = useState(false)
  const handledCodeRef = useRef(null)

  const enabledOnServer = friendsOn(config, user)
  const today = data?.today || todayISO()

  const loadChallenges = useCallback(() => {
    if (!enabledOnServer) return
    getFriendChallenges(todayISO()).then(r => setChallenges(r.challenges || [])).catch(() => {})
  }, [enabledOnServer])

  const load = useCallback(() => {
    if (!enabledOnServer) { setLoading(false); return }
    setLoading(true)
    getFriends(todayISO())
      .then(res => {
        setData(res)
        if (res?.enabled) loadChallenges()
        else setChallenges([])
      })
      .catch(e => toast(friendError(e)))
      .finally(() => setLoading(false))
  }, [enabledOnServer, toast, loadChallenges])

  useEffect(() => { load() }, [load])

  const openLookup = useCallback(raw => {
    const code = extractFriendCode(raw)
    if (!code) { toast(t('That does not look like a friend code.')); return }
    lookupFriendCode(code)
      .then(prev => {
        openSheet(c => (
          <RequestConsentSheet
            target={prev.user}
            code={code}
            defaults={prev.defaults || data?.defaults || FRIEND_DEFAULTS}
            consent={prev.consent}
            lang={lang}
            close={c}
            done={load}
          />
        ))
      })
      .catch(e => toast(friendError(e)))
  }, [data?.defaults, lang, load, openSheet, toast])

  // Handle QR deep link: /#/friends?code=FR-XXXXX-XXXXX
  useEffect(() => {
    if (!enabledOnServer || !data?.enabled) return
    const p = new URLSearchParams(loc.search)
    const raw = p.get('code')
    if (!raw || handledCodeRef.current === raw) return
    handledCodeRef.current = raw
    nav('/friends', { replace: true })
    openLookup(raw)
  }, [enabledOnServer, data?.enabled, loc.search, nav, openLookup])

  const startScan = async () => {
    const useWeb = await webScanner()
    if (!useWeb) {
      try {
        const res = await scanCode()
        if (res?.value) openLookup(res.value)
        return
      } catch (e) {
        if (e?.message !== MODULE_MISSING) {
          toast(e?.message === 'permission-denied' ? t('Camera access is blocked. Allow it in your phone settings.') : t('Could not scan a QR code.'))
          return
        }
      }
    }
    openSheet(close => (
      <>
        <h3>{t('Scan friend QR code')}</h3>
        <CameraScan
          importPhoto
          onFound={res => { close(); openLookup(res.value) }}
          onImportError={msg => toast(msg || t('No QR code found in that image.'))}
          onCancel={close}
        />
      </>
    ))
  }

  const enableFriends = () => {
    saveFriendsSettings({ enabled: true, discoverable: optInDiscover, defaults: FRIEND_DEFAULTS })
      .then(() => { toast(t('Friends turned on')); load() })
      .catch(e => toast(friendError(e)))
  }

  if (!enabledOnServer) {
    return <div className="page">
      <div className="ph">
        <button className="iconbtn" data-back="/stats" onClick={() => nav('/stats')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
        <h1>{t('Friends')}</h1>
      </div>
      <p className="muted">{t('Friends are off on this server.')}</p>
    </div>
  }

  return <div className="page">
    <div className="ph">
      <button className="iconbtn" data-back="/stats" onClick={() => nav('/stats')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <h1 style={{ flex: 1 }}>{t('Friends')}</h1>
      {data?.enabled && <button className="iconbtn" onClick={() => openSheet(c => <FriendsSettingsSheet data={data} close={c} reload={load} />)} aria-label={t('Friends settings')}><Icon name="gear" /></button>}
    </div>

    {loading && !data && <p className="muted small">{t('Loading…')}</p>}

    {data && !data.enabled && <div className="card fr-optin">
      <Icon name="people" style={{ fontSize: 36, color: 'var(--mint)' }} />
      <h2>{t('Train with friends')}</h2>
      <p>{t('Connect with people on this server to see each other’s plan, recent workouts and progress. Always read-only, and you choose what you share with each friend.')}</p>
      <Section>
        <Row icon="search" iconTint="var(--blue)" title={t('Findable on this server')} subtitle={t('Optional. Leave off to connect only by QR code.')}>
          <Switch aria-label={t('Findable on this server')} checked={optInDiscover} onChange={setOptInDiscover} />
        </Row>
      </Section>
      <Button variant="primary" icon="people" onClick={enableFriends}>{t('Turn on Friends')}</Button>
    </div>}

    {data?.enabled && <>
      <div className="fr-actions">
        <Button variant="tinted" icon="qr" onClick={() => openSheet(c => <InviteFriendSheet close={c} onChanged={load} />)}>{t('My QR')}</Button>
        <Button variant="tinted" icon="camera" onClick={startScan}>{t('Scan QR')}</Button>
        <Button variant="tinted" icon="search" onClick={() => openSheet(c => <DiscoverSheet defaults={data.defaults} consent={data.consent} lang={lang} close={c} done={load} />)}>{t('Find')}</Button>
      </div>

      <Section title={t('Enter a code')}>
        <div className="fr-code-row">
          <TextField
            value={codeInput}
            onChange={e => setCodeInput(e.target.value)}
            placeholder="FR-XXXXX-XXXXX"
            aria-label={t('Friend code')}
          />
          <Button size="sm" variant="primary" disabled={!codeInput.trim()} onClick={() => openLookup(codeInput)}>{t('Check')}</Button>
        </div>
      </Section>

      {(data.incoming || []).length > 0 && <Section title={t('Friend requests')}>
        {data.incoming.map(r => (
          <div key={r.id} className="lrow tr-req">
            <Avatar id={r.friend.id} name={r.friend.name} size={34} />
            <span className="lrow-m">
              <span className="lrow-t">{r.friend.name}</span>
              <span className="lrow-s">{t('Wants to connect')}</span>
            </span>
            <Button size="xs" variant="tinted" onClick={() => openSheet(c => <AcceptRequestSheet req={r} defaults={data.defaults} consent={data.consent} lang={lang} close={c} done={load} />)}>{t('Accept')}</Button>
            <Button size="xs" variant="plain" className="dim" onClick={() => answerFriendRequest({ id: r.id, accept: false }).then(() => { toast(t('Declined')); load() }).catch(e => toast(friendError(e)))}>{t('Decline')}</Button>
          </div>
        ))}
      </Section>}

      {(data.outgoing || []).length > 0 && <Section title={t('Sent requests')}>
        {data.outgoing.map(r => (
          <div key={r.id} className="lrow tr-req">
            <Avatar id={r.friend.id} name={r.friend.name} size={34} />
            <span className="lrow-m">
              <span className="lrow-t">{r.friend.name}</span>
              <span className="lrow-s">{t('Waiting for an answer')}</span>
            </span>
            <Button size="xs" variant="plain" className="dim" onClick={() => answerFriendRequest({ id: r.id, accept: false }).then(() => { toast(t('Request cancelled')); load() }).catch(e => toast(friendError(e)))}>{t('Cancel')}</Button>
          </div>
        ))}
      </Section>}

      {challenges.length > 0 && <FriendChallenges challenges={challenges} onChanged={loadChallenges} />}

      <Section title={t('Your friends')}>
        {!data.friends.length && <p className="muted small" style={{ padding: '12px 14px', margin: 0 }}>{t('No friends yet. Show your QR code or scan theirs to connect.')}</p>}
        {data.friends.map(f => {
          const flags = f.summary?.flags || []
          return <div key={f.id} className="tr-row">
            <button className="tr-row-b" onClick={() => nav('/friends/' + encodeURIComponent(f.friend.id))}>
              <Avatar id={f.friend.id} name={f.friend.name} />
              <span className="tr-row-m">
                <span className="tr-row-t">{f.friend.name}</span>
                <span className="tr-row-s">{metaLine(f.summary, today)}</span>
                {flags.length > 0 && <span className="tr-flags">{flags.slice(0, 2).map(fl => <FlagPill key={fl.kind} f={fl} exNames={f.customEx} />)}</span>}
              </span>
              <WeekDots week={f.summary?.week} />
              <Icon name="chevronRight" className="tr-row-c" />
            </button>
          </div>
        })}
      </Section>
    </>}
  </div>
}

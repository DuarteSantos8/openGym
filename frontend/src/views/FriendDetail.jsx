// One friend's read-only view (docs/FRIENDS.md): reuses TrainerMember for overview, workouts,
// expandable routines (with Copy to my routines), and optional body weight. Also lets you edit
// what you share with this friend, preview what they see, remove or block them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, baseLang } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import { registerCustom } from '../lib/exercises.ts'
import { isOn } from '../lib/modules.js'
import { setOverlayBack } from '../lib/back.js'
import {
  FRIEND_CATEGORIES, friendsOn, friendSharesNothing, getFriendProfile, getFriendPreview, getFriendsSettings,
  updateFriendScopes, removeFriend, blockFriend, copyFriendRoutineToState,
  toggleFriendKudos, getFriendChallenges, getFriendCompare,
  friendConsentWords, friendError,
} from '../lib/friends-api.ts'
import TrainerMember from '../components/TrainerMember.jsx'
import FriendCompare from '../components/FriendCompare.jsx'
import FriendChallenges, { NewChallengeSheet } from '../components/FriendChallenges.jsx'
import { FriendScopeSwitches } from './Friends.jsx'
import { confirmSheet } from '../sheets.jsx'
import { Section, Segmented, Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'

function SharingSheet({ friendshipId, friendName, initialScopes, close, onSaved, onPreview }) {
  const toast = useUI(s => s.toast)
  const lang = baseLang(useStore(s => s.S?.lang) || 'en')
  const [scopes, setScopes] = useState(initialScopes)
  const [consent, setConsent] = useState(null)
  const [loadErr, setLoadErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const loadConsent = useCallback(() => {
    setLoadErr(null)
    getFriendsSettings()
      .then(r => setConsent(r.consent))
      .catch(e => setLoadErr(friendError(e)))
  }, [])
  useEffect(() => { loadConsent() }, [loadConsent])
  const save = () => {
    setBusy(true)
    updateFriendScopes({ id: friendshipId, scopes, consent, lang })
      .then(() => { close(); toast(t('Sharing updated')); onSaved(scopes) })
      .catch(e => {
        setBusy(false)
        if (e?.data?.code === 'consent-outdated' && e?.data?.consent) setConsent(e.data.consent)
        toast(friendError(e))
      })
  }
  const nothing = friendSharesNothing(scopes)
  return <>
    <h3>{t('What {0} sees', friendName)}</h3>
    <Section footer={t('Changes apply right away. Friends can never edit your data.')}>
      <FriendScopeSwitches scopes={scopes} onChange={setScopes} disabled={busy} />
    </Section>
    {loadErr ? <>
      <p className="intg-lead">{loadErr}</p>
      <Button variant="tinted" onClick={loadConsent}>{t('Try again')}</Button>
      <div style={{ height: 8 }} />
    </> : <>
      <p className="intg-lead">{friendConsentWords(consent)}</p>
      {nothing && <p className="intg-problem" role="alert" style={{ marginBottom: 10 }}>{t('Share at least one thing, or cancel.')}</p>}
      <Button variant="primary" disabled={busy || !consent || nothing} onClick={save}>{t('Save')}</Button>
      <div style={{ height: 8 }} />
    </>}
    <Button variant="tinted" icon="magnifier" disabled={busy} onClick={() => { close(); onPreview() }}>{t('See what {0} sees', friendName)}</Button>
    <div style={{ height: 8 }} />
    <Button disabled={busy} onClick={close}>{t('Cancel')}</Button>
  </>
}

function FriendDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const update = useStore(s => s.update)
  const openSheet = useUI(s => s.openSheet)
  const toast = useUI(s => s.toast)

  const [data, setData] = useState(null)
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [mode, setMode] = useState('profile')
  const [challenges, setChallenges] = useState([])
  const [cmpData, setCmpData] = useState(null)
  const [kudosPending, setKudosPending] = useState({})
  const reqGen = useRef(0)
  const chGen = useRef(0)
  const pendingKudosRef = useRef(new Set())
  const challengeOpenRef = useRef(false)

  const loadChallenges = useCallback(() => {
    if (!id) return
    const gen = ++chGen.current
    getFriendChallenges(todayISO())
      .then(r => { if (gen === chGen.current) setChallenges((r.challenges || []).filter(c => c.peer?.id === id)) })
      .catch(e => { if (gen === chGen.current) toast(friendError(e)) })
  }, [id, toast])

  const load = useCallback(() => {
    if (!id) return
    const gen = ++reqGen.current
    pendingKudosRef.current.clear()
    challengeOpenRef.current = false
    setKudosPending({})
    setLoading(true)
    setCmpData(null)
    getFriendProfile(id, { today: todayISO() })
      .then(d => { if (gen === reqGen.current) setData({ ...d, member: d.friend }) })
      .catch(e => { if (gen === reqGen.current) { toast(friendError(e)); nav('/friends', { replace: true }) } })
      .finally(() => { if (gen === reqGen.current) setLoading(false) })
    loadChallenges()
  }, [id, nav, toast, loadChallenges])

  useEffect(() => {
    load()
    return () => { reqGen.current++; chGen.current++; pendingKudosRef.current.clear(); challengeOpenRef.current = false }
  }, [load])

  useEffect(() => {
    if (!preview) return
    setOverlayBack(() => { setPreview(null); return true })
    return () => setOverlayBack(null)
  }, [preview])

  const loadMore = () => {
    if (!data?.workouts?.next) return
    const gen = reqGen.current
    setMore(true)
    getFriendProfile(id, { today: data.today || todayISO(), before: data.workouts.next })
      .then(next => {
        if (gen !== reqGen.current) return
        setData(prev => {
          if (!prev) return prev
          const seenW = new Set((prev.workouts?.list || []).map(w => String(w.id)))
          const mergedList = [...(prev.workouts?.list || []), ...(next.workouts?.list || []).filter(w => !seenW.has(String(w.id)))]
          const seenC = new Set((prev.customEx || []).map(c => String(c.id)))
          return {
            ...prev,
            workouts: {
              list: mergedList,
              next: next.workouts?.next || null,
            },
            kudos: { ...(prev.kudos || {}), ...(next.kudos || {}) },
            customEx: [...(prev.customEx || []), ...(next.customEx || []).filter(c => !seenC.has(String(c.id)))],
          }
        })
      })
      .catch(e => { if (gen === reqGen.current) toast(friendError(e)) })
      .finally(() => { if (gen === reqGen.current) setMore(false) })
  }

  const onKudos = (workout, kind) => {
    if (!data) return
    const wid = String(workout.id)
    if (pendingKudosRef.current.has(wid)) return
    const gen = reqGen.current
    pendingKudosRef.current.add(wid)
    setKudosPending(prev => ({ ...prev, [wid]: true }))
    toggleFriendKudos({ friendId: data.friend.id, workoutId: wid, kind })
      .then(res => {
        if (gen !== reqGen.current) return
        setData(prev => prev ? ({
          ...prev,
          kudos: { ...(prev.kudos || {}), [wid]: res.reactions || [] },
        }) : prev)
      })
      .catch(e => { if (gen === reqGen.current) toast(friendError(e)) })
      .finally(() => {
        pendingKudosRef.current.delete(wid)
        if (gen === reqGen.current) {
          setKudosPending(prev => {
            if (!prev[wid]) return prev
            const next = { ...prev }
            delete next[wid]
            return next
          })
        }
      })
  }

  const openNewChallenge = async () => {
    if (!data || challengeOpenRef.current) return
    const gen = reqGen.current
    challengeOpenRef.current = true
    try {
      let lifts = cmpData?.commonLifts || []
      let ex = cmpData?.customEx || data.customEx || []
      if (!cmpData) {
        try {
          const fetched = await getFriendCompare(data.friend.id, todayISO())
          if (gen !== reqGen.current) return
          setCmpData(fetched)
          lifts = fetched.commonLifts || []
          ex = fetched.customEx || ex
        } catch { /* fall back gracefully without e1rm lifts */ }
      }
      if (gen !== reqGen.current) return
      openSheet(c => (
        <NewChallengeSheet
          friend={data.friend}
          commonLifts={lifts}
          customEx={ex}
          close={c}
          done={loadChallenges}
        />
      ))
    } finally {
      if (gen === reqGen.current) challengeOpenRef.current = false
    }
  }

  const copyRoutine = routine => {
    let copiedName = routine.name
    let nextCustom = null
    update(s => {
      const res = copyFriendRoutineToState(s, routine, data?.customEx || [], data?.unit || 'kg')
      copiedName = res.name
      nextCustom = s.customEx
    })
    if (Array.isArray(nextCustom)) registerCustom(nextCustom)
    toast(t('Copied “{0}” to your routines', copiedName))
  }

  const openSharing = () => {
    if (!data) return
    openSheet(c => (
      <SharingSheet
        friendshipId={data.friendshipId}
        friendName={data.friend.name}
        initialScopes={data.myScopes}
        close={c}
        onSaved={scopes => setData(d => ({ ...d, myScopes: scopes }))}
        onPreview={() => {
          getFriendPreview(data.friendshipId, todayISO())
            .then(setPreview)
            .catch(e => toast(friendError(e)))
        }}
      />
    ))
  }

  const doRemove = () => {
    confirmSheet({
      title: t('Remove {0}?', data.friend.name),
      message: t('Neither of you will see the other’s training anymore.'),
      confirmText: t('Remove'),
      danger: true,
      onConfirm: () => {
        removeFriend(data.friendshipId)
          .then(() => { toast(t('{0} removed', data.friend.name)); nav('/friends', { replace: true }) })
          .catch(e => toast(friendError(e)))
      },
    })
  }

  const doBlock = () => {
    confirmSheet({
      title: t('Block {0}?', data.friend.name),
      message: t('This removes the friendship and hides both of you from each other. Unblocking later will not restore the friendship.'),
      confirmText: t('Block'),
      danger: true,
      onConfirm: () => {
        blockFriend(data.friend.id)
          .then(() => { toast(t('{0} blocked', data.friend.name)); nav('/friends', { replace: true }) })
          .catch(e => toast(friendError(e)))
      },
    })
  }

  if (loading && !data) {
    return <div className="narrow">
      <div className="fr-head">
        <button className="iconbtn" data-back="/friends" onClick={() => nav('/friends')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
        <h1>{t('Friend')}</h1>
      </div>
      <p className="muted small">{t('Loading…')}</p>
    </div>
  }

  if (!data) return null

  if (preview) {
    return <div className="narrow">
      <TrainerMember
        d={preview}
        preview
        expandRoutines
        notSharedCategories={FRIEND_CATEGORIES}
        backTo=""
        onBack={() => setPreview(null)}
      />
    </div>
  }

  return <div className="narrow">
    <div style={{ margin: '0 0 12px' }}>
      <Segmented
        className="tr-tabs seg-scroll"
        ariaLabel={t('Friend sections')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'profile', label: t('Profile') },
          { value: 'compare', label: t('Compare') },
          { value: 'challenges', label: t('Challenges') },
        ]}
      />
    </div>
    {mode === 'profile' && <TrainerMember
      d={data}
      subtitle={t('Friend')}
      notSharedCategories={FRIEND_CATEGORIES}
      backTo="/friends"
      onBack={() => nav('/friends')}
      onCopyRoutine={copyRoutine}
      onKudos={onKudos}
      kudosPending={kudosPending}
      onMore={data.workouts?.next ? loadMore : undefined}
      more={more}
    />}
    {mode === 'compare' && <>
      <div className="fr-head">
        <button className="iconbtn" data-back="/friends" onClick={() => nav('/friends')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
        <h1>{data.friend.name}</h1>
      </div>
      <FriendCompare friend={data.friend} onData={setCmpData} />
    </>}
    {mode === 'challenges' && <>
      <div className="fr-head">
        <button className="iconbtn" data-back="/friends" onClick={() => nav('/friends')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
        <h1>{data.friend.name}</h1>
      </div>
      <div style={{ marginBottom: 12 }}>
        <Button variant="primary" icon="trophy" onClick={openNewChallenge}>{t('Challenge {0}', data.friend.name)}</Button>
      </div>
      {challenges.length > 0 ? (
        <FriendChallenges challenges={challenges} onChanged={loadChallenges} />
      ) : (
        <p className="tr-empty">{t('No challenges with {0} yet.', data.friend.name)}</p>
      )}
    </>}
    <div className="tr-foot-a" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
      <Button variant="tinted" size="sm" icon="shield" onClick={openSharing}>{t('What you share')}</Button>
      <Button variant="plain" size="sm" icon="signOut" className="tr-danger" onClick={doRemove}>{t('Remove friend')}</Button>
      <Button variant="plain" size="sm" className="tr-danger" onClick={doBlock}>{t('Block')}</Button>
    </div>
  </div>
}

export default function FriendDetailPage() {
  const config = useStore(s => s.config)
  const user = useStore(s => s.user)
  const S = useStore(s => s.S)
  if (!config) return <p className="muted small tr-pad">{t('Loading…')}</p>
  if (!friendsOn(config, user) || !isOn(S, 'friends')) return <Navigate to="/home" replace />
  return <FriendDetail />
}

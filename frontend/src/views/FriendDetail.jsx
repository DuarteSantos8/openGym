// One friend's read-only view (docs/FRIENDS.md): reuses TrainerMember for overview, workouts,
// expandable routines (with Copy to my routines), and optional body weight. Also lets you edit
// what you share with this friend, preview what they see, remove or block them.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, baseLang } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import {
  FRIEND_CATEGORIES, getFriendProfile, getFriendPreview, getFriendsSettings,
  updateFriendScopes, removeFriend, blockFriend, copyFriendRoutineToState,
  toggleFriendKudos, getFriendChallenges,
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
  const [busy, setBusy] = useState(false)
  useEffect(() => { getFriendsSettings().then(r => setConsent(r.consent)).catch(() => {}) }, [])
  const save = () => {
    setBusy(true)
    updateFriendScopes({ id: friendshipId, scopes, consent, lang })
      .then(() => { close(); toast(t('Sharing updated')); onSaved(scopes) })
      .catch(e => { setBusy(false); toast(friendError(e)) })
  }
  return <>
    <h3>{t('What {0} sees', friendName)}</h3>
    <Section footer={t('Changes apply right away. Friends can never edit your data.')}>
      <FriendScopeSwitches scopes={scopes} onChange={setScopes} />
    </Section>
    <p className="intg-lead">{friendConsentWords(consent)}</p>
    <Button variant="primary" disabled={busy || !consent} onClick={save}>{t('Save')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="tinted" icon="eye" onClick={() => { close(); onPreview() }}>{t('See what they see')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close}>{t('Cancel')}</Button>
  </>
}

export default function FriendDetail() {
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

  const loadChallenges = useCallback(() => {
    if (!id) return
    getFriendChallenges(todayISO())
      .then(r => setChallenges((r.challenges || []).filter(c => c.peer?.id === id)))
      .catch(() => {})
  }, [id])

  const load = useCallback(() => {
    if (!id) return
    setLoading(true)
    getFriendProfile(id, { today: todayISO() })
      .then(d => setData({ ...d, member: d.friend }))
      .catch(e => { toast(friendError(e)); nav('/friends', { replace: true }) })
      .finally(() => setLoading(false))
    loadChallenges()
  }, [id, nav, toast, loadChallenges])

  useEffect(() => { load() }, [load])

  const loadMore = () => {
    if (!data?.workouts?.next) return
    setMore(true)
    getFriendProfile(id, { today: data.today || todayISO(), before: data.workouts.next })
      .then(next => {
        setData(prev => ({
          ...prev,
          workouts: {
            list: [...(prev.workouts?.list || []), ...(next.workouts?.list || [])],
            next: next.workouts?.next || null,
          },
          customEx: [...(prev.customEx || []), ...(next.customEx || []).filter(c => !(prev.customEx || []).some(x => x.id === c.id))],
        }))
      })
      .catch(e => toast(friendError(e)))
      .finally(() => setMore(false))
  }

  const onKudos = (workout, kind) => {
    if (!data) return
    const wid = String(workout.id)
    toggleFriendKudos({ friendId: data.friend.id, workoutId: wid, kind })
      .then(res => {
        setData(prev => ({
          ...prev,
          kudos: { ...(prev?.kudos || {}), [wid]: res.reactions || [] },
        }))
      })
      .catch(e => toast(friendError(e)))
  }

  const openNewChallenge = () => {
    if (!data) return
    openSheet(c => (
      <NewChallengeSheet
        friend={data.friend}
        commonLifts={cmpData?.commonLifts || []}
        customEx={cmpData?.customEx || data.customEx || []}
        close={c}
        done={loadChallenges}
      />
    ))
  }

  const copyRoutine = routine => {
    let copiedName = routine.name
    update(s => {
      const res = copyFriendRoutineToState(s, routine, data?.customEx || [], data?.unit || 'kg')
      copiedName = res.name
    })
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
    return <div className="page">
      <div className="fr-head">
        <button className="iconbtn" data-back="/friends" onClick={() => nav('/friends')} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
        <h1>{t('Friend')}</h1>
      </div>
      <p className="muted small">{t('Loading…')}</p>
    </div>
  }

  if (!data) return null

  if (preview) {
    return <div className="page">
      <TrainerMember
        d={preview}
        preview
        notSharedCategories={FRIEND_CATEGORIES}
        onBack={() => setPreview(null)}
      />
    </div>
  }

  return <div className="page">
    <div style={{ margin: '0 0 12px' }}>
      <Segmented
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
      onBack={() => nav('/friends')}
      onCopyRoutine={copyRoutine}
      onKudos={onKudos}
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

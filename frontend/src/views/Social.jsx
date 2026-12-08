// Friends and ranks (docs/SOCIAL.md): your strength rank per lift, per muscle and overall, your
// friends on this server and what each of you shares, and a board to compare. Only a signed-in
// profile on a server with SOCIAL=on sees any of this (lib/social-api.js socialOn); everyone else
// gets a friendly line instead. Every number here comes from the server (api/social/rank.js).
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { exerciseNameFor } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.js'
import { fmtDate } from '../lib/format.js'
import { MUSCLE_NAME } from '../lib/muscles.js'
import { copyText } from '../lib/clipboard.js'
import { initialOf } from '../lib/avatar.js'
import {
  socialOn, getSocial, newFriendCode, requestFriend, acceptFriend, declineFriend, removeFriend, setFriendShare,
  getRanks, getFriend, getLeaderboard, getFeed, reactTo, tierName, tierOf, tierColor, tierProgress, tierLabel, muscleGroups, tierFills,
  boardRows, boardLifts, socialError, BOARD,
} from '../lib/social-api.js'
import { Button, Segmented, Section, Row, Switch, TextField, MenuButton } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import BodyMap from '../components/BodyMap.jsx'
import { EffortCard, effortRules } from '../components/Effort.jsx'
import CommentsSheet from '../components/CommentsSheet.jsx'
import { cardSocial, withBump, authorOf } from '../lib/social-feed.ts'
import { confirmSheet } from '../sheets.jsx'
import './Community.css'
import './Social.css'

const toast = msg => useUI.getState().toast(msg)
const muscleName = m => t(MUSCLE_NAME[m] || m)
// An exercise's name: someone's own exercise carries its name, the catalogue knows the rest.
const liftName = l => l?.name || exerciseNameFor(exOr(l?.exId || l?.id || l?.lift))
const num = n => (Math.round(Number(n) * 10) / 10).toString()

/** A small async loader: { data, error, loading, reload }. */
function useLoad(fn, deps) {
  const [st, setSt] = useState({ data: null, error: '', loading: true })
  const reload = useCallback(() => {
    setSt(s => ({ ...s, loading: true, error: '' }))
    return fn().then(data => setSt({ data, error: '', loading: false }), e => setSt(s => ({ ...s, error: socialError(e), loading: false })))
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [reload])
  return { ...st, reload, set: data => setSt({ data, error: '', loading: false }) }
}

/* ---------------------------------------------------------------- pieces */

export function TierBadge({ tier, size = 44 }) {
  return <span className="soc-badge" style={{ width: size, height: size, '--tier': tierColor(tier) }} aria-hidden="true">
    <Icon name={tier === 'legend' || tier === 'grandmaster' ? 'crown' : 'medal'} />
  </span>
}

function ScoreBar({ score, tier }) {
  return <span className="soc-bar" aria-hidden="true"><span style={{ width: Math.max(2, Math.min(100, (score || 0) / 10)) + '%', background: tierColor(tier) }} /></span>
}

function TierRow({ title, subtitle, score, tier, onClick }) {
  return <Row title={title} subtitle={subtitle} onClick={onClick} accessory={onClick ? 'chevron' : 'none'}
    value={<span className="soc-val"><span className="soc-tier" style={{ color: tierColor(tier) }}>{tierLabel(score)}</span><b>{score || 0}</b></span>}>
    <ScoreBar score={score} tier={tier} />
  </Row>
}

function Face({ name }) {
  return <span className="soc-face" aria-hidden="true">{initialOf(name || '?')}</span>
}

function Hero({ overall, name }) {
  const p = tierProgress(overall?.score)
  return <div className="card soc-hero">
    <TierBadge tier={overall?.tier} size={64} />
    <div className="grow">
      {name && <div className="small dim">{name}</div>}
      <div className="soc-hero-tier" style={{ color: tierColor(overall?.tier) }}>{tierLabel(overall?.score)}</div>
      <div className="small">{t('{0} of 1000 points', String(overall?.score || 0))}</div>
      <ScoreBar score={p.frac * 1000} tier={overall?.tier} />
      {p.toNext != null && overall?.score > 0 && <div className="small dim">{t('{0} points to {1}', String(p.toNext), tierName(p.next))}</div>}
    </div>
  </div>
}

/** One muscle inside an open group: a small body with that muscle in its tier colour. */
function MuscleRow({ m, body }) {
  const color = m.tier ? tierColor(m.tier) : null
  return <div className={'soc-mrow' + (m.tier ? '' : ' none')} style={color ? { '--tier': color } : undefined}>
    <span className="soc-mmap" aria-hidden="true"><BodyMap className="bm-mini bm-rank" body={body} fills={color ? { [m.muscle]: color } : { [m.muscle]: 'var(--label-3)' }} /></span>
    <span className="grow">
      <span className="soc-mname">{muscleName(m.muscle)}</span>
      <span className="soc-mtier">{tierLabel(m.score)}</span>
      {m.tier && <ScoreBar score={tierProgress(m.score).frac * 1000} tier={m.tier} />}
    </span>
    {m.tier && <b className="soc-mscore">{m.score}</b>}
  </div>
}

/** A muscle group that opens into its muscles. */
function GroupRow({ g, body, open, onToggle }) {
  const color = g.tier ? tierColor(g.tier) : null
  return <div className={'soc-group' + (open ? ' open' : '') + (g.tier ? '' : ' none')} style={color ? { '--tier': color } : undefined}>
    <button type="button" className="soc-ghead" aria-expanded={open} onClick={onToggle}>
      <span className="soc-gmap" aria-hidden="true"><BodyMap className="bm-mini bm-rank" body={body} fills={Object.fromEntries(g.muscles.map(m => [m.muscle, color || 'var(--label-3)']))} /></span>
      <span className="grow">
        <span className="soc-gname">{g.name()}</span>
        <span className="soc-gtier">{tierLabel(g.score)}</span>
      </span>
      <Icon name="chevronDown" />
    </button>
    {open && <div className="soc-gbody">{g.muscles.map(m => <MuscleRow key={m.muscle} m={m} body={body} />)}</div>}
  </div>
}

// The set behind a rank, in the words of its standard: a lift, reps of your body, a hold, a run.
function liftNumbers(l, unit) {
  if (l.mode === 'pace' && l.km) return t('{0} km in {1} on {2}', num(l.km), fmtSec(l.sec), fmtDate(l.d))
  if (l.mode === 'hold' && l.sec) return t('{0} s on {1}', String(l.sec), fmtDate(l.d))
  if (l.mode === 'body' && l.r) return l.w > 0 ? t('{0} reps with {1} on {2}', String(l.r), num(l.w) + ' ' + unit, fmtDate(l.d)) : t('{0} reps on {1}', String(l.r), fmtDate(l.d))
  if (l.w) return t('{0} × {1} on {2}, about {3} for one', num(l.w) + ' ' + unit, String(l.r), fmtDate(l.d), num(l.e1rm) + ' ' + unit)
  return null
}
const fmtSec = s => {
  const v = Math.round(s || 0), h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), r = v % 60
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0')
}

/** Ranks, your own or a friend's. `numbers`: the set and body weight behind each lift are there. */
function RankList({ R, numbers }) {
  const [open, setOpen] = useState(null)
  if (!R) return null
  const body = R.sex === 'female' ? 'female' : 'male'
  const groups = muscleGroups(R.muscles)
  const strength = (R.lifts || []).filter(l => l.mode !== 'pace'), cardio = (R.lifts || []).filter(l => l.mode === 'pace')
  const liftRow = l => <TierRow key={l.lift} title={liftName(l)} score={l.score} tier={l.tier}
    subtitle={[numbers ? liftNumbers(l, R.unit) : null, !numbers || !liftNumbers(l, R.unit) ? (l.d ? fmtDate(l.d) : null) : null,
      l.conf === 'e' || l.conf === 'g' ? t('Estimated standard') : null].filter(Boolean).join(' · ') || null} />
  return <>
    <div className="card soc-body"><BodyMap body={body} fills={tierFills(R.muscles)} hits={(R.muscles || []).map(m => m.muscle)} className="soc-bodymap" /></div>
    <Section title={t('Muscles')}>
      <div className="soc-groups">
        {groups.map(g => <GroupRow key={g.id} g={g} body={body} open={open === g.id} onToggle={() => setOpen(o => (o === g.id ? null : g.id))} />)}
      </div>
    </Section>
    {strength.length > 0 && <Section title={t('Lifts')}>{strength.map(liftRow)}</Section>}
    {(cardio.length > 0 || R.cardio) && <Section title={t('Cardio')}>
      {R.cardio && <TierRow title={t('Cardio rank')} subtitle={t('Your best run, row or ride, against the times for its distance')} score={R.cardio.score} tier={R.cardio.tier} />}
      {cardio.map(liftRow)}
    </Section>}
  </>
}

/* ---------------------------------------------------------------- ranks */

function RanksTab() {
  const { data: R, error, loading } = useLoad(getRanks, [])
  if (loading && !R) return <div className="com-skel" aria-hidden="true"><span /><span /></div>
  if (error) return <p className="intg-problem" role="alert">{error}</p>
  if (!R) return null
  return <>
    <Hero overall={R.overall} />
    {R.bwDays == null && <p className="soc-note"><Icon name="scale" /> {t('Log a weigh-in to get ranked. Ranks read each lift against what you weighed that day.')}</p>}
    {R.bwDays != null && !R.lifts.length && <p className="soc-note"><Icon name="barbell" /> {t('Log any exercise with its weight, reps or time to get your first rank. Warm-ups do not count.')}</p>}
    {!R.sex && R.lifts.length > 0 && <p className="soc-note"><Icon name="info" /> {t('Set your sex in Settings, Profile, for a fairer rank. Until then the men’s standards are used.')}</p>}
    {R.bwDays > 14 && <p className="soc-note"><Icon name="scale" /> {t('Strength boards read each lift against a weigh-in. One older than {0} days is marked as not current.', '14')}</p>}
    <RankList R={R} numbers />
    <p className="small dim soc-foot">{t('Scores run from 1 to 1000 against published standards for your sex, age and body weight: Gold is a typical lifter, Grandmaster the top 5%. Each exercise counts its best set.')}</p>
  </>
}

/* ---------------------------------------------------------------- friends */

const SHARE_ROWS = () => [
  { key: 'ranks', icon: 'medal', title: t('Ranks'), sub: t('Your tiers and scores') },
  { key: 'workouts', icon: 'dumbbell', title: t('Workouts'), sub: t('Your last sessions and the sets in them') },
  { key: 'bodyweight', icon: 'scale', title: t('Body weight'), sub: t('With ranks: the lifts and body weight behind them') },
]

function FriendSheet({ id, close, onChanged }) {
  const { data: f, error, loading, set } = useLoad(() => getFriend(id), [id])
  const share = (key, value) => setFriendShare(id, { [key]: value })
    .then(() => { set({ ...f, youShare: { ...f.youShare, [key]: value } }); onChanged?.() })
    .catch(e => toast(socialError(e)))
  const remove = () => confirmSheet({
    title: t('Remove {0}?', f?.name || ''), message: t('You stop seeing each other’s training. You can add each other again with a code.'),
    confirmText: t('Remove'), danger: true,
    onConfirm: () => removeFriend(id).then(() => { close(); onChanged?.() }).catch(e => toast(socialError(e))),
  })
  if (loading && !f) return <div className="soc soc-sheet"><div className="com-skel" aria-hidden="true"><span /><span /></div></div>
  if (error) return <div className="soc soc-sheet"><p className="intg-problem" role="alert">{error}</p></div>
  if (!f) return null
  return <div className="soc soc-sheet">
    {f.ranks ? <Hero overall={f.ranks.overall} name={f.name} /> : <h2>{f.name}</h2>}
    {!f.ranks && <p className="small dim">{t('{0} does not share ranks with you.', f.name)}</p>}
    {Number.isFinite(f.week) && <p className="small">{t('{0} sessions this week', String(f.week))}</p>}
    {f.effort && <EffortCard effort={f.effort} mine={false} />}
    <RankList R={f.ranks} numbers={!!f.theyShare?.bodyweight} />
    {f.workouts && <Section title={t('Recent workouts')}>
      {f.workouts.length ? f.workouts.map((w, i) => <Row key={i} icon="dumbbell" iconTint="var(--acc)" title={w.name || t('Workout')}
        subtitle={[fmtDate(w.d), w.minutes ? t('{0} min', String(w.minutes)) : null, t('{0} sets', String(w.sets)), w.volume ? num(w.volume) + ' ' + f.unit : null, w.prs ? t('PRs: {0}', String(w.prs)) : null, w.points ? t('+{0} points', String(w.points)) : null].filter(Boolean).join(' · ')}>
        <span className="soc-ex">{w.entries.slice(0, 6).map((e, j) => <span key={j} className="small dim">{(e.name || exerciseNameFor(exOr(e.id)))}{e.best ? ` ${num(e.best.w)}×${e.best.r}` : ''}</span>)}</span>
      </Row>) : <Row title={t('No workouts yet. Everyone starts somewhere.')} />}
    </Section>}
    <Section title={t('What you share with {0}', f.name)}>
      {SHARE_ROWS().map(r => <Row key={r.key} icon={r.icon} iconTint="var(--blue)" title={r.title} subtitle={r.sub}>
        <Switch checked={!!f.youShare?.[r.key]} onChange={v => share(r.key, v)} />
      </Row>)}
    </Section>
    <Button variant="danger" icon="trash" onClick={remove}>{t('Remove friend')}</Button>
  </div>
}

function FriendsTab() {
  const { data, error, loading, reload, set } = useLoad(getSocial, [])
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [params] = useSearchParams()
  // A friend's link: #/social?code=FR-… fills the field.
  useEffect(() => { const c = params.get('code'); if (c) setCode(c) }, [params])
  const act = (p, msg) => { setBusy(true); return p.then(r => { set(r); if (msg) toast(msg) }).catch(e => toast(socialError(e))).finally(() => setBusy(false)) }
  const add = e => {
    e?.preventDefault()
    if (!code.trim()) return
    act(requestFriend(code.trim()).then(r => { setCode(''); toast(r.status === 'active' ? t('You are friends now.') : t('Asked. They see it next time they open Friends.')); return r }))
  }
  const open = f => useUI.getState().openSheet(close => <FriendSheet id={f.id} close={close} onChanged={reload} />)
  const copy = () => copyText(data.code).then(ok => toast(ok ? t('Copied') : data.code))
  const rotate = () => confirmSheet({
    title: t('Make a new code?'), message: t('Your old code stops working. Friends you have stay.'), confirmText: t('New code'),
    onConfirm: () => act(newFriendCode()),
  })
  if (loading && !data) return <div className="com-skel" aria-hidden="true"><span /><span /></div>
  if (error && !data) return <p className="intg-problem" role="alert">{error}</p>
  if (!data) return null
  return <>
    <Section title={t('Your friend code')} footer={t('Give it to a friend on this server. They add you with it, then you accept.')}>
      <div className="soc-code">
        <code>{data.code}</code>
        <Button size="sm" variant="tinted" icon="copy" onClick={copy}>{t('Copy')}</Button>
        <Button size="sm" icon="reset" onClick={rotate} aria-label={t('New code')} />
      </div>
    </Section>
    <Section title={t('Add a friend')}>
      <form className="soc-add" onSubmit={add}>
        <TextField value={code} onChange={e => setCode(e.target.value)} placeholder="FR-XXXXX-XXXXX" aria-label={t('Friend code')} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
        <Button type="submit" variant="primary" disabled={busy || !code.trim()}>{t('Add')}</Button>
      </form>
    </Section>
    {data.incoming.length > 0 && <Section title={t('Asking to be friends')}>
      {data.incoming.map(r => <Row key={r.id} title={r.name} subtitle={fmtDate(new Date(r.created).toISOString().slice(0, 10))}>
        <span className="soc-acts">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => act(acceptFriend(r.id), t('You are friends now.'))}>{t('Accept')}</Button>
          <Button size="sm" disabled={busy} onClick={() => act(declineFriend(r.id))}>{t('Decline')}</Button>
        </span>
      </Row>)}
    </Section>}
    {data.outgoing.length > 0 && <Section title={t('Waiting for them')}>
      {data.outgoing.map(r => <Row key={r.id} title={r.name} subtitle={t('Asked on {0}', fmtDate(new Date(r.created).toISOString().slice(0, 10)))}>
        <Button size="sm" disabled={busy} onClick={() => act(declineFriend(r.id))}>{t('Take back')}</Button>
      </Row>)}
    </Section>}
    <Section title={t('Friends')}>
      {data.friends.length ? data.friends.map(f => <Row key={f.id} title={f.name} accessory="chevron" onClick={() => open(f)}
        subtitle={f.theyShare.ranks ? null : t('{0} does not share ranks with you.', f.name)}><Face name={f.name} /></Row>)
        : <Row icon="person" iconTint="var(--grey)" title={t('No friends here yet')} subtitle={t('Share your code, or add theirs above.')} />}
    </Section>
  </>
}

/* ---------------------------------------------------------------- feed */

/** One session in the feed: tap it for the friend's page (your own opens its comments), bump it,
 *  open its comments. A server from before bumps and comments sends no `workout`: no buttons then. */
function FeedPost({ w, onFriend }) {
  const [card, setCard] = useState(() => cardSocial(w))
  const [busy, setBusy] = useState(false)
  useEffect(() => { setCard(cardSocial(w)) }, [w])
  const social = !!(w.owner && w.workout)
  const you = t('You')
  const comments = () => useUI.getState().openSheet(() => <CommentsSheet owner={w.owner} workout={w.workout}
    title={w.name || t('Workout')} by={w.mine ? you : w.by} onChange={setCard} />)
  // Shown at once, put back if the server says no.
  const bump = () => {
    if (busy) return
    const before = card, on = !card.bumped
    setCard(withBump(card, on))
    setBusy(true)
    reactTo(w.owner, w.workout, on).then(r => setCard(cardSocial({ social: r })))
      .catch(e => { setCard(before); toast(socialError(e)) }).finally(() => setBusy(false))
  }
  return <div className="card soc-post">
    <button type="button" className="soc-post-body" onClick={w.mine ? (social ? comments : undefined) : () => onFriend(w.friend)}>
      <span className="soc-post-top"><Face name={w.by} /><span className="grow"><b>{w.mine ? you : w.by}</b><span className="small dim">{fmtDate(w.d)}</span></span></span>
      <span className="soc-post-name">{w.name || t('Workout')}</span>
      <span className="small dim">{[w.minutes ? t('{0} min', String(w.minutes)) : null, t('{0} sets', String(w.sets)), w.volume ? num(w.volume) + ' ' + w.unit : null, w.prs ? t('PRs: {0}', String(w.prs)) : null].filter(Boolean).join(' · ')}</span>
      {w.points > 0 && <span className="soc-post-pts">{t('+{0} points', String(w.points))}</span>}
      <span className="soc-post-ex">{w.entries.slice(0, 6).map((e, j) => <span key={j} className="small">{e.name || exerciseNameFor(exOr(e.id))}{e.best ? ` · ${num(e.best.w)}×${e.best.r}` : ''}</span>)}</span>
    </button>
    {social && card.last && <button type="button" className="soc-post-last small" onClick={comments}>
      <b>{authorOf(card.last, you)}</b> <span>{card.last.text}</span>
    </button>}
    {social && <div className="soc-post-acts">
      {w.mine
        ? <span className="soc-bump soc-bump-count" aria-label={t('Fist bumps: {0}', String(card.bumps))}><Icon name="arm" /><span>{card.bumps}</span></span>
        : <button type="button" className={'soc-bump' + (card.bumped ? ' on' : '')} aria-pressed={card.bumped} disabled={busy} onClick={bump}
          aria-label={card.bumped ? t('Take back your fist bump') : t('Fist bump')}><Icon name="arm" /><span>{card.bumps || ''}</span></button>}
      <button type="button" className="soc-bump" onClick={comments} aria-label={t('Comments: {0}', String(card.comments))}>
        <Icon name="chat" /><span>{card.comments || ''}</span>
      </button>
    </div>}
  </div>
}

function FeedTab({ onFriends }) {
  const { data, error, loading, reload } = useLoad(getFeed, [])
  if (loading && !data) return <div className="com-skel" aria-hidden="true"><span /><span /></div>
  if (error) return <p className="intg-problem" role="alert">{error}</p>
  if (!data) return null
  const open = id => useUI.getState().openSheet(close => <FriendSheet id={id} close={close} onChanged={reload} />)
  const mine = data.me && <EffortCard effort={data.me} />
  // Your own sessions are in the feed too (for their bumps and comments); the hint stays until a friend's is.
  const none = !data.items.some(w => !w.mine) && <div className="empty com-empty"><div className="ico"><Icon name="person" /></div>
    <p>{t('Nothing from your friends in the last 30 days. Their workouts show up here when they share them with you.')}</p>
    <Button size="sm" variant="tinted" onClick={onFriends}>{t('Add a friend')}</Button>
  </div>
  return <div className="soc-feed">
    {mine}
    {none}
    {data.items.map((w, i) => <FeedPost key={w.workout ? w.owner + ':' + w.workout : i} w={w} onFriend={open} />)}
  </div>
}

/* ---------------------------------------------------------------- board */

function BoardTab() {
  const { data, error, loading } = useLoad(getLeaderboard, [])
  const [board, setBoard] = useState('overall')
  const [kind, key] = board.split(':')
  if (loading && !data) return <div className="com-skel" aria-hidden="true"><span /><span /></div>
  if (error) return <p className="intg-problem" role="alert">{error}</p>
  if (!data) return null
  const rows = boardRows(data.rows, board)
  const strength = board !== 'week' && board !== 'points'
  const lifts = boardLifts(data.rows)
  const liftOpts = lifts.map(l => ({ value: 'lift:' + l.id, label: liftName(l) }))
  const muscleOpts = BOARD.map(m => ({ value: 'muscle:' + m, label: muscleName(m) }))
  return <>
    <div className="soc-boards">
      <Segmented value={kind === 'lift' || kind === 'muscle' ? kind : board} onChange={v => setBoard(v === 'lift' ? 'lift:' + (lifts[0]?.id || '0043') : v === 'muscle' ? 'muscle:chest' : v)}
        options={[{ value: 'overall', label: t('Overall') }, { value: 'lift', label: t('Lift') }, { value: 'muscle', label: t('Muscle') }, { value: 'cardio', label: t('Cardio') }, { value: 'points', label: t('Points') }]} />
      {kind === 'lift' && <MenuButton title={t('Lift')} value={board} options={liftOpts} onChange={setBoard} />}
      {kind === 'muscle' && <MenuButton title={t('Muscle')} value={board} options={muscleOpts} onChange={setBoard} />}
    </div>
    <div className="card soc-board" role="list">
      {rows.map(r => {
        const tier = strength ? (board === 'overall' ? r.overall?.tier : board === 'cardio' ? r.cardio?.tier : tierOf(r.value)) : null
        // A pace needs no weigh-in, so a cardio row is never out of date.
        const stale = !r.fresh && board !== 'cardio' && !(kind === 'lift' && r.paces?.includes(key))
        return <div key={r.id} role="listitem" className={'soc-brow' + (r.me ? ' me' : '')}>
          <span className="soc-place">{r.place || '–'}</span>
          <Face name={r.name} />
          <span className="grow">
            <span className="soc-bname">{r.me ? t('You') : r.name}</span>
            {strength && r.value > 0 && <span className="small" style={{ color: tierColor(tier) }}>{tierName(tier)}{stale ? ' · ' + t('weigh-in not current') : ''}</span>}
            {!strength && r.value == null && <span className="small dim">{t('Does not share workouts')}</span>}
            {!strength && r.value != null && <span className="small dim soc-bstreak">{r.streak?.days > 0 && <><Icon name="flame" /> {t('{0} day streak', String(r.streak.days))} · </>}{t('{0} sessions this week', String(r.week || 0))}</span>}
          </span>
          <b className="soc-score">{r.value ?? '–'}</b>
        </div>
      })}
    </div>
    {rows.length < 2 && <p className="small dim soc-foot">{t('Only you so far. Friends who share their ranks with you show up here.')}</p>}
    {board === 'points' && <p className="small dim soc-foot">{effortRules()}</p>}
    {board !== 'cardio' && strength && <p className="small dim soc-foot">{t('Strength boards read each lift against a weigh-in. One older than {0} days is marked as not current.', String(data.freshDays))}</p>}
  </>
}

/* ---------------------------------------------------------------- page */

export default function Social() {
  const nav = useNavigate()
  const config = useStore(s => s.config)
  const user = useStore(s => s.user)
  const on = socialOn(config, user)
  const [params, setParams] = useSearchParams()
  const tab = ['feed', 'ranks', 'friends', 'board'].includes(params.get('tab')) ? params.get('tab') : params.get('code') ? 'friends' : 'feed'
  const setTab = v => setParams(p => { const n = new URLSearchParams(p); n.set('tab', v); return n }, { replace: true })

  if (!on) {
    return <div className="com soc">
      <div className="hdr"><div><h1>{t('Friends and ranks')}</h1></div></div>
      <div className="empty com-empty"><div className="ico"><Icon name="trophy" /></div>
        <p>{user && !user.guest ? t('Friends are off on this server.') : t('Sharing works once you are connected to a server.')}</p>
        <Button size="sm" variant="tinted" onClick={() => nav('/settings')}>{t('Settings')}</Button>
      </div>
    </div>
  }
  return <div className="com soc">
    <div className="hdr"><div className="grow"><h1>{t('Friends and ranks')}</h1>
      <div className="sub">{t('Your strength against your body weight, and your friends on this server.')}</div></div></div>
    <Segmented className="soc-tabs" value={tab} onChange={setTab}
      options={[{ value: 'feed', label: t('Feed'), icon: 'list' }, { value: 'ranks', label: t('Ranks'), icon: 'medal' }, { value: 'friends', label: t('Friends'), icon: 'person' }, { value: 'board', label: t('Board'), icon: 'trophy' }]} />
    {tab === 'feed' && <FeedTab onFriends={() => setTab('friends')} />}
    {tab === 'ranks' && <RanksTab />}
    {tab === 'friends' && <FriendsTab />}
    {tab === 'board' && <BoardTab />}
  </div>
}

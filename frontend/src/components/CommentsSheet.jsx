// The comments of one workout in the Friends feed (views/Social.jsx, docs/SOCIAL.md): who gave it
// a fist bump, every comment oldest first, and a box to write one. The server decides who may see
// and write (api/social/routes.js); a friend who stops sharing workouts with you takes the sheet
// with them on the next request. Text is shown as text, never as HTML.
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtAgo } from '../lib/format.js'
import { initialOf } from '../lib/avatar.js'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.js'
import { getComments, addComment, deleteComment, reactTo, socialError } from '../lib/social-api.js'
import { COMMENT_MAX, cardOf, canSend, commentLeft, authorOf, bumpersLine } from '../lib/social-feed.ts'
import Icon from './Icon.jsx'

/**
 * `owner`: 'me', or the friendship id. `workout`: the workout's key, from the feed. `title` and
 * `by`: the workout's name and who did it, for the top line. `onChange(card)`: the card's new
 * counts (lib/social-feed.ts CardSocial), after anything changed here.
 */
// The joined names of who bumped it, in the language of the app ("You, Ana and Ben").
const listOf = names => {
  try { return new Intl.ListFormat(document.documentElement.lang || undefined, { type: 'conjunction' }).format(names) }
  catch { return names.join(', ') }
}

export default function CommentsSheet({ owner, workout, title, by, onChange }) {
  const [th, setTh] = useState(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)
  const listRef = useRef(null)
  const onFocus = useSheetKeyboard(inputRef)
  // A workout that went out of sight (they stopped sharing, or are no longer friends) says so.
  const gone = e => ((e?.code || e?.data?.code) === 'not-found' ? t('You cannot see this workout any more.') : socialError(e))
  const show = useCallback(next => { setTh(next); onChange?.(cardOf(next)) }, [onChange])

  useEffect(() => {
    let live = true
    getComments(owner, workout).then(r => { if (live) setTh(r) }, e => { if (live) setError(gone(e)) })
    return () => { live = false }
  }, [owner, workout]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = e => {
    e?.preventDefault()
    if (!canSend(text) || busy) return
    setBusy(true)
    addComment(owner, workout, text.trim())
      .then(r => {
        show(r)
        setText('')
        requestAnimationFrame(() => listRef.current?.lastElementChild?.scrollIntoView?.({ block: 'nearest' }))
      })
      .catch(e => setError(gone(e)))
      .finally(() => setBusy(false))
  }
  const remove = id => {
    setBusy(true)
    deleteComment(owner, workout, id).then(show).catch(e => setError(gone(e))).finally(() => setBusy(false))
  }
  const bump = () => {
    if (!th || busy) return
    setBusy(true)
    reactTo(owner, workout, !th.bumped)
      .then(() => getComments(owner, workout))
      .then(show)
      .catch(e => setError(gone(e)))
      .finally(() => setBusy(false))
  }

  const you = t('You')
  const left = commentLeft(text)
  const bumpers = th ? bumpersLine(th.bumpers, { you, more: n => t('{0} more', String(n)), join: listOf }) : ''
  return <div className="soc soc-sheet soc-thread">
    <div className="soc-thread-head">
      <h3>{title}</h3>
      <span className="small dim">{by}</span>
    </div>
    {error && <p className="intg-problem" role="alert">{error}</p>}
    {!th && !error && <div className="com-skel" aria-hidden="true"><span /><span /></div>}
    {th && <>
      <div className="soc-thread-bumps">
        {!th.mine && <button type="button" className={'soc-bump' + (th.bumped ? ' on' : '')} aria-pressed={th.bumped} disabled={busy} onClick={bump}>
          <Icon name="arm" /><span>{t('Fist bump')}</span>
        </button>}
        <span className="small dim">{bumpers ? t('Fist bumps from {0}', bumpers) : th.mine ? t('No fist bumps yet.') : ''}</span>
      </div>
      <div className="soc-cmts" role="list" ref={listRef}>
        {th.comments.length ? th.comments.map(c => <div key={c.id} role="listitem" className="soc-cmt">
          <span className="soc-face" aria-hidden="true">{initialOf(c.by || '?')}</span>
          <div className="grow">
            <div className="soc-cmt-top"><b>{authorOf(c, you)}</b><span className="small dim">{fmtAgo(c.at)}</span></div>
            <p className="soc-cmt-text">{c.text}</p>
          </div>
          {c.canDelete && <button type="button" className="soc-cmt-del" aria-label={t('Delete')} disabled={busy} onClick={() => remove(c.id)}><Icon name="trash" /></button>}
        </div>) : <p className="small dim">{t('No comments yet. Say something nice.')}</p>}
      </div>
      <form className="soc-cmt-form" onSubmit={send}>
        <textarea ref={inputRef} className="field soc-cmt-input" value={text} rows={2} maxLength={COMMENT_MAX * 2}
          placeholder={t('Write a comment')} aria-label={t('Write a comment')} onFocus={onFocus}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
        <span className={'small soc-cmt-left' + (left < 0 ? ' over' : left <= 20 ? '' : ' dim')} aria-live="polite">{left <= 40 ? String(left) : ''}</span>
        <button type="submit" className="btn primary sm" disabled={busy || !canSend(text)}><span>{t('Send')}</span></button>
      </form>
    </>}
  </div>
}

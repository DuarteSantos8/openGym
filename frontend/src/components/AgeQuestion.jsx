// "How old are you?" (lib/age-policy.js) and the screens that follow an answer. One tap answers:
// four big buttons and one line saying why it is asked. Under 13 stops at a screen that says the
// app is for 13 and older, with a Back to the question, and nothing is stored. The other answers
// go to whoever asked (onAnswer), which stores the band (useStore setAgeBand).
//
// Asked on the sign-in screen before "Create new profile" or "Continue without account" go on
// (views/Login.jsx), once after sign-in for a profile that has no band yet (App.jsx), and from
// Settings → Account → Age range. There the question sits in a sheet that a swipe, Escape or Back
// closes, so "Under 13" does not stop inside it: it closes the sheet and sets the session's stop
// (useUI setAgeStop, lib/age-policy.js STOP_KEY), and App.jsx shows the stop screen over the
// whole app until another answer is given. Still nothing is stored for under 13.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import { ANSWERS } from '../lib/age-policy.js'
import { APP_NAME } from '../lib/brand.js'
import { exportBackupJson } from '../lib/backup-export.js'
import { useUI } from '../store/useUI.js'
import { Button } from './ui.jsx'
import './age-question.css'

// Literal t() calls, so check-source-strings.mjs sees every label.
const ANSWER_LABEL = {
  under13: () => t('Under 13'),
  young: () => t('13 to 15'),
  teen: () => t('16 or 17'),
  adult: () => t('18 or older'),
}

/** The band in words, as the question put it; "Not set" for none. */
export const bandLabel = band => (ANSWER_LABEL[band] && band !== 'under13' ? ANSWER_LABEL[band]() : t('Not set'))

/** The column the first-run screens sit in. */
export const AgePage = ({ children }) => <div className="narrow age-page">{children}</div>

/** Focus on the heading of each new step, so a screen reader hears that the screen changed. */
function useHeadingFocus(dep) {
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [dep])
  return ref
}

/**
 * The question. `onAnswer(band)` with 'young' | 'teen' | 'adult'; under 13 never reaches it.
 * `onBack`, when given, offers a way back to wherever it was asked from. `level`: the heading's
 * level, h1 on a screen of its own, h3 in a sheet. `onUnder13`, when given, takes the under-13
 * answer instead of the stop screen here (the sheet, see ageQuestionSheet). `stopped`: open on
 * the stop screen (App.jsx, for a session stopped there).
 */
export function AgeQuestion({ onAnswer, onBack, onUnder13, stopped = false, level = 1 }) {
  const [stop, setStop] = useState(stopped)
  const ref = useHeadingFocus(stop)
  const H = level === 3 ? 'h3' : 'h1'
  if (stop) return <div className="age-q" data-age="stop">
    <H tabIndex={-1} ref={ref}>{t('{0} is made for people 13 and older.', APP_NAME)}</H>
    <div className="age-q-do"><Button variant="primary" onClick={() => setStop(false)}>{t('Back')}</Button></div>
  </div>
  return <div className="age-q" data-age="ask">
    <H id="age-q-t" tabIndex={-1} ref={ref}>{t('How old are you?')}</H>
    <p className="age-q-why">{t('So we can set things up right for you. We only keep the age range.')}</p>
    <div className="age-q-list" role="group" aria-labelledby="age-q-t">
      {ANSWERS.map(a => <Button key={a} variant="tinted" data-answer={a}
        onClick={() => { if (a !== 'under13') onAnswer(a); else if (onUnder13) onUnder13(); else setStop(true) }}>{ANSWER_LABEL[a]()}</Button>)}
    </div>
    {onBack && <Button variant="ghost" className="dim" onClick={onBack}>{t('Back')}</Button>}
  </div>
}

/** Opens the question in a sheet (Settings → Account → Age range). "Under 13" leaves the sheet for
    the session's stop screen (App.jsx), which no swipe or Back takes away. */
export function ageQuestionSheet(onAnswer) {
  useUI.getState().openSheet(close => <AgeQuestion level={3} onAnswer={band => { close(); onAnswer(band) }}
    onUnder13={() => { useUI.getState().setAgeStop(true); useUI.getState().closeAll() }} />)
}

/** 13 to 15 on the way to an account: there is none for them, and the app still works here. */
export function YoungNoAccount({ onContinue }) {
  const ref = useHeadingFocus(0)
  return <div className="age-q" data-age="young">
    <h1 tabIndex={-1} ref={ref}>{t('Accounts start at 16')}</h1>
    <p className="age-q-why">{t('You can use {0} on this device without one. Your workouts stay on this device.', APP_NAME)}</p>
    <div className="age-q-do"><Button variant="primary" onClick={onContinue}>{t('Continue')}</Button></div>
  </div>
}

/**
 * Signed in, and the band says 13 to 15: an account from before the rule, or a band changed in
 * Settings. Nothing is deleted. The training is kept by a backup, which imports into this device
 * without an account (Settings → Data & backup); signing out and deleting the account are in
 * Settings → Account, the only settings route left open by App.jsx.
 */
export function YoungAccountNotice({ onReask }) {
  const nav = useNavigate()
  const ref = useHeadingFocus(0)
  return <div className="age-q" data-age="young-account">
    <h1 tabIndex={-1} ref={ref}>{t('Accounts start at 16')}</h1>
    <p className="age-q-note">{t('Nothing in your account has been deleted.')}</p>
    <p className="age-q-note">{t('Export a backup first. Then, in Account settings, sign out or delete the account. Without an account you can import the backup and keep training on this device.')}</p>
    <div className="age-q-do">
      <Button variant="primary" icon="share" onClick={exportBackupJson}>{t('Export backup')}</Button>
      <Button icon="personCircle" onClick={() => nav('/settings/account')}>{t('Open account settings')}</Button>
      <Button variant="ghost" className="dim" onClick={onReask}>{t('I picked the wrong age')}</Button>
    </div>
  </div>
}

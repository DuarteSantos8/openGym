import { useId } from 'react'
import { t, baseLang } from '../lib/i18n.js'
import { Row, Switch } from './ui.jsx'

// English-only hides the translated line without erasing the person's parentheses preference.
// Keep the explanation attached to its disabled control for both visual and screen-reader use.
export default function ExerciseNameSettings({ S, lang, update }) {
  const language = baseLang(lang)
  const englishOnly = S.enOnly?.[language] === true
  const descriptionId = useId()
  return <>
    <Row icon="globe" iconTint="var(--purple)" title={t('English exercise names')}
      subtitle={<span id={descriptionId}>{englishOnly
        ? t('Turn off English names only to change this setting.')
        : t('Show the English name in parentheses next to the translated one.')}</span>}>
      <Switch checked={S.enParens?.[language] ?? true} disabled={englishOnly}
        aria-label={t('English exercise names')} aria-describedby={descriptionId}
        onChange={v => update(s => { s.enParens = { ...(s.enParens || {}), [language]: v } })} />
    </Row>
    <Row icon="globe" iconTint="var(--purple)" title={t('English names only')}
      subtitle={t('Replace the translated names with the original English ones.')}>
      <Switch checked={englishOnly} aria-label={t('English names only')}
        onChange={v => update(s => { s.enOnly = { ...(s.enOnly || {}), [language]: v } })} />
    </Row>
  </>
}

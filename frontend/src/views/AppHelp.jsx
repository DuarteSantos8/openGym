import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Row, SearchField, Section } from '../components/ui.jsx'
import { helpMatches } from '../lib/app-help.js'
import { t } from '../lib/i18n.js'

export default function AppHelp({ ctx }) {
  const nav = useNavigate()
  const [question, setQuestion] = useState('')
  const matches = helpMatches(question, ctx)
  const open = hit => nav(hit.route, { state: hit.state })
  return <div className="narrow iv-app-help">
    <div className="sp-nav"><button className="sp-back" onClick={() => nav('/settings')}>{t('Settings')}</button></div>
    <h1 className="sp-root-title">{t('App help')}</h1>
    <SearchField type="search" aria-label={t('App help')} placeholder={t('Search…')} value={question}
      onChange={e => setQuestion(e.target.value)} onClear={() => setQuestion('')} maxLength={1000} />
    {matches.length > 0 && <Section>
      {matches.map(hit => <Row key={hit.route + hit.title} title={hit.title} subtitle={hit.steps.join(' › ')}
        accessory="chevron" onClick={() => open(hit)} />)}
    </Section>}
    {question.trim() && !matches.length && <p role="status">{t('No matching help found.')}</p>}
    {!matches.length && <Section>
      <Row title={t('Search settings')} accessory="chevron" onClick={() => nav('/settings')} />
      <Row title={t('Learn')} accessory="chevron" onClick={() => nav('/learn')} />
    </Section>}
  </div>
}

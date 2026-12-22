// The hosted service's privacy policy, terms and health data policy (lib/cloud/legal-text.js).
// Open to everyone, signed in or not and before the age question (App.jsx): someone has to be able
// to read them before deciding anything.
import { useNavigate } from 'react-router-dom'
import { t } from '../../lib/i18n.js'
import Icon from '../../components/Icon.jsx'
import { DRAFT_NOTE, LEGAL_PAGES, inline, legalState } from '../../lib/cloud/legal.js'
import LegalLinks from './LegalLinks.jsx'

const Text = ({ s }) => inline(s).map((x, i) => typeof x === 'string' ? x
  : x.b ? <strong key={i}>{x.b}</strong>
  : x.href ? <a key={i} href={x.href} target="_blank" rel="noopener">{x.a}</a>
  : <mark key={i}>{x.mark}</mark>)

function Block({ b }) {
  if (b.h) return <h2>{b.h}</h2>
  if (b.p) return <p><Text s={b.p} /></p>
  if (b.ul) return <ul>{b.ul.map((s, i) => <li key={i}><Text s={s} /></li>)}</ul>
  const [head, ...rows] = b.table
  // On a phone each row stands as its own block, with the column's name before each value.
  return <table>
    <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} data-label={head[j]}><Text s={c} /></td>)}</tr>)}</tbody>
  </table>
}

export default function Legal({ page, state = legalState() }) {
  const nav = useNavigate()
  const doc = Object.hasOwn(LEGAL_PAGES, page) ? LEGAL_PAGES[page] : null
  const back = () => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/home', { replace: true }) }
  return <article className="iv-legal" lang="en" dir="ltr">
    <button type="button" className="iconbtn" onClick={back} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
    {doc && state && <>
      <h1>{doc.title}</h1>
      <p className="iv-legal-date">{state.draft ? DRAFT_NOTE : 'Effective date: ' + state.date}</p>
      {doc.blocks.map((b, i) => <Block key={i} b={b} />)}
    </>}
    <LegalLinks />
  </article>
}

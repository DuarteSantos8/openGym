// Links to the hosted service's legal pages (Legal.jsx). Nothing while they are not out
// (lib/cloud/legal.js). `newTab`: from a form, so what was typed is still there afterwards.
import { t } from '../../lib/i18n.js'
import { legalState } from '../../lib/cloud/legal.js'
import './legal.css'

export const legalLinks = () => [['privacy', t('Privacy policy')], ['terms', t('Terms of service')], ['health', t('Health data policy')]]

export default function LegalLinks({ newTab = false }) {
  if (!legalState()) return null
  return <ul className="iv-legal-links">
    {legalLinks().map(([id, label]) => <li key={id}><a href={'#/legal/' + id} {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}>{label}</a></li>)}
  </ul>
}

// Settings → About in the hosted service: its legal pages, once they are out, and its contact.
import { t } from '../../lib/i18n.js'
import { Row } from '../../components/ui.jsx'
import { LEGAL_EMAIL, legalState } from '../../lib/cloud/legal.js'
import { legalLinks } from './LegalLinks.jsx'

export default function AboutLinks({ nav }) {
  return <>
    {legalState() && legalLinks().map(([id, label]) => <Row key={id} icon="info" iconTint="var(--grey)" title={label} accessory="chevron" onClick={() => nav('/legal/' + id)} />)}
    <Row icon="personCircle" iconTint="var(--blue)" title={t('Contact')} subtitle={LEGAL_EMAIL} accessory="chevron"
      onClick={() => { window.location.href = 'mailto:' + LEGAL_EMAIL }} />
  </>
}

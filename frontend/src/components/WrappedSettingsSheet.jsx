import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { Button, Row, Switch } from './ui.jsx'

export default function WrappedSettingsSheet({ close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  return <>
    <h3>{t('Settings')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Your year in openGym')}</div>
    <Row title={t('Body weight')}>
      <Switch aria-label={t('Body weight')} checked={S.wrappedBody !== false}
        onChange={v => update(s => { s.wrappedBody = v })} />
    </Row>
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </>
}

import { useId, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { Button, Segmented } from '../components/ui.jsx'
import BrandLogo from '../components/BrandLogo.jsx'
import LanguageChip from '../components/LanguageChip.jsx'
import { initialUnits } from '../lib/unit-setup.ts'
import './unit-setup.css'

const fields = [
  { key: 'unit', title: () => t('Weight unit'), options: [{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }] },
  { key: 'measureUnit', title: () => t('Measurement unit'), options: [{ value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }] },
  { key: 'speedUnit', title: () => t('Distance') + ' / ' + t('Speed unit'), options: [{ value: 'kmh', label: 'km / km/h' }, { value: 'mph', label: 'mi / mph' }] },
]

export default function UnitSetup() {
  const [choices, setChoices] = useState(() => initialUnits(navigator.language))
  const finish = useStore(s => s.finishUnitSetup)
  const id = useId()

  return (
    <main className="unit-setup">
      <LanguageChip />
      <header className="unit-setup-head">
        <BrandLogo size={34} />
        <h1>{t('Units & language')}</h1>
      </header>
      <div className="unit-setup-fields">
        {fields.map(field => (
          <section key={field.key} className="unit-setup-field">
            <h2 id={id + field.key}>{field.title()}</h2>
            <Segmented ariaLabelledby={id + field.key} options={[...field.options]}
              value={choices[field.key]}
              onChange={value => setChoices(old => ({ ...old, [field.key]: value }))} />
          </section>
        ))}
      </div>
      <footer className="unit-setup-foot">
        <Button variant="primary" onClick={() => finish(choices)}>{t('Continue')}</Button>
        <p className="muted small">{t('You can change it anytime in Settings.')}</p>
      </footer>
    </main>
  )
}

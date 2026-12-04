// Compact Tension Zone / Productive Hypertrophy Sets bar.
// Reuses StatBars.jsx (StackBar) so every Stats card, session sheet and workout summary
// shares the same bar geometry, legend tokens and dark/light contrast.
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { StackBar } from './StatBars.jsx'

export default function HypertrophyBar({ summary, kind = 'rir', compact = false, className = '' }) {
  if (!summary || !summary.totalSets) return null
  const { totalSets, productiveSets, yieldPct, peak, partial, low, assumed, rated, estimated } = summary
  const rpe = kind === 'rpe'
  const parts = [
    { key: 'peak', label: rpe ? t('Peak (8–10 RPE)') : t('Peak (0–2 RIR)'), n: peak, share: peak / totalSets, color: 'var(--acc)' },
    { key: 'partial', label: rpe ? t('Partial (6–7 RPE)') : t('Partial (3–4 RIR)'), n: partial, share: partial / totalSets, color: 'var(--gold-ink)' },
    { key: 'low', label: rpe ? t('Low (≤5 RPE)') : t('Low (5+ RIR)'), n: low, share: low / totalSets, color: 'var(--label-3)' },
    ...(assumed > 0 ? [{ key: 'assumed', label: t('Unrated'), n: assumed, share: assumed / totalSets, color: 'var(--label-2)', opacity: 0.45 }] : []),
  ]
  const pct = yieldPct != null ? Math.round(yieldPct * 100) : 0
  return <div className={'hyp-box' + (compact ? ' compact' : '') + (className ? ' ' + className : '')} data-hypertrophy-bar>
    <div className="hyp-head small">
      <span>
        <b>{fmtNum(productiveSets)}</b>{' '}
        {t('productive of {0} sets', totalSets)}{' '}
        <span className="dim">({pct}%)</span>
      </span>
      {estimated > 0 && <span className="dim">{rated > 0 ? t('incl. estimated') : t('estimated')}</span>}
    </div>
    <StackBar parts={parts} ariaLabel={t('Productive hypertrophy sets')}
      fmtValue={p => (p.n ? String(p.n) : '–')} />
  </div>
}

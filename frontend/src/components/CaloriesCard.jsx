import { useNavigate } from 'react-router-dom'
import { dayTotals, nutritionGoalsOf } from '../lib/nutrition.js'
import { fmtNum, todayISO } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import CardHead from './CardHead.jsx'
import { Button } from './ui.jsx'

export function CaloriesCard({ S }) {
  const nav = useNavigate()
  const today = todayISO()
  const totals = dayTotals(S, today)
  const goals = nutritionGoalsOf(S)
  const pct = goals.kcal > 0 ? Math.min(100, Math.round((totals.kcal / goals.kcal) * 100)) : 0
  const remaining = Math.max(0, goals.kcal - totals.kcal)

  return (
    <div className="card tap-host">
      <CardHead
        icon="flame"
        tint="var(--green)"
        title={t('Calories')}
        sub={totals.count ? t('{0} kcal remaining', fmtNum(remaining)) : t('Tap to log a meal or photo')}
        open={{ onClick: () => nav('/calories') }}
        action={<Button size="sm" icon="plus" onClick={() => nav('/calories')}>{t('Log')}</Button>}
      />
      <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
        <div className="big">
          {fmtNum(totals.kcal)}{' '}
          <span className="muted" style={{ fontSize: 'var(--fs-callout)' }}>/ {fmtNum(goals.kcal)} kcal</span>
        </div>
        <span className="dim small" style={{ marginInlineStart: 'auto' }}>{pct}%</span>
      </div>
      <div style={{ height: 6, borderRadius: 999, background: 'var(--bg-3, rgba(128,128,128,.2))', overflow: 'hidden', marginTop: 8 }}>
        <div style={{
          height: '100%',
          width: `${pct}%`,
          borderRadius: 999,
          background: totals.kcal > goals.kcal ? 'var(--orange, #f59e0b)' : 'var(--green, #22c55e)',
          transition: 'width .25s ease',
        }} />
      </div>
      <div className="row small muted" style={{ gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
        <span>{t('Protein')} <strong style={{ color: 'var(--text)' }}>{fmtNum(totals.protein)}g</strong> / {fmtNum(goals.protein)}g</span>
        <span>{t('Carbs')} <strong style={{ color: 'var(--text)' }}>{fmtNum(totals.carbs)}g</strong></span>
        <span>{t('Fat')} <strong style={{ color: 'var(--text)' }}>{fmtNum(totals.fat)}g</strong></span>
      </div>
    </div>
  )
}

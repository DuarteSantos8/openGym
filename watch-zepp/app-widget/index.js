// The shortcut card (app widget) in the watch's widget list: the week streak, big, lime once this
// week has a workout, and today's plan or a rest day; while a workout runs, its sets so far.
// A tap opens the app. It reads what the app saved last (lib/store.js), nothing more.
import * as ui from '@zos/ui'
import { getDeviceInfo } from '@zos/device'
import { push } from '@zos/router'
import { LocalStorage } from '@zos/storage'
import { getText } from '@zos/i18n'
import * as S from '../lib/session.js'
import { t, setLang } from '../lib/i18n.js'
import { C } from '../lib/theme.js'

function size () {
  try { if (typeof ui.getAppWidgetSize === 'function') return ui.getAppWidgetSize() } catch (e) { /* older firmware */ }
  const { width } = getDeviceInfo()
  const margin = Math.round(width / 15)
  return { w: width - margin * 2, h: 160, margin, radius: margin }
}

AppWidget({
  build () {
    let s = S.emptyState()
    try { const raw = new LocalStorage().getItem('og_state'); s = S.stateOf(raw ? JSON.parse(raw) : null) } catch (e) { /* nothing saved yet */ }
    const own = getText('lang')
    setLang((s.settings && s.settings.lang) || (own !== 'lang' ? own : 'en'))
    const { w, h, margin, radius } = size()
    const open = () => { try { push({ url: 'page/index' }) } catch (e) { /* the app opens from the list */ } }
    const add = (type, props) => {
      ui.createWidget(type, props).addEventListener(ui.event.CLICK_UP, open)
    }
    const label = (text, x, y, w, h, text_size, color) => add(ui.widget.TEXT, {
      x, y, w, h, text, text_size, color,
      align_h: ui.align.LEFT, align_v: ui.align.CENTER_V, text_style: ui.text_style.ELLIPSIS,
    })
    add(ui.widget.FILL_RECT, { x: margin, y: 0, w, h, radius, color: C.tile })
    let big, small, line
    if (s.workout) {
      const [done, all] = S.progress(s)
      big = done + '/' + all
      small = t('sets')
      line = s.workout.name || t('workout')
    } else {
      const st = s.streak || { weeks: 0, thisWeekDone: false }
      big = String(st.weeks)
      small = t('week_streak')
      const today = s.ready && s.ready.today
      line = !s.synced ? t('open_phone_once') : today ? t('today') + ': ' + (today.name || t('workout')) : t('rest_day')
    }
    const lime = Boolean(s.workout || (s.streak && s.streak.thisWeekDone))
    const pad = Math.max(16, Math.ceil(radius / 2))
    const left = margin + pad
    const innerW = w - 2 * pad
    const innerH = h - 2 * pad
    const metricH = Math.round(innerH * 0.56)
    const dividerY = pad + metricH + 4
    const numSize = Math.min(64, metricH - 8, Math.floor(innerW * 0.57 / (big.length * 0.65)))
    const numW = Math.min(Math.floor(innerW * 0.57), Math.ceil(big.length * numSize * 0.65) + 4)
    const gap = 12
    label(big, left, pad, numW, metricH, numSize, lime ? C.lime : C.text)
    label(small, left + numW + gap, pad, innerW - numW - gap, metricH, 24, C.quiet)
    add(ui.widget.FILL_RECT, { x: left, y: dividerY, w: innerW, h: 1, color: C.tileHi })
    const planY = dividerY + 7
    label(line, left, planY, innerW, h - pad - planY, 24, C.text)
  },
})

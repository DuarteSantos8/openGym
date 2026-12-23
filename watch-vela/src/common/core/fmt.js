// Pure-JS Chinese formatting helpers for Xiaomi Watch S4 (466x466).

export function fmtWeight (w) {
  if (w == null || !isFinite(w)) return '--'
  var n = Math.round(w * 100) / 100
  return String(n)
}

export function fmtClock (totalSec) {
  var s = Math.max(0, Math.floor(totalSec || 0))
  var m = Math.floor(s / 60)
  var rem = s % 60
  var mm = m < 10 ? ('0' + m) : String(m)
  var ss = rem < 10 ? ('0' + rem) : String(rem)
  return mm + ':' + ss
}

export function fmtDuration (sec) {
  if (sec == null || !isFinite(sec)) return '--'
  var s = Math.max(0, Math.floor(sec))
  var h = Math.floor(s / 3600)
  var m = Math.floor((s % 3600) / 60)
  var rem = s % 60
  if (h > 0) return h + '小时' + m + '分'
  if (m > 0) return m + '分' + rem + '秒'
  return rem + '秒'
}

export function fmtVolume (v, unit) {
  var n = Math.round(v || 0)
  var u = unit === 'lb' ? 'lb' : 'kg'
  return n + ' ' + u
}

export function fmtSyncAgo (at, now) {
  if (!at || at <= 0) return '未同步'
  var diff = Math.max(0, Math.floor(((now || Date.now()) - at) / 1000))
  if (diff < 10) return '刚刚同步'
  if (diff < 60) return diff + '秒前'
  var m = Math.floor(diff / 60)
  if (m < 60) return m + '分钟前'
  var h = Math.floor(m / 60)
  return h + '小时前'
}

export function fmtSetTags (entry, row, activeSide) {
  var tags = []
  if (row && row.warmup) tags.push('热身')
  if (entry && entry.group != null) tags.push('超级组')
  if (activeSide === 'L') tags.push('左侧')
  else if (activeSide === 'R') tags.push('右侧')
  else if (entry && entry.perSide) tags.push('单侧')
  if (entry && entry.bodyweight) tags.push('自重')
  if (entry && entry.assisted) tags.push('辅助')
  return tags.join(' · ')
}

export function fmtEffortChip (kind, val) {
  if (val == null) return ''
  if (kind === 'rpe') return 'RPE ' + val
  return 'RIR ' + (val === 4 ? '4+' : val)
}

export function fmtEffortShort (row) {
  if (!row) return ''
  if (row.rpe != null) return 'RPE' + row.rpe
  if (row.rir != null) return 'RIR' + row.rir
  return ''
}

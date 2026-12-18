import { atTime } from './repbuddy.js'

export const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const mint = '#71f4ad'
const amber = '#ffc26a'
const pale = '#f4faf6'
const glass = 'rgba(7,15,14,.86)'

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = glass
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, 12)
  else ctx.rect(x, y, w, h)
  ctx.fill()
}

function brackets(ctx, box, label, color, w, h) {
  const [x, y, x1, y1] = box.map((v, i) => v * (i % 2 ? h : w))
  const l = Math.min(13, (x1 - x) / 3, (y1 - y) / 3)
  if (l < 2) return
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  for (const a of [x, x1]) for (const b of [y, y1]) {
    ctx.moveTo(a + (a === x ? l : -l), b)
    ctx.lineTo(a, b)
    ctx.lineTo(a, b + (b === y ? l : -l))
  }
  ctx.stroke()
  ctx.font = 'bold 11px monospace'
  ctx.fillStyle = glass
  ctx.fillRect(x, y - 17, ctx.measureText(label).width + 10, 17)
  ctx.fillStyle = color
  ctx.fillText(label, x + 5, y - 5)
}

function frameAt(frames, t) {
  let lo = 0, hi = frames.length
  while (lo < hi) {
    const i = (lo + hi) >> 1
    if (frames[i].t <= t) lo = i + 1
    else hi = i
  }
  const frame = frames[lo - 1]
  return frame && t - frame.t < 0.4 ? frame : null
}

// Draw once for preview and export. Labels are never read from imported JSON.
export function paint(canvas, video, { rows, frames, name, mode, set, target, rest, scanning, words }) {
  if (!canvas || video.readyState < 2) return
  const ctx = canvas.getContext('2d')
  const w = Math.max(326, 190 * canvas.width / canvas.height), h = canvas.height * w / canvas.width
  ctx.setTransform(canvas.width / w, 0, 0, canvas.width / w, 0, 0)
  ctx.drawImage(video, 0, 0, w, h)
  const t = video.currentTime
  const frame = frameAt(frames, t)
  const { current, paused, rest: left } = atTime(rows, t, rest)
  const count = current?.n || 0
  const labels = { '-1': 'GRIP', 0: 'PERSON', 13: 'BENCH', 39: 'BOTTLE', 56: 'CHAIR' }
  for (const b of frame?.boxes || []) {
    if (mode !== 'lat' || b.cls !== -1) brackets(ctx, b.box, labels[b.cls], b.cls === -1 ? mint : '#9ecaff', w, h)
  }
  if (mode === 'lat' && frame?.position != null) {
    brackets(ctx, [0.13, frame.position - 0.04, 0.87, frame.position + 0.04], 'BAR', mint, w, h)
  }
  panel(ctx, 12, 12, w - 24, 39)
  ctx.font = 'bold 13px sans-serif'
  ctx.fillStyle = pale
  ctx.fillText(name, 25, 36, 237)
  ctx.textAlign = 'right'
  ctx.fillStyle = mint
  ctx.fillText(words.set + ' ' + set, w - 25, 36, 80)
  ctx.textAlign = 'left'
  const y = h - 94
  panel(ctx, 12, y, w - 24, 82)
  const alert = paused ? words.pause : current?.short ? words.short : current?.slow ? words.slow : ''
  ctx.fillStyle = mint
  ctx.font = 'bold 29px monospace'
  ctx.fillText(scanning ? clock(t) : left != null ? clock(left) : count + ' / ' + target, 25, y + 38, 145)
  ctx.font = 'bold 12px sans-serif'
  ctx.fillStyle = pale
  ctx.fillText(scanning ? words.motion : left != null ? words.rest : words.reps, 26, y + 61, 136)
  ctx.textAlign = 'right'
  ctx.fillStyle = alert && left == null ? amber : mint
  ctx.fillText(scanning ? clock(video.duration) : left != null ? count + ' ' + words.reps : alert || words.tempo, w - 26, y + 33, 167)
  ctx.fillStyle = pale
  ctx.fillText(current?.pull != null ? current.pull.toFixed(1) + 's / ' + current.back.toFixed(1) + 's' : 'REP BUDDY', w - 26, y + 54, 165)
  ctx.textAlign = 'left'
  ctx.fillStyle = mint
  ctx.fillRect(25, y + 70, (w - 50) * Math.min(1, scanning ? t / video.duration : count / target), 3)
}

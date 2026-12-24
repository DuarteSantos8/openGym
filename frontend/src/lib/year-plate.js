// The year as one plate (components/Wrapped.jsx and its share pictures): a tick round the face for
// every week, lit where the week counts, and a notch in the rim for a week that set a record, the
// way a workout's own plate is notched (kinetic/SessionPlate.jsx). January starts at the top.
// The marks are worked out here once, on a 100 by 100 grid, so the screen and the picture agree.

/** `weeks` is yearStats().weeks. `lit` says which of them light up: by default the ones with a workout. */
export function yearPlate(weeks, { lit = w => w.n > 0, notches = true } = {}) {
  return { ticks: weeks.map(w => ({ on: !!lit(w), notch: notches && w.prs > 0 })) }
}

const point = (turn, r) => { const a = (turn - 0.25) * 2 * Math.PI; return [50 + r * Math.cos(a), 50 + r * Math.sin(a)] }
/** Where tick `i` of `n` goes: its line from the web out, and the notch behind it, as [x, y] points. */
export function tickAt(i, n) {
  const turn = i / n
  return { line: [point(turn, 35), point(turn, 41)], notch: [point(turn, 43.5), point(turn - 0.011, 48.6), point(turn + 0.011, 48.6)] }
}

/** The plate on a canvas, in `box` { x, y, w, ticks }. */
export function paintPlate(ctx, box, { face, line, dim, lit }) {
  const { ticks } = box
  const u = box.w / 100
  const to = ([x, y]) => [box.x + x * u, box.y + y * u]
  const ring = (r, width, fill) => {
    ctx.beginPath(); ctx.arc(box.x + 50 * u, box.y + 50 * u, r * u, 0, Math.PI * 2)
    if (fill) ctx.fill()
    ctx.lineWidth = width * u
    ctx.stroke()
  }
  ctx.save()
  ctx.fillStyle = face
  ctx.strokeStyle = line
  ring(48, 2, true)
  ring(31, 0.8)
  ctx.lineCap = 'round'
  ctx.lineWidth = 2.4 * u
  ticks.forEach((tick, i) => {
    const at = tickAt(i, ticks.length)
    ctx.strokeStyle = tick.on ? lit : dim
    ctx.beginPath(); ctx.moveTo(...to(at.line[0])); ctx.lineTo(...to(at.line[1])); ctx.stroke()
    if (!tick.notch) return
    ctx.fillStyle = lit
    ctx.beginPath(); at.notch.forEach((p, n) => (n ? ctx.lineTo(...to(p)) : ctx.moveTo(...to(p)))); ctx.closePath(); ctx.fill()
  })
  ctx.restore()
}

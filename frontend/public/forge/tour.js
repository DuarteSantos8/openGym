const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const portrait = matchMedia('(max-aspect-ratio:4/5)')
let film, frame
function sync() {
  if (!film || film.seeking || !Number.isFinite(film.duration) || document.hidden) return
  const progress = Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)))
  const target = progress * Math.max(0, film.duration - .045)
  if (Math.abs(film.currentTime - target) > .025) film.currentTime = target
}
function update() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(sync)
}
function motionDisabled() {
  try { return localStorage.getItem('iv_forge_static') === '1' } catch { return false }
}
function reset() {
  if (film) {
    film.onseeked = film.onloadedmetadata = film.onerror = null
    film.remove()
    film.removeAttribute('src')
    film.load()
    film = null
  }
  if (reduce.matches || motionDisabled() || navigator.connection?.saveData) return
  const el = document.createElement('video')
  el.muted = el.playsInline = true
  el.setAttribute('aria-hidden','true')
  el.onseeked = el.onloadedmetadata = update
  el.onerror = () => { el.remove(); if (film === el) film = null }
  el.src = portrait.matches ? 'tall.mp4' : 'wide.mp4'
  film = el
  document.body.append(el)
}
reduce.addListener(reset)
portrait.addListener(reset)
window.addEventListener('scroll', update, {passive:true})
window.addEventListener('resize', update)
document.addEventListener('visibilitychange', update)
// The preferences are read live, not once at load: the motion switch is written to localStorage,
// which another tab can change (the storage event fires in the other tabs, not in this one), and
// the browser can turn the data saver on while this page is open. reset() takes the video out of
// the page when motion is off and puts it back when motion comes on.
window.addEventListener('storage', e => { if (e.key === null || e.key === 'iv_forge_static') reset() })
// The connection event also fires when the network quality changes, not only when the data saver
// does. reset() takes the video out of the page and puts it back, so a quality change must not
// restart it: only the data-saver preference is compared, and only a real change resets.
const connection = navigator.connection
let saveData = !!connection?.saveData
connection?.addEventListener?.('change', () => {
  const next = !!connection?.saveData
  if (next === saveData) return
  saveData = next
  reset()
})
reset()
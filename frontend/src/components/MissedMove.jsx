// The router reads the address while it renders and listens for changes only once that render is on
// screen. On a slow start the two are half a second apart, and an address that changes in between
// (a link, a scanned code, Back) was never seen: the address said one page and the app showed
// another until the next move. `seen` is the address from just before the router read it. Compared
// in a layout effect, in the same commit that starts the listening, so nothing falls in between;
// followed in an effect, once the router hears it. Rendered last, so it also comes after the app's
// own redirect from / to Home in that commit, which knew nothing of the new address. The browser can
// move once more before that effect runs: the newest address counts. An entry's state goes along, so
// a missed Back returns to the page as it was left.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

// The address, with the state the router keeps in the entry (`usr`).
const here = () => ({ hash: window.location.hash, state: window.history.state?.usr ?? null })

export default function MissedMove({ seen }) {
  const navigate = useNavigate()
  const missed = useRef(null)
  const stop = useRef(null)
  useLayoutEffect(() => {
    if (window.location.hash === seen) return
    missed.current = here()
    const newer = () => { missed.current = here() }
    window.addEventListener('popstate', newer)
    stop.current = () => window.removeEventListener('popstate', newer)
    return stop.current
  }, [seen])
  useEffect(() => {
    stop.current?.()
    const to = missed.current
    missed.current = null
    if (to) navigate(to.hash.slice(1) || '/', { replace: true, state: to.state })
  }, [navigate])
  return null
}

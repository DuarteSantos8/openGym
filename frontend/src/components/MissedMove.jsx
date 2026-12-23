// The router reads the address while it renders and listens for changes only once that render is on
// screen. On a slow start the two are half a second apart, and an address that changes in between
// (a link, a scanned code, Back) was never seen: the address said one page and the app showed
// another until the next move. `seen` is the address from just before the router read it. Compared
// in a layout effect, in the same commit that starts the listening, so nothing falls in between;
// followed in an effect, once the router hears it. Rendered last, so it also comes after the app's
// own redirect from / to Home in that commit, which knew nothing of the new address.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

export default function MissedMove({ seen }) {
  const navigate = useNavigate()
  const missed = useRef(null)
  useLayoutEffect(() => {
    if (window.location.hash !== seen) missed.current = window.location.hash
  }, [seen])
  useEffect(() => {
    const hash = missed.current
    missed.current = null
    if (hash !== null) navigate(hash.slice(1) || '/', { replace: true })
  }, [navigate])
  return null
}

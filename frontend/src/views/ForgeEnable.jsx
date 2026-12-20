// The public tour page (public/forge/index.html) is a static file outside the app: it cannot
// reach the store, so it cannot switch a module on. What it can do is hand the intent over, and
// this route is where its "Enter Forge" link lands.
//
// The switch is written through the app's own module rule (lib/modules.js), so a profile that
// came from the tour has the Forge on in Settings → Modules like anyone who turned it on there,
// and the explorer opens at once. Every other profile keeps the Forge off: the module is opt-in
// (lib/modules.js), the deep link /forge still falls through to Home, and only this route turns
// it on — and only when someone opens it.
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { isOn, setModule } from '../lib/modules.js'

export default function ForgeEnable() {
  const nav = useNavigate()
  useEffect(() => {
    useStore.getState().update(s => setModule(s, 'forge', true))
    // A device with no room left can refuse the write, and then the Forge stays off and /forge
    // is not a screen for this profile. Settings → Modules is where the switch lives, so that
    // is where the reader goes: a real page, and the one place the choice can be made by hand.
    nav(isOn(useStore.getState().S, 'forge') ? '/forge' : '/settings/modules', { replace: true })
  }, [nav])
  return null
}

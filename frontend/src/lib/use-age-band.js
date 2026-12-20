// The age band that decides for whoever is using the app now (lib/age-policy.js effectiveBand):
// the account's while signed in, this device's otherwise. null: not answered yet.
import { useStore } from '../store/useStore.js'
import { effectiveBand } from './age-policy.js'

export const ageBandOf = st => effectiveBand({ state: st?.S?.ageBand, device: st?.ageDevice, signedIn: !!st?.user })

export const useAgeBand = () => useStore(ageBandOf)

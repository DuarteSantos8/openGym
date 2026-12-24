import { useEffect, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { endRitual } from './ritual.js'

// Loads the ritual the first time one is due. If it cannot load, the page behind it is already there.
export default function RitualHost() {
  const ritual = useUI(s => s.ritual)
  const [View, setView] = useState(null)
  useEffect(() => {
    if (ritual && !View) import('./Ritual.jsx').then(m => setView(() => m.default)).catch(endRitual)
  }, [ritual, View])
  return ritual && View ? <View key={ritual.at + ritual.id} {...ritual} /> : null
}

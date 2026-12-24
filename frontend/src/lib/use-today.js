import { useEffect, useState } from 'react'
import { todayISO } from './format.ts'

/**
 * Today's date, and a redraw when it changes: at midnight, and on the way back to an app left open
 * overnight. The shell used to be drawn after every look at the server, which moved the page on by
 * the way; since it listens only to what it shows (1.4.9) it asks for the day itself.
 */
export function useToday() {
  const [day, setDay] = useState(todayISO)
  useEffect(() => {
    const look = () => { if (!document.hidden) setDay(todayISO()) }
    const iv = setInterval(look, 60000)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    window.addEventListener('pageshow', look)
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); window.removeEventListener('pageshow', look) }
  }, [])
  return day
}

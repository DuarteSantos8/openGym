// Every button that opens the Coach chat goes through here: where the back button leads, and
// what the message box starts with. The chat reads it from the UI store (views/CoachChat.jsx)
// and nothing is sent until the person sends it.
import { useUI } from '../store/useUI.js'

export interface CoachEntry { from: string, draft: string }

export function noteCoachEntry(from: string, draft = ''): void {
  useUI.setState({ coachEntry: { from, draft } satisfies CoachEntry })
}

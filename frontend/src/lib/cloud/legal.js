// When the hosted service's legal pages show, and in what state. The build decides, with
// VITE_LEGAL_EFFECTIVE:
//   unset          no pages and no links to them. This is what production gets until a lawyer has
//                  reviewed the text.
//   draft          the pages with every open point marked and a line saying they are not in force:
//                  for staging and for the review. A production release refuses it.
//   2027-01-31     in force from that date. The build fails while a point in the text is open.
import { LEGAL_PAGES } from './legal-text.js'

export { LEGAL_PAGES }
/** The public contact address of the hosted service. */
export const LEGAL_EMAIL = 'sorensadr@gmail.com'
export const DRAFT = 'draft'
export const DRAFT_NOTE = 'Draft for review. Not in force.'

/** Every open point left in the text. */
export const openPoints = (pages = LEGAL_PAGES) => JSON.stringify(pages).match(/\[(?:LAWYER|CONFIRM|FILL|GUESS)\b[^\]]*\]/g) || []

const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)

/** Why a build with this setting must not be made, or null. */
export function legalProblem(value, { production = false, pages = LEGAL_PAGES } = {}) {
  if (value === undefined) return null
  if (value === DRAFT) return production ? 'a production release cannot show draft legal pages' : null
  if (!isDate(value)) return 'use draft, or the date the pages take effect as YYYY-MM-DD'
  const open = openPoints(pages)
  return open.length ? `the legal pages still have ${open.length} open points for the lawyer or the owner (src/lib/cloud/legal-text.js)` : null
}

/** { date } or { draft: true } when the pages show, null when they do not. */
export function legalState(value = import.meta.env?.VITE_LEGAL_EFFECTIVE) {
  if (!value || legalProblem(value)) return null
  return value === DRAFT ? { draft: true } : { date: value }
}

/** Splits a line into plain text, bold, links and open points. */
export function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\)|\[(?:LAWYER|CONFIRM|FILL|GUESS)\b[^\]]*\])/).filter(Boolean).map(s => {
    if (s.startsWith('**') && s.endsWith('**') && s.length > 4) return { b: s.slice(2, -2) }
    const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(s)
    if (link) return { a: link[1], href: link[2] }
    return s[0] === '[' && s.endsWith(']') ? { mark: s } : s
  })
}

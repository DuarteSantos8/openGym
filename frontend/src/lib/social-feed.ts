// Fist bumps and comments on the feed (docs/SOCIAL.md, api/social/activity.js): what a card and
// the comments sheet show, from what the server answered. The server decides who may see and
// write anything; this only reads its answers back and words nothing (labels come in).

/** Mirrors api/social/activity.js COMMENT_MAX: characters, not UTF-16 units. */
export const COMMENT_MAX = 280

export interface CommentRow {
  id: string
  by: string
  text: string
  at: number
  /** You wrote it. */
  mine?: boolean
  /** Yours, or on your own workout. */
  canDelete?: boolean
}

/** A feed card's line: what GET /api/social/feed gives each item as `social`. */
export interface CardSocial {
  bumps: number
  bumped: boolean
  comments: number
  last: CommentRow | null
}

/** Everything on one workout: GET /api/social/comments. */
export interface Thread {
  bumps: number
  bumped: boolean
  bumpers: Array<{ me?: boolean; name?: string }>
  comments: CommentRow[]
  /** The workout is yours. */
  mine: boolean
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
const isRow = (v: unknown): v is CommentRow => !!v && typeof v === 'object' && typeof (v as CommentRow).id === 'string' && typeof (v as CommentRow).text === 'string'

/** A card's counts, also for an item from a server without bumps and comments (no `social`). */
export function cardSocial(item: { social?: Partial<CardSocial> | null } | null | undefined): CardSocial {
  const s = item?.social
  return { bumps: count(s?.bumps), bumped: s?.bumped === true, comments: count(s?.comments), last: isRow(s?.last) ? s.last : null }
}

/** The card as it will be once a bump goes on or off, shown before the server answers. */
export function withBump(s: CardSocial, on: boolean): CardSocial {
  if (s.bumped === on) return s
  return { ...s, bumped: on, bumps: Math.max(0, s.bumps + (on ? 1 : -1)) }
}

/** A card's counts from a whole thread, after a comment was written or deleted in the sheet. */
export function cardOf(th: Thread): CardSocial {
  const rows = Array.isArray(th?.comments) ? th.comments.filter(isRow) : []
  return { bumps: count(th?.bumps), bumped: th?.bumped === true, comments: rows.length, last: rows[rows.length - 1] || null }
}

/** How long a comment is, the way the server counts it: characters of the trimmed text. */
export const commentLength = (text: string): number => [...String(text || '').trim()].length
/** Characters still free; below 0 when it is too long. */
export const commentLeft = (text: string): number => COMMENT_MAX - commentLength(text)
/** Whether the text can be sent: something written, and not too long. */
export const canSend = (text: string): boolean => commentLength(text) > 0 && commentLeft(text) >= 0

/** Who wrote a comment: `you` for your own. */
export const authorOf = (c: CommentRow, you: string): string => (c.mine ? you : c.by || '?')

/**
 * Who bumped a workout, for one line: you first, then the others in order, at most `max` names
 * and then `more(n)` for the rest. Joined by `join` (Intl.ListFormat in the app).
 */
export function bumpersLine(
  bumpers: Thread['bumpers'],
  { you, more, join = (a: string[]) => a.join(', '), max = 3 }: { you: string; more: (n: number) => string; join?: (a: string[]) => string; max?: number },
): string {
  const list = Array.isArray(bumpers) ? bumpers : []
  const names = [...list.filter(b => b?.me).map(() => you), ...list.filter(b => !b?.me && b?.name).map(b => b.name as string)]
  if (!names.length) return ''
  if (names.length <= max) return join(names)
  return join([...names.slice(0, max), more(names.length - max)])
}

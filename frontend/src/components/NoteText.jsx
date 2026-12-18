import React from 'react'
import { parseNote } from '../../../api/coach/core/note-format.js'

const TAG = { b: 'strong', i: 'em', s: 's' }

const nodes = list => list.map((c, k) => {
  if (typeof c === 'string') return c
  const Tag = TAG[c.type]
  return <Tag key={k} className={c.type === 'b' ? 'note-b' : undefined}>{nodes(c.children)}</Tag>
})

/**
 * A note with its formatting shown. Never raw HTML: every piece is a React element.
 * @param {{ text?: string | null, inline?: boolean }} props inline: one flat run, no <br> or <ul>
 */
export default function NoteText({ text, inline }) {
  const blocks = parseNote(text)
  if (!blocks.length) return null
  if (inline) {
    if (!text.trim()) return null
    // Empty lines drop out; each list item gets a bullet; everything joins with one space.
    const parts = []
    for (const b of blocks) {
      if (b.type === 'ul') b.items.forEach(it => parts.push(['• ', ...nodes(it)]))
      else if (b.children.length) parts.push(nodes(b.children))
    }
    return <>{parts.map((p, k) => <React.Fragment key={k}>{k ? ' ' : ''}{p}</React.Fragment>)}</>
  }
  return (
    <>
      {blocks.map((b, k) => {
        if (b.type === 'ul') return <ul key={k} className="note-ul">{b.items.map((it, n) => <li key={n}>{nodes(it)}</li>)}</ul>
        // A <br> goes between two lines only; a list already breaks the line.
        return <React.Fragment key={k}>{k > 0 && blocks[k - 1].type === 'line' && <br />}{nodes(b.children)}</React.Fragment>
      })}
    </>
  )
}

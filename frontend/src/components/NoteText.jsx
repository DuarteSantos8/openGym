import React from 'react'
import { cleanUrl, openExternal } from '../lib/media-refs.js'
import { parseNote } from '../../../api/coach/core/note-format.js'

const TAG = { b: 'strong', i: 'em', s: 's' }

const nodes = (list, links) => list.map((c, k) => {
  if (typeof c === 'string') return c
  if (c.type === 'a') {
    // An address the app would refuse to open stays plain text, not a dead underlined link.
    if (!links || !cleanUrl(c.href)) return <React.Fragment key={k}>{nodes(c.children, links)}</React.Fragment>
    // stopPropagation: a note often sits inside a tappable row or sheet.
    const open = e => { e.preventDefault(); e.stopPropagation(); openExternal(c.href) }
    return <a key={k} className="note-a" href={c.href} target="_blank" rel="noopener noreferrer" onClick={open}>{nodes(c.children, links)}</a>
  }
  const Tag = TAG[c.type]
  return <Tag key={k} className={c.type === 'b' ? 'note-b' : undefined}>{nodes(c.children, links)}</Tag>
})

/**
 * A note with its formatting shown. Never raw HTML: every piece is a React element.
 * @param {{ text?: string | null, inline?: boolean, links?: boolean }} props inline: one flat run, no <br>, <ul> or links; links (default true) turns off tappable links in block mode
 */
export default function NoteText({ text, inline, links = true }) {
  if (inline) links = false
  const blocks = parseNote(text)
  if (!blocks.length) return null
  if (inline) {
    if (!text.trim()) return null
    // Empty lines drop out; each list item gets a bullet; everything joins with one space.
    const parts = []
    for (const b of blocks) {
      if (b.type === 'ul') b.items.forEach(it => parts.push(['• ', ...nodes(it, links)]))
      else if (b.children.length) parts.push(nodes(b.children, links))
    }
    return <>{parts.map((p, k) => <React.Fragment key={k}>{k ? ' ' : ''}{p}</React.Fragment>)}</>
  }
  return (
    <>
      {blocks.map((b, k) => {
        if (b.type === 'ul') return <ul key={k} className="note-ul">{b.items.map((it, n) => <li key={n}>{nodes(it, links)}</li>)}</ul>
        // A <br> goes between two lines only; a list already breaks the line.
        return <React.Fragment key={k}>{k > 0 && blocks[k - 1].type === 'line' && <br />}{nodes(b.children, links)}</React.Fragment>
      })}
    </>
  )
}

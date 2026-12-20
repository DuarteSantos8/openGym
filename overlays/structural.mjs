import { createHash } from 'node:crypto'
import { Lang, parse } from '@ast-grep/napi'

const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 24)
export const grammarFor = path => path.endsWith('.html') ? Lang.Html : path.endsWith('.ts') ? Lang.TypeScript : Lang.JavaScript

export function syntax(path, source) {
  const root = parse(grammarFor(path), source).root()
  const toTree = node => {
    const children = node.children().map(toTree)
    return {
      kind: node.kind(), children, text: node.text(),
      start: node.range().start.index, end: node.range().end.index,
      hash: hash(JSON.stringify([node.kind(), children.length ? children.map(c => c.hash) : node.text()])),
    }
  }
  return toTree(root)
}

// Scopes survive unrelated edits to a file. Use declaration names, module paths and
// listener event names before falling back to a fingerprint for an anonymous scope.
export function scopeKey(node) {
  const name = node.text.match(/^(?:export\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let)\s+([\w$]+)/)?.[1]
  const module = node.kind === 'import_statement' && node.children.find(c => c.kind === 'string')?.text
  const event = node.text.match(/^self\.addEventListener\(\s*(['"][^'"]+['"])/)?.[1]
  const suite = node.text.match(/^(?:describe|it|test)\(\s*(['"][^'"]+['"])/)?.[1]
  const condition = node.kind === 'jsx_expression' && node.text.match(/^\{\s*(!?[\w$.]+)\s*&&/)?.[1]
  const jsx = node.kind === 'jsx_element' && node.text.match(/^<([\w.]+)(?:\s+className=["']([^"']+)["'])?/)?.[0]
  return [node.kind, name || module || event || suite || condition || jsx || (node.kind === 'export_statement' ? 'default' : node.hash)].join(':')
}

function spans(parent, edit) {
  const { children } = parent
  const result = []
  for (let start = 0; start <= children.length - edit.old.length; start++) {
    const end = start + edit.old.length
    if (edit.before && children[start - 1]?.hash !== edit.before) continue
    if (edit.after && children[end]?.hash !== edit.after) continue
    if (!edit.old.every((value, i) => children[start + i].hash === value)) continue
    if (!edit.old.length && !edit.before && !edit.after && children.length) continue
    const lo = edit.leading ? (children[start - 1]?.end ?? parent.start) : (children[start]?.start ?? parent.end)
    const hi = edit.trailing ? (children[end]?.start ?? parent.end) : (children[end - 1]?.end ?? lo)
    result.push({ lo, hi })
  }
  return result
}

export function locate(root, edit) {
  const candidates = []
  function visit(node) {
    if (node.kind === edit.parent) candidates.push(...spans(node, edit))
    for (const child of node.children) visit(child)
  }
  if (edit.scope) {
    for (const scope of root.children.filter(c => scopeKey(c) === edit.scope)) visit(scope)
  } else if (root.kind === edit.parent) candidates.push(...spans(root, edit))
  return candidates
}

export function applyStructural(path, source, edits) {
  const root = syntax(path, source)
  const located = edits.map(edit => {
    const matches = locate(root, edit)
    if (matches.length !== 1) {
      throw new Error(`${path}: expected one ${edit.parent} anchor (${edit.scope || 'file'}), found ${matches.length}`)
    }
    return { ...matches[0], text: edit.text }
  }).sort((a, b) => b.lo - a.lo || b.hi - a.hi)

  let boundary = source.length
  for (const { lo, hi, text } of located) {
    if (hi < lo || hi > boundary) throw new Error(`${path}: overlapping structural edits`)
    source = source.slice(0, lo) + text + source.slice(hi)
    boundary = lo
  }
  const result = parse(grammarFor(path), source).root()
  if (result.find({ rule: { kind: 'ERROR' } })) throw new Error(`${path}: generated syntax is invalid`)
  return source
}

import { coachPrompt, captureCoachPrompt } from './coach-prompt.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { diffArrays } from 'diff'
import { applyStructural, locate, scopeKey, syntax } from './structural.mjs'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const forkBase = readFileSync(new URL('./fork-base', import.meta.url), 'utf8').trim()

function capture(path, before, after) {
  if (path === coachPrompt) return captureCoachPrompt(before, after)
  const root = syntax(path, before)
  const next = syntax(path, after)
  const edits = []

  function replace(parent, start, end, scope, text, around = false) {
    const old = parent.children.slice(start, end).map(c => c.hash)
    const edit = { scope, parent: parent.kind, old, text }
    if (around) Object.assign(edit, { leading: true, trailing: true })
    const before = parent.children[start - 1]?.hash
    const after = parent.children[end]?.hash
    if (!old.length || locate(root, edit).length !== 1) {
      if (before) edit.before = before
      if (after) edit.after = after
    }
    const candidates = locate(root, edit)
    if (candidates.length !== 1) throw new Error('Ambiguous structural anchor')
    edits.push(edit)
  }

  function rewriteChild(old, fresh, index, freshIndex, scope) {
    const checkpoint = edits.length
    try {
      walk(old.children[index], fresh.children[freshIndex], scope ?? scopeKey(old.children[index]))
    } catch {
      edits.length = checkpoint
      replace(old, index, index + 1, scope, fresh.children[freshIndex].text)
    }
  }

  function walk(old, fresh, scope) {
    if (old.text === fresh.text) return
    if (old.kind !== fresh.kind || !old.children.length || !fresh.children.length) throw new Error('Changed token')
    let o = 0, n = 0
    const oldKeys = old.children.map(scopeKey)
    const newKeys = fresh.children.map(scopeKey)
    const duplicates = keys => {
      const seen = new Set()
      const repeated = new Set()
      for (const key of keys) {
        if (seen.has(key)) repeated.add(key)
        seen.add(key)
      }
      return repeated
    }
    const oldDuplicates = duplicates(oldKeys)
    const newDuplicates = duplicates(newKeys)
    const key = (child, identity) => oldDuplicates.has(identity) || newDuplicates.has(identity) ? child.hash : identity
    const changes = diffArrays(old.children.map((c, i) => key(c, oldKeys[i])), fresh.children.map((c, i) => key(c, newKeys[i])))
    for (let k = 0; k < changes.length; k++) {
      const run = changes[k]
      if (!run.added && !run.removed) {
        for (let i = 0; i < run.count; i++) {
          if (old.children[o].text !== fresh.children[n].text) rewriteChild(old, fresh, o, n, scope)
          o++; n++
        }
        continue
      }
      let a = 0, b = 0
      while (k < changes.length && (changes[k].added || changes[k].removed)) {
        if (changes[k].added) b += changes[k].count
        else a += changes[k].count
        k++
      }
      k--
      if (a === 1 && b === 1 && old.children[o].kind === fresh.children[n].kind) {
        rewriteChild(old, fresh, o, n, scope)
      } else {
        const start = fresh.children[n - 1]?.end ?? fresh.start
        const end = fresh.children[n + b]?.start ?? fresh.end
        replace(old, o, o + a, scope, after.slice(start, end), true)
      }
      o += a
      n += b
    }
  }

  walk(root, next, null)
  if (applyStructural(path, before, edits) !== after) {
    throw new Error(`${path}: captured result differs from source`)
  }
  return edits
}

const [layer, ...files] = process.argv.slice(2)
if (!['worker', 'pwa', 'training'].includes(layer) || !files.length) {
  throw new Error('Usage: node overlays/capture.mjs <worker|pwa|training> <paths...>')
}
const output = new URL(`./${layer}.json`, import.meta.url)
const entries = JSON.parse(readFileSync(output, 'utf8'))
for (const path of files) {
  try {
    const text = execFileSync('git', ['show', `${forkBase}:${path}`], { cwd: rootDir, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    const after = readFileSync(resolve(rootDir, path), 'utf8')
    if (text === after) delete entries[path]
    else entries[path] = capture(path, text, after)
  } catch (error) {
    throw new Error(`${path}: ${error.message}`)
  }
}
writeFileSync(output, JSON.stringify(entries, null, 2) + '\n')

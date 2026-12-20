import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { updateBootCsp } from './boot-csp.mjs'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const html = read('frontend/index.html')
const docker = read('web/Dockerfile')

test('the checked-in boot script matches the web policy and changes only its own hash', () => {
  const script = "document.getElementById('boot')"
  const hash = createHash('sha256').update(script).digest('base64')
  const result = updateBootCsp(docker, html, '<script>' + script + '</script>')
  assert.equal(result, docker.replace(/script-src 'self' 'sha256-[^']+'/, "script-src 'self' 'sha256-" + hash + "'"))
})

test('refuses missing or ambiguous boot scripts and policies', () => {
  for (const source of ['', html + html]) assert.throws(() => updateBootCsp(docker, source, html), /inline boot/)
  for (const policy of [docker.replace('script-src ', 'style-src '), docker + '\n' + docker]) {
    assert.throws(() => updateBootCsp(policy, html, html), /matching boot hash/)
  }
})

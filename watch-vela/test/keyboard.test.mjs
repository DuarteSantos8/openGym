import test from 'node:test'
import assert from 'node:assert/strict'
import * as K from '../src/common/core/keyboard.js'

test('pairing code keyboard appends, backspaces, and validates 12 chars', () => {
  let code = ''
  for (const ch of 'AB23CD45EF67') code = K.appendPairChar(code, ch)
  const d = K.pairDisplay(code)
  assert.equal(d.formatted, 'AB23-CD45-EF67')
  assert.equal(d.complete, true)
  assert.equal(K.appendPairChar(code, 'Z').length, 12)
  assert.equal(K.backspacePair(code), 'AB23CD45EF6')
})

test('server URL keyboard keeps scheme prefix and validates output', () => {
  let url = K.ensureUrlPrefix('')
  assert.equal(url, 'https://')
  url = K.appendUrlText(url, 'gym')
  url = K.appendUrlText(url, '.example')
  url = K.appendUrlText(url, '.com')
  assert.equal(K.urlPreview(url).valid, true)
  assert.equal(K.urlPreview(url).cleaned, 'https://gym.example.com')

  url = K.toggleUrlScheme(url)
  assert.equal(url, 'http://gym.example.com')
  assert.equal(K.backspaceUrl('https://'), 'https://')
})

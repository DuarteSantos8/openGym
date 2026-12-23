import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanServer,
  cleanCode,
  isValidCode,
  formatCode,
  redeemCode,
  syncBox
} from '../src/common/core/relay-client.js'

test('cleanServer normalizes domains and rejects invalid URLs', () => {
  assert.equal(cleanServer('gym.example.com/'), 'https://gym.example.com')
  assert.equal(cleanServer('https://gym.example.com///'), 'https://gym.example.com')
  assert.equal(cleanServer('http://my.gym.cn:8080/app/'), 'http://my.gym.cn:8080/app')
  assert.equal(cleanServer(''), '')
  assert.equal(cleanServer('bad url with space'), '')
})

test('pairing code helpers validate alphabet and format XXXX-XXXX-XXXX', () => {
  assert.equal(cleanCode('ab23-cd45-ef67'), 'AB23CD45EF67')
  assert.equal(formatCode('ab23cd45ef67'), 'AB23-CD45-EF67')
  assert.equal(isValidCode('AB23-CD45-EF67'), true)
  assert.equal(isValidCode('AB23-CD45-EF01'), false) // 0 and 1 excluded
  assert.equal(isValidCode('AB23-CD45-EFIO'), false) // I and O excluded
  assert.equal(isValidCode('AB23-CD45'), false)
})

test('redeemCode exchanges code for ogw_ token', async () => {
  let called = null
  const fetchFn = async (req) => {
    called = req
    return { status: 200, data: JSON.stringify({ token: 'ogw_abc123', name: 'Xiaomi Watch S4' }) }
  }
  const res = await redeemCode(fetchFn, 'gym.example.com', 'ab23-cd45-ef67', 'Xiaomi Watch S4')
  assert.equal(res.ok, true)
  assert.equal(res.server, 'https://gym.example.com')
  assert.equal(res.token, 'ogw_abc123')
  assert.equal(called.url, 'https://gym.example.com/api/watch/redeem')
  assert.deepEqual(JSON.parse(called.body), { code: 'AB23-CD45-EF67', name: 'Xiaomi Watch S4' })
})

test('syncBox returns unpaired on 401 and parses accepted/json on 200', async () => {
  const unauth = await syncBox(async () => ({ status: 401, data: '' }), 'https://gym.example.com', 'ogw_bad', [])
  assert.equal(unauth.unpaired, true)

  const ok = await syncBox(
    async () => ({ status: 200, data: JSON.stringify({ accepted: ['ev-1'], json: '{"v":1}', at: 123 }) }),
    'https://gym.example.com',
    'ogw_good',
    [{ id: 'ev-1', type: 'finish', wid: 'w-1', at: 100 }]
  )
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.accepted, ['ev-1'])
  assert.equal(ok.json, '{"v":1}')
  assert.equal(ok.at, 123)
})

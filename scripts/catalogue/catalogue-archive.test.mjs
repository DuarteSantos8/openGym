import test from 'node:test'
import assert from 'node:assert/strict'
import { zipStore, readZip } from '../../frontend/src/lib/zip.js'

test('catalogue archives can use a larger entry limit without changing backup limits', async () => {
  const entries = [
    { name: 'catalogue.json', blob: new Blob(['{"version":1}']) },
    { name: 'media/still/0025.webp', blob: new Blob(['image']) }
  ]
  await assert.rejects(zipStore(entries, { maxEntries: 1 }), /too-many/)
  const zip = await zipStore(entries, { maxEntries: 10000 })
  await assert.rejects(readZip(zip, { maxEntries: 1 }), /too-many/)
  const result = await readZip(zip, { maxEntries: 10000 })
  assert.deepEqual(result.map(e => e.name), entries.map(e => e.name))
  assert.equal(await result[0].blob.text(), '{"version":1}')
  assert.equal(await result[1].blob.text(), 'image')
})

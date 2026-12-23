#!/usr/bin/env node
// Create a store-only ZIP for the offline app. Run from the repository root:
// node scripts/catalogue/export-local.mjs /path/to/openGym-catalogue.zip
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { validateCatalogue } from './validate.mjs'
import { makeCataloguePack, validateCataloguePack, catalogueMediaPaths } from '../../frontend/src/lib/catalogue-pack.js'
import { zipStore } from '../../frontend/src/lib/zip.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = process.argv[2]
if (!output || fs.existsSync(output)) {
  console.error('Provide a new output ZIP path.')
  process.exit(1)
}
const { exercises, i18n, problems } = validateCatalogue(path.join(root, 'catalogue'))
if (problems.length) throw new Error(problems.join('\n'))
const v13 = JSON.parse(fs.readFileSync(path.join(root, 'frontend/src/lib/catalogue-v13-ids.json'), 'utf8'))
const pack = validateCataloguePack(makeCataloguePack(exercises, i18n, v13))
const entries = [{ name: 'catalogue.json', blob: new Blob([JSON.stringify(pack)], { type: 'application/json' }) }]
for (const name of catalogueMediaPaths(pack)) {
  const source = path.join(root, 'catalogue', name)
  if (!fs.existsSync(source)) throw new Error('Missing media: ' + source)
  entries.push({ name, blob: await fs.openAsBlob(source) })
}
const notice = path.join(root, 'catalogue/media/NOTICE.md')
if (fs.existsSync(notice)) entries.push({ name: 'media/NOTICE.md', blob: await fs.openAsBlob(notice) })
const zip = await zipStore(entries, { maxEntries: 10000 })
await pipeline(Readable.fromWeb(zip.stream()), fs.createWriteStream(output, { flags: 'wx' }))
console.log('Wrote ' + output + ' with ' + pack.rows.length + ' exercises')

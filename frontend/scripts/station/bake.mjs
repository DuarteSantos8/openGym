// Run from frontend: node scripts/station/bake.mjs [object ...]
// Optional STATION_PREVIEW points to a contact sheet outside the public assets.
// The browser is an offline WebGL renderer. Every loaded module is allow-listed.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { catalog } from './catalog.mjs'

const root = new URL('../../', import.meta.url)
const output = new URL('public/station/', root)
const modules = ['three.module.js', 'three.core.js'].map(f => 'node_modules/three/build/' + f)
modules.push('node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js', 'src/first-rep/model.js')
modules.push(...['studio', 'parts', 'objects', 'equipment', 'accessories'].map(f => 'scripts/station/' + f + '.mjs'))

const args = process.argv.slice(2)
const names = args.length ? args : Object.keys(catalog)
if (!names.every(key => Object.hasOwn(catalog, key))) throw Error('Unknown station object')
const bytes = url => Buffer.from(url.split(',')[1], 'base64')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const origin = 'http://station.invalid/'
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<script type="importmap">{"imports":{"three":"/' + modules[0] + '"}}</script>',
    })
    if (url.startsWith(origin) && modules.includes(url.slice(origin.length))) {
      return route.fulfill({ path: fileURLToPath(new URL(url.slice(origin.length), root)), contentType: 'text/javascript' })
    }
    return route.abort()
  })
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  await page.goto(origin)
  await page.evaluate(async () => { window.renderAsset = (await import('/scripts/station/studio.mjs')).renderAsset })
  for (const name of names) {
    const images = await page.evaluate(([key, options]) => window.renderAsset(key, ...options), [name, catalog[name]])
    for (const [i, data] of images.entries()) {
      if (!data.startsWith('data:image/webp')) throw Error('Missing WebP encoder')
      const filename = name + (i ? '-active' : '') + '.webp'
      await writeFile(new URL(filename, output), bytes(data))
      console.log(filename, bytes(data).length)
    }
  }
  if (process.env.STATION_PREVIEW) {
    const photos = {}
    for (const [name, [, , active]] of Object.entries(catalog)) {
      for (const pose of active ? ['', '-active'] : ['']) {
        const photo = await readFile(new URL(name + pose + '.webp', output)).catch(() => null)
        if (photo) photos[name + pose] = 'data:image/webp;base64,' + photo.toString('base64')
      }
    }
    const sheet = await page.evaluate(async entries => {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 215 * Math.ceil(entries.length / 5)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#15181a'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.font = '15px sans-serif'
      for (const [i, [name, url]] of entries.entries()) {
        const img = new Image()
        img.src = url
        await img.decode()
        const x = (i % 5) * 240, y = Math.floor(i / 5) * 215
        const h = 216 * img.height / img.width
        ctx.drawImage(img, x + 12, y + (184 - h) / 2, 216, h)
        ctx.fillStyle = '#d1ded9'
        ctx.fillText(name, x + 15, y + 202)
      }
      return canvas.toDataURL('image/png')
    }, Object.entries(photos))
    await writeFile(process.env.STATION_PREVIEW, bytes(sheet))
  }
} finally {
  await browser.close()
}

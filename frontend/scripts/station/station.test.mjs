import { expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { catalog } from './catalog.mjs'

const dir = new URL('../../public/station/', import.meta.url)
const files = Object.entries(catalog).flatMap(([name, [w, h, active]]) =>
  (active ? ['', '-active'] : ['']).map(pose => [name + pose + '.webp', w, h]))

test('station artwork includes both poses of each articulated prop and stays within the combined 680 KiB budget', () => {
  expect(readdirSync(dir).sort()).toEqual(files.map(([file]) => file).sort())
  const bytes = files.map(([file]) => readFileSync(new URL(file, dir)).length)
  expect(bytes.reduce((a, b) => a + b, 0)).toBeLessThan(680 * 1024)
})

test.each(files)('%s preserves its size and transparency', (file, w, h) => {
  const data = readFileSync(new URL(file, dir))
  expect(data.toString('ascii', 8, 16)).toBe('WEBPVP8X')
  expect(data[20] & 16).toBe(16)
  expect(data.readUIntLE(24, 3) + 1).toBe(w)
  expect(data.readUIntLE(27, 3) + 1).toBe(h)
  if (file.endsWith('-active.webp')) {
    const still = new URL(file.replace('-active.webp', '.webp'), dir)
    expect(data.equals(readFileSync(still))).toBe(false)
  }
})

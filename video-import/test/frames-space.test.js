import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractCrops } from '../src/frames.js'

const wide = { x: 0.1, y: 0.1, w: 0.8, h: 0.1 }

test('boxes whose crops would not fit beside the video are refused before ffmpeg starts', async () => {
  const roi = { name: wide, timer: [wide, { ...wide, y: 0.3 }, { ...wide, y: 0.5 }] }
  await assert.rejects(
    extractCrops('/nonexistent.mp4', roi, { width: 854, height: 480, duration: 75 * 60, workDir: '/tmp', free: () => 2 * 1024 ** 3 }),
    e => e.code === 'too-long'
  )
})

import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { REQUIRED, PACK, buildVoiceManifest, stagePlayPack, clean } from './make-android-voice-pack.mjs'

function fakeModel(skip) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-voicepack-'))
  for (const rel of REQUIRED) {
    if (rel === skip) continue
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, `data:${rel}`)
  }
  // Optional neural G2P + junk files should be handled cleanly.
  fs.writeFileSync(path.join(dir, 'g2p_vocab.json'), '{}')
  fs.writeFileSync(path.join(dir, '.DS_Store'), 'junk')
  fs.writeFileSync(path.join(dir, 'partial.tmp'), 'tmp')
  return dir
}

test('buildVoiceManifest computes exact size and sha256 for required and optional files', () => {
  const dir = fakeModel()
  const manifest = buildVoiceManifest(dir)
  assert.equal(manifest.pack, PACK)
  const paths = manifest.files.map(f => f.path)
  for (const req of REQUIRED) {
    assert.ok(paths.includes(req), `missing ${req}`)
  }
  assert.ok(paths.includes('g2p_vocab.json'))
  assert.ok(!paths.includes('.DS_Store'))
  assert.ok(!paths.includes('partial.tmp'))
  assert.ok(!paths.includes('files.json'))

  const tok = manifest.files.find(f => f.path === 'tokenizer.json')
  const expectedSha = crypto.createHash('sha256').update('data:tokenizer.json').digest('hex')
  assert.equal(tok.sha256, expectedSha)
  assert.equal(tok.size, 'data:tokenizer.json'.length)
})

test('missing required file throws clearly', () => {
  assert.throws(() => buildVoiceManifest(fakeModel('voices/bf_emma.bin')), /bf_emma/)
})

test('stagePlayPack writes files.json, Gradle pack configs, and clean removes them', () => {
  const modelDir = fakeModel()
  const androidDir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-proj-'))
  const manifest = stagePlayPack(modelDir, androidDir)

  assert.ok(fs.existsSync(path.join(modelDir, 'files.json')))
  assert.ok(fs.existsSync(path.join(androidDir, PACK, 'build.gradle')))
  assert.ok(fs.existsSync(path.join(androidDir, PACK, 'src/main/assets', PACK, 'files.json')))
  assert.ok(fs.existsSync(path.join(androidDir, PACK, 'src/main/assets', PACK, 'model_q8f16.onnx')))

  const appGradle = fs.readFileSync(path.join(androidDir, 'voice-packs.app.gradle'), 'utf8')
  assert.match(appGradle, /assetPacks \+= \[":voice_natural_en"\]/)

  const index = JSON.parse(fs.readFileSync(path.join(androidDir, 'app/src/play/assets/voice-packs.json'), 'utf8'))
  assert.equal(index[PACK].files, manifest.files.length)
  assert.equal(index[PACK].bytes, manifest.bytes)

  clean(androidDir)
  assert.ok(!fs.existsSync(path.join(androidDir, PACK)))
  assert.ok(!fs.existsSync(path.join(androidDir, 'voice-packs.app.gradle')))
  assert.ok(!fs.existsSync(path.join(androidDir, 'app/src/play/assets/voice-packs.json')))
})

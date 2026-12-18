// Stages the Movement Lab's on-device pose analysis (EP10) into public/mediapipe/, so Vite ships it
// with the app and nothing is fetched from Google at run time:
//   · the WebAssembly runtime, copied from node_modules/@mediapipe/tasks-vision (Apache-2.0); only
//     the classic variant FilesetResolver.forVisionTasks() loads by default, not the ES-module one
//   · the pose landmarker "lite" model, downloaded here once and checked against a pinned SHA-256
// A good copy already in place is kept. Offline, or on a checksum mismatch, it warns and exits 0:
// the build goes on and the Lab says the model is not in this build (lib/pose-session.js 'model').
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'mediapipe')
const wasmFrom = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm')
const RUNTIME = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']
export const MODEL = Object.freeze({
  file: 'pose_landmarker_lite.task',
  url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  bytes: 5777746
})
const sha = buf => createHash('sha256').update(buf).digest('hex')

mkdirSync(join(out, 'wasm'), { recursive: true })
for (const f of RUNTIME) {
  const from = join(wasmFrom, f)
  if (!existsSync(from)) { console.warn(`stage-mediapipe: ${f} missing; run npm ci. The Movement Lab will be unavailable.`); process.exit(0) }
  copyFileSync(from, join(out, 'wasm', f))
}

// Heavy exceeds the static host's single-file limit. The studio joins the two
// local parts on demand, while the ordinary squat counter only ever asks for Lite.
const studioModel = (name, bytes, sha256, split = false) => ({
  file: 'pose_landmarker_' + name + '.task',
  url: MODEL.url.replaceAll('_lite', '_' + name),
  bytes, sha256, split,
})
const models = [
  MODEL,
  studioModel('full', 9398198, '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'),
  studioModel('heavy', 30664242, '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b', true),
]

async function stage(model) {
  const paths = (model.split ? ['.0', '.1'] : ['']).map(suffix => join(out, model.file + suffix))
  if (paths.every(existsSync) && sha(Buffer.concat(paths.map(p => readFileSync(p)))) === model.sha256) return
  const res = await fetch(model.url, { signal: AbortSignal.timeout(90_000) })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length !== model.bytes || sha(buf) !== model.sha256) throw new Error('checksum mismatch')
  const chunk = Math.ceil(buf.length / paths.length)
  paths.forEach((p, i) => writeFileSync(p, buf.subarray(i * chunk, (i + 1) * chunk)))
}

for (const model of models) {
  try {
    await stage(model)
    console.log('stage-mediapipe: verified ' + model.file)
  } catch (e) {
    console.warn('stage-mediapipe: ' + model.file + ' unavailable (' + e.message + '). Only staged models can run.')
  }
}

import * as T from 'three'
import { buildWeight } from '../../src/first-rep/model.js'
import { objects } from './objects.mjs'
import { equipment } from './equipment.mjs'
import { accessories } from './accessories.mjs'

const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFSoftShadowMap
renderer.toneMapping = T.ACESFilmicToneMapping
renderer.toneMappingExposure = .86

// Procedural banks of softboxes reflected in the knurls, bezels and die-cast edges.
const room = new T.Scene()
room.background = new T.Color(.1, .105, .11)
for (const [x, y, z, w, h, power] of [
  [-4, 3, 2, 3, 8, 3], [0, 5, 0, 6, 5, 2], [4, 0, 3, 2, 6, 5],
  [1, 2, -4, 4, 5, 6], [0, -5, 1, 10, 5, .32], [-2, 0, 5, .4, 8, 2],
]) {
  const panel = new T.Mesh(new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ color: new T.Color(power, power, power) }))
  panel.position.set(x, y, z)
  panel.lookAt(0, 0, 0)
  room.add(panel)
}
const reflection = new T.PMREMGenerator(renderer).fromScene(room, .025)
const scene = new T.Scene()
scene.environment = reflection.texture
scene.environmentIntensity = .53

// Match First Rep's cool upper-left key, high backlight and electric lime kicker.
scene.add(new T.HemisphereLight(0xe4eeee, 0x61645d, .72))
function light(color, intensity, x, y, z) {
  const lamp = new T.DirectionalLight(color, intensity)
  lamp.position.set(x, y, z)
  scene.add(lamp)
  return lamp
}
const key = light(0xf3f7ff, 2.75, -3, 5, 2)
light(0xeaf2ff, 4.8, -2, 2, -4)
light(0xc7ff51, 1.6, 4, 2, -2)
key.castShadow = true
Object.assign(key.shadow.camera, { top: 3, bottom: -3, left: -3, right: 3, near: .1, far: 12 })
key.shadow.mapSize.set(1024, 1024)
key.shadow.normalBias = .007
key.shadow.bias = -.0004

const make = { ...objects, ...equipment, ...accessories, dumbbell() {
  const weight = buildWeight()
  weight.rotation.y = -.86
  return weight
} }
const angles = { dumbbell: 19.25, notebook: 17, calendar: 16, journal: 42, rack: 20, plates: 33,
  trophy: 12, treadmill: 23, bands: 34, mat: 25, roller: 24, bag: 19, timer: 15, gear: 23, profile: 9,
  scale: 46, nutrition: 17, camera: 16, tools: 19, learn: 21, coach: 13 }

function render(key, active, side) {
  const model = make[key](active)
  model.traverse(obj => { obj.receiveShadow = obj.castShadow = true })
  scene.add(model)
  const cam = new T.PerspectiveCamera(33, 1, .1, 48)
  const tilt = T.MathUtils.degToRad(angles[key])
  cam.position.set(0, 10.4 * Math.sin(tilt), 10.4 * Math.cos(tilt))
  cam.lookAt(0, 0, 0)
  renderer.render(scene, cam)
  scene.remove(model)

  const frame = document.createElement('canvas')
  frame.width = frame.height = side
  frame.getContext('2d').drawImage(renderer.domElement, 0, 0)
  const dispose = new Set()
  model.traverse(obj => {
    if (obj.isMesh) {
      dispose.add(obj.geometry)
      for (const m of [obj.material].flat()) {
        if (m.map) { dispose.add(m.map); dispose.add(m) }
      }
    }
  })
  for (const item of dispose) item.dispose()
  return frame
}

// Frame both poses in the same projected rectangle, never recenter on activation.
function crop(frames, side) {
  let left = side, right = 0, top = side, bottom = 0
  for (const frame of frames) {
    const { data } = frame.getContext('2d').getImageData(0, 0, side, side)
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        if (!data[(y * side + x) * 4 + 3]) continue
        left = Math.min(x, left)
        right = Math.max(x, right)
        top = Math.min(y, top)
        bottom = Math.max(y, bottom)
      }
    }
  }
  if (left < 2 || top < 2 || right >= side - 2 || bottom >= side - 2 || left >= right) {
    throw Error('Empty or cropped geometry')
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 }
}

export function renderAsset(key, w, h, active) {
  const side = Math.max(1600, w * 2)
  renderer.setSize(side, side, false)
  const frames = (active ? [false, true] : [false]).map(pose => render(key, pose, side))
  const rect = crop(frames, side)
  const scale = Math.min(.94 * w / rect.width, .91 * h / rect.height)
  const x = (w - rect.width * scale) / 2, y = (h - rect.height * scale) / 2 - h * .014
  return frames.map(frame => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.save()
    ctx.translate(w / 2, y + rect.height * scale - .028 * h)
    ctx.scale(rect.width * scale * .52, h * .1)
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    for (const [r, a] of [[0, .7], [.35, .48], [.7, .12], [1, 0]]) shade.addColorStop(r, 'rgba(1, 4, 6, ' + a + ')')
    ctx.fillStyle = shade
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(frame, x - rect.left * scale, y - rect.top * scale, side * scale, side * scale)
    return canvas.toDataURL('image/webp', key === 'dumbbell' ? .91 : .84)
  })
}

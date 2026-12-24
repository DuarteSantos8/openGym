import {
  CanvasTexture, Color, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene, SRGBColorSpace, WebGLRenderer
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { gsap } from 'gsap'
import './stage.css'
import { buildWeight } from './model.js'
import { liftConfig, springStep } from './lift.js'

// A grainy studio sweep behind the geometry. Lighting is baked once, not a
// per-pixel postprocessing pass. The contact patches below move in world space.
function sweep() {
  const canvas = document.createElement('canvas')
  const w = canvas.width = 1280, h = canvas.height = 900
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(w, h)
  let seed = 44
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let j = 0; j < h; j++) {
    const y = j / h
    const floor = Math.max(0, Math.min(1, (y - 0.46) * 11))
    const focus = Math.exp(-(((y - 0.63) * 6) ** 2))
    for (let i = 0; i < w; i++) {
      const x = i / w - 0.5
      const beam = Math.exp(-6 * (x + y * 0.6 - 0.21) ** 2 - 9 * (y - 0.51) ** 2)
      const pool = Math.exp(-10 * x * x) * focus
      const noise = (random() - 0.5) * (4 + 40 * floor * pool)
      const v = 7 + noise + 31 * beam + 50 * pool
      const k = (j * w + i) * 4
      image.data[k] = v
      image.data[k + 1] = v + 2 + 6 * beam
      image.data[k + 2] = v + 1 + 3 * beam
      image.data[k + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  for (let i = 0; i < 8500; i++) {
    const x = random() * w, y = random() * h
    const f = Math.max(0, 1 - Math.abs(y / h - 0.65) * 6)
    ctx.fillStyle = i % 3 ? 'rgba(0,0,0,' + f * 0.32 + ')' : 'rgba(228,232,220,' + f * 0.28 + ')'
    ctx.fillRect(x, y, 0.5 + random() * 2.4, 0.4 + random())
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function contacts(scene) {
  const pad = document.createElement('canvas')
  pad.width = pad.height = 128
  const ctx = pad.getContext('2d')
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [radius, opacity] of [[0, 1], [0.32, 0.92], [0.58, 0.5], [1, 0]]) {
    gradient.addColorStop(radius, 'rgba(0,0,0,' + opacity + ')')
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const material = new MeshBasicMaterial({ map: new CanvasTexture(pad), transparent: true, depthWrite: false })
  const geometry = new PlaneGeometry(2.65, 2.75)
  for (const side of [-1, 1]) {
    const padMesh = new Mesh(geometry, material)
    padMesh.rotation.x = -Math.PI / 2
    padMesh.position.set(-side * 1.3, -0.89, side * 1.11)
    scene.add(padMesh)
  }
  return material
}

function disposeWorld(scene) {
  const resources = new Set()
  scene.traverse(node => {
    if (!node.isMesh) return
    resources.add(node.geometry)
    for (const material of [node.material].flat()) {
      resources.add(material)
      if (material.map) resources.add(material.map)
    }
  })
  resources.add(scene.background)
  for (const resource of resources) resource?.dispose()
}

export function createScene(canvas, { fail, rest }) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power' })
  if (!context) throw new Error('No WebGL2')
  const world = new Scene()
  const renderer = new WebGLRenderer({ canvas, context })
  renderer.localClippingEnabled = true
  renderer.transmissionResolutionScale = 0.6
  const camera = new PerspectiveCamera(36, 1, 0.1, 80)
  let raf = 0, previous = 0, inView = true, disposed = false, compiled = false
  let resize, visibility, timeline
  const lost = () => fail()
  const stop = () => {
    cancelAnimationFrame(raf)
    previous = raf = 0
  }
  function dispose() {
    if (disposed) return
    disposed = true
    stop()
    timeline?.kill()
    visibility?.disconnect()
    resize?.disconnect()
    document.removeEventListener('visibilitychange', wake)
    canvas.removeEventListener('webglcontextlost', lost)
    disposeWorld(world)
    studio?.dispose()
    renderer.dispose()
    if (!context.isContextLost()) renderer.forceContextLoss()
  }

  const pose = { entry: 0, hold: 0, flash: 0, frame: 0 }
  const active = () => !disposed && inView && !document.hidden
  function request() {
    if (!raf && active()) raf = requestAnimationFrame(draw)
  }
  function wake() {
    if (!active()) { timeline?.pause(); stop(); return }
    if (timeline && timeline.progress() < 1) timeline.resume()
    request()
  }
  function sequence() {
    timeline?.kill()
    timeline = gsap.timeline({ onUpdate: request, paused: !active() })
    return timeline
  }

  let weight, shadow, key, gripLight, edge, studio
  let target = 0, position = { x: 0, v: 0 }, returning = false
  let width = 0, height = 0, slow = 0, ratio = 0
  let limit = navigator.hardwareConcurrency <= 4 ? 1.25 : 2
  function fit() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!(width && height)) return
    ratio = Math.min(devicePixelRatio, limit, Math.sqrt(2400000 / (width * height)))
    renderer.setDrawingBufferSize(width, height, ratio)
    camera.aspect = width / height
    request()
  }
  function draw(now) {
    raf = 0
    if (!active() || !width || !height || !compiled) return
    try {
      const dt = previous ? Math.min((now - previous) / 1000, 0.08) : 1 / 60
      previous = now
      if (dt > 0.025 && ratio > 1 && ++slow >= 6) {
        limit = Math.max(1, ratio * 0.75)
        slow = 0
        fit()
      }
      position = springStep(position, target, dt)
      const moving = Math.abs(position.x - target) > 0.0005 || Math.abs(position.v) > 0.01
      if (!moving) {
        position = { x: target, v: 0 }
        if (returning) { returning = false; rest() }
      }
      const { entry, hold, flash, frame } = pose
      const amount = position.x * (1 - frame)
      const span = Math.max(6.45 - frame * 1.7, (width < 700 ? 5.7 : 6.1) / camera.aspect)
      const distance = 10.4 + (1 - entry) * 1.3 - frame * 0.5
      camera.fov = Math.atan(span / 20.8) * 360 / Math.PI
      camera.position.set(0, distance * 0.33 + amount * 0.28, distance * 0.944)
      camera.lookAt(0, 0.1 + amount * 0.19, 0)
      // The panel now occupies the other half. Ease the lens into its new
      // optical centre rather than snapping the subject across the screen.
      if (target === 1 && frame > 0 && canvas.closest('[data-auth=true]')) {
        const rtl = document.documentElement.dir === 'rtl'
        const dx = (innerWidth - width) * (rtl ? 0.5 : -0.5)
        const dy = (innerHeight - height) * -0.25
        camera.setViewOffset(width, height, dx * (1 - frame), dy * (1 - frame), width, height)
      } else camera.updateProjectionMatrix()
      weight.position.x = 0.08
      weight.position.y = amount * Math.min(span * 0.23, span * (liftConfig.distance + 12) / height)
      weight.userData.fill(0.16 + 0.84 * Math.min(1, position.x) * entry)
      weight.rotation.y = -0.86 - frame * 0.085 + 0.055 * (1 - entry) - amount * liftConfig.rotation
      weight.rotation.x = hold * 0.07 + amount * 0.08
      weight.rotation.z = amount * 0.075
      key.intensity = 0.12 + entry * 4.3 + flash * 3
      gripLight.intensity = 2.4 + 4 * hold + 2 * amount
      edge.intensity = 1.6 + 4 * amount + 6 * flash
      shadow.opacity = 0.98 - amount * 0.72
      world.backgroundIntensity = 0.18 + entry * 0.82
      renderer.render(world, camera)
      if (moving) request()
      else if (!timeline?.isActive()) previous = 0
    } catch { fail() }
  }

  try {
    world.background = sweep()
    const room = new RoomEnvironment()
    const maker = new PMREMGenerator(renderer)
    studio = maker.fromScene(room, 0.05, 0.1, 100, { size: 64 }) // blurred reflections: 64 looks the same as the default 256 and costs a quarter
    maker.dispose()
    room.dispose()
    weight = buildWeight(studio.texture)
    world.add(weight)
    shadow = contacts(world)
    world.add(new HemisphereLight(0xe4eeee, 0x61645d, 1.1))
    function light(color, intensity, x, y, z) {
      const lamp = new DirectionalLight(color, intensity)
      lamp.position.set(x, y, z)
      world.add(lamp)
      return lamp
    }
    key = light(0xf3f7ff, 3, -3, 5, 2)
    light(0xeaf2ff, 5.4, -2, 2, -4)
    edge = light(0xff7a3c, 2, 4, 2, -2)
    gripLight = new PointLight(new Color(0xffffff), 2.4)
    gripLight.position.set(0, 1.3, 0.95)
    world.add(gripLight)
    canvas.addEventListener('webglcontextlost', lost)
    document.addEventListener('visibilitychange', wake)
    resize = new ResizeObserver(fit)
    resize.observe(canvas)
    visibility = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; wake() })
    visibility.observe(canvas)
    fit()
    // The glass shaders are slow to build: let the browser build them off the main thread, then draw.
    renderer.compileAsync(world, camera).then(() => { compiled = true; request() }, lost)
    sequence().to(pose, { entry: 1, duration: 0.96, ease: 'power2.out' })
  } catch (error) {
    dispose()
    throw error
  }
  return {
    grip() {
      returning = false
      sequence().to(pose, { entry: 1, hold: 1, duration: 0.15, ease: 'power2.out' })
    },
    lift(x) {
      target = x
      returning = x === 0
      if (returning) sequence().to(pose, { entry: 1, hold: 0, duration: 0.18 })
      request()
    },
    complete() {
      sequence().to(pose, { flash: 1, entry: 1, duration: 0.14 })
        .to(pose, { flash: 0, duration: 0.25 })
        .to(pose, { frame: 1, hold: 0, duration: 0.58, ease: 'power2.inOut' }, 0.37)
    },
    finish() {
      timeline?.kill()
      pose.frame = pose.entry = 1
      pose.hold = pose.flash = target = 0
      request()
    },
    dispose
  }
}

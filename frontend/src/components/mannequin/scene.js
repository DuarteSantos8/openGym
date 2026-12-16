// The three.js side of the mannequin rig (EP26-T01, E5a). Loaded on demand by
// components/mannequin/Mannequin.jsx, and only once the device has said it can make a WebGL
// context: the sheet shows a still picture instead when it cannot. It draws the rig from the
// skeleton in poses.js, plays a pattern's loop only while it is asked to, and frees everything
// on dispose().
import * as THREE from 'three'
import { studioRig } from './studio.js'
import { skeletonAt, keyFrameFor, loopFor, poseFor, captionFrameAt, VIEW_BETA } from './poses.js'

// Fit a complete loop in camera space once per angle. A long bone's bounding
// sphere leaves too much dead space above and below the subject. Transform its
// tight local box instead. The same bounds are reused on resize and playback.
function fitLoop(scene, camera, apply, pattern, angle) {
  // Lie-down movements are viewed from above rather than end-on, so their
  // opposite arm and leg stay visible in every preset.
  const overhead = pattern === 'core'
  const profile = pattern === 'isolation' ? Math.PI / 4 : VIEW_BETA
  const beta = angle === 'front' ? -Math.PI / 2 : angle === 'back' ? Math.PI / 2 : -profile
  const elevation = overhead ? (angle === 'default' ? .42 : 1.07) : .11
  camera.position.set(-Math.cos(beta), Math.tan(elevation), -Math.sin(beta)).normalize().multiplyScalar(5)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()

  const frames = poseFor(pattern)
  const bounds = new THREE.Box3()
  const box = new THREE.Box3()
  const view = new THREE.Matrix4()
  const gather = mesh => {
    if (!mesh.isMesh) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
    bounds.union(box.copy(mesh.geometry.boundingBox).applyMatrix4(view))
  }
  for (const [i, frame] of frames.entries()) {
    const end = frames[i + 1]?.at ?? loopFor(pattern)
    for (let step = 0; step < 16; step++) {
      apply(skeletonAt(pattern, frame.at + (end - frame.at) * step / 16))
      scene.updateMatrixWorld()
      scene.traverse(gather)
    }
  }
  return bounds.expandByScalar(.035)
}

export async function createMannequinScene(container, { pattern, exerciseId, onFrame, onError } = {}) {
  const loop = loopFor(pattern)
  if (!loop) throw Object.assign(new Error('no pose for ' + pattern), { code: 'npose' })

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2))
  container.append(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .05, 30)
  scene.add(new THREE.HemisphereLight(0xdde9f3, 0x6f7569, 1.2))
  function light(color, intensity, x, y, z) {
    const lamp = new THREE.DirectionalLight(color, intensity)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  light(0xfffbee, 2.1, -2.5, 4, 2)
  light(0xd0ff6a, 1.8, 2, 1.6, -2.5)
  light(0x9fc1ec, .85, -1.8, .2, -3)
  const apply = studioRig(scene, pattern, exerciseId)
  let angle = 'default', rate = 1
  let bounds = fitLoop(scene, camera, apply, pattern, angle)

  const key = keyFrameFor(pattern)
  let clock = key ? key.at : 0
  let playing = false, raf = 0, last = 0, disposed = false, shown = null

  const paint = () => {
    const s = skeletonAt(pattern, clock)
    if (s) apply(s)
    // The words beside the rig follow the pose, but only when the pose actually changes.
    const frame = captionFrameAt(pattern, clock)
    if (frame !== shown) { shown = frame; onFrame?.(frame) }
  }
  const render = () => { if (!disposed) renderer.render(scene, camera) }

  const tick = () => {
    raf = 0
    if (disposed) return
    if (playing) {
      const now = performance.now()
      const dt = last ? now - last : 16
      last = now
      clock = (clock + dt * rate) % loop
      paint()
    }
    render()
    if (playing) raf = requestAnimationFrame(tick)
  }
  const request = () => { if (!raf && !disposed) raf = requestAnimationFrame(tick) }

  const resize = () => {
    const w = container.clientWidth || 260, h = container.clientHeight || 340
    // Keep the canvas at the panel's CSS size even when its backing buffer is HiDPI.
    renderer.setSize(w, h)
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3())
    const scale = Math.max(size.x / w, size.y / h) * .54
    camera.left = center.x - scale * w
    camera.right = center.x + scale * w
    camera.top = center.y + scale * h
    camera.bottom = center.y - scale * h
    camera.updateProjectionMatrix()
    // Keep the soft contact shadow under the subject even in a tall, narrow sheet.
    const floor = new THREE.Vector3(0, 0, pattern === 'core' ? -.2 : .1).project(camera)
    container.style?.setProperty('--mm-contact', `${(1 + floor.x) * 50}% ${(1 - floor.y) * 50}%`)
    render()
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null
  ro?.observe(container)
  const onLost = ev => { ev.preventDefault(); onError?.() }
  renderer.domElement.addEventListener('webglcontextlost', onLost)

  paint()
  resize()

  return {
    play() { if (playing || disposed) return; playing = true; last = 0; request() },
    pause() { playing = false; last = 0; if (raf) { cancelAnimationFrame(raf); raf = 0 } },
    seek(ms) { if (disposed) return; clock = ms; paint(); render() },
    speed(value) { if ([.25, .5, 1].includes(value)) rate = value },
    view(value) {
      if (disposed || value === angle || !['default', 'front', 'back'].includes(value)) return
      angle = value
      bounds = fitLoop(scene, camera, apply, pattern, angle)
      paint()
      resize()
    },
    dispose() {
      disposed = true
      playing = false
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      ro?.disconnect()
      renderer.domElement.removeEventListener('webglcontextlost', onLost)
      const resources = new Set()
      scene.traverse(mesh => {
        if (mesh.isMesh) { resources.add(mesh.geometry); resources.add(mesh.material) }
      })
      for (const resource of resources) resource.dispose()
      renderer.dispose()
      renderer.forceContextLoss?.()
      renderer.domElement.remove()
    },
  }
}

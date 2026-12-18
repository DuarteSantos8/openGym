// Optional, on-demand Three.js anatomy scene. One WebGL context, one frame gate,
// explicit abort/cleanup, no continuous rendering or external assets.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { NEUTRAL } from './muscle-3d.js'
import { ANATOMY_MODEL_BYTES, anatomyRenderRatio, createFrameGate, createAnatomyTap } from './anatomy-runtime.js'

const SELECTED = new THREE.Color(0xffffff)
const abortError = () => Object.assign(new Error('Anatomy load cancelled'), { name: 'AbortError' })
const materialsOf = mesh => Array.isArray(mesh.material) ? mesh.material : [mesh.material]

function disposeModel(model) {
  const geometry = new Set(), materials = new Set()
  model?.traverse(o => {
    if (!o.isMesh) return
    if (o.geometry) geometry.add(o.geometry)
    for (const m of materialsOf(o)) if (m) materials.add(m)
  })
  for (const g of geometry) g.dispose()
  for (const m of materials) m.dispose()
}

export async function createAnatomyScene(container, { url, colors, onPick, studio = false, reduceMotion = false, signal }) {
  if (signal?.aborted) throw abortError()
  let renderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  } catch {
    throw Object.assign(new Error('webgl'), { code: 'webgl' })
  }
  const canvas = renderer.domElement
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20)
  let disposed = false, visible = true, model = null, controls = null, ro = null, io = null
  let mid, size, levels = {}, selected = null
  const meshes = new Map(), tap = createAnatomyTap()
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
  const media = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  let pickable = []
  let width = 0, height = 0, ratio = 0
  const gate = createFrameGate({
    requestFrame: fn => requestAnimationFrame(fn),
    cancelFrame: id => cancelAnimationFrame(id),
    draw: () => {
      const moving = controls.update()
      renderer.render(scene, camera)
      return moving && controls.enableDamping
    },
  })
  const updateVisibility = () => {
    if (document.hidden || !visible) tap.reset()
    gate.setActive(!disposed && !!controls && visible && !document.hidden)
  }
  const onMotion = e => {
    if (!controls || disposed) return
    controls.enableDamping = !e.matches
    gate.request()
  }
  const onLost = ev => {
    ev.preventDefault()
    if (disposed) return
    dispose()
    onPick?.({ lost: true })
  }
  const onDown = e => tap.down(e)
  const onMove = e => tap.move(e)
  const onCancel = e => tap.cancel(e)
  const onUp = e => {
    if (disposed || !controls || !tap.up(e)) return
    const r = canvas.getBoundingClientRect()
    if (!r.width || !r.height) return
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hit = ray.intersectObjects(pickable, false)[0]
    onPick?.({ id: hit ? hit.object.name : null })
  }
  const resize = () => {
    if (disposed) return
    const w = container.clientWidth, h = container.clientHeight
    if (!w || !h) return
    const dpr = anatomyRenderRatio(w, h, globalThis.devicePixelRatio)
    if (w !== width || h !== height || dpr !== ratio) {
      width = w; height = h; ratio = dpr
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      camera.aspect = w / h; camera.updateProjectionMatrix()
    }
    gate.request()
  }
  function dispose() {
    if (disposed) return
    disposed = true
    gate.dispose(); tap.reset()
    ro?.disconnect(); io?.disconnect()
    controls?.removeEventListener('change', gate.request); controls?.dispose()
    document.removeEventListener('visibilitychange', updateVisibility)
    globalThis.removeEventListener?.('resize', resize)
    media?.removeEventListener?.('change', onMotion)
    signal?.removeEventListener('abort', dispose)
    canvas.removeEventListener('pointerdown', onDown)
    canvas.removeEventListener('pointermove', onMove)
    canvas.removeEventListener('pointerup', onUp)
    canvas.removeEventListener('pointercancel', onCancel)
    canvas.removeEventListener('lostpointercapture', onCancel)
    canvas.removeEventListener('webglcontextlost', onLost)
    disposeModel(model)
    renderer.dispose(); renderer.forceContextLoss?.(); canvas.remove()
  }
  const paint = () => {
    if (disposed) return
    for (const [name, m] of meshes) {
      if (studio) {
        const level = name === NEUTRAL ? 0 : Math.max(0, Math.min(4, levels[name] | 0))
        const active = name === selected && name !== NEUTRAL
        const mat = m.material
        if (level) mat.color.setRGB(...colors[level]).convertSRGBToLinear()
        else mat.color.setHex(0x58657a)
        if (active) mat.color.lerp(SELECTED, 0.18)
        mat.emissive.copy(mat.color).multiplyScalar(active ? 0.48 : level ? 0.13 : 0.02)
        continue
      }
      m.material.color.setRGB(...colors[name === NEUTRAL ? 0 : Math.max(0, Math.min(4, levels[name] | 0))])
      if (name === selected && name !== NEUTRAL) m.material.color.lerp(SELECTED, 0.45)
      m.material.emissive.setHex(name === selected && name !== NEUTRAL ? 0x222222 : 0x000000)
    }
    gate.request()
  }

  try {
    canvas.addEventListener('webglcontextlost', onLost)
    signal?.addEventListener('abort', dispose, { once: true })
    container.append(canvas)
    // The shipped GLB embeds every buffer and has no textures or external references.
    const modelUrl = new URL(url, document.baseURI)
    if (modelUrl.origin !== document.location.origin) throw new Error('Anatomy model must be local')
    const response = await fetch(modelUrl.href, { signal })
    if (!response.ok) throw new Error('Anatomy model request failed')
    if (Number(response.headers.get('content-length')) > ANATOMY_MODEL_BYTES) throw new Error('Anatomy model exceeds budget')
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength > ANATOMY_MODEL_BYTES) throw new Error('Anatomy model exceeds budget')
    if (disposed || signal?.aborted) throw abortError()
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const gltf = await loader.parseAsync(bytes, new URL('.', modelUrl).href)
    if (disposed || signal?.aborted) { disposeModel(gltf.scene); throw abortError() }
    model = gltf.scene
    const originals = new Set()
    model.traverse(o => {
      if (!o.isMesh) return
      for (const m of materialsOf(o)) if (m) originals.add(m)
      o.material = new THREE.MeshStandardMaterial({ roughness: studio ? 0.46 : 0.62, metalness: studio ? 0.14 : 0, color: new THREE.Color(...colors[0]),
        ...(o.name === NEUTRAL ? { transparent: true, opacity: studio ? 0.9 : 0.55, depthWrite: studio } : {}) })
      if (o.name === NEUTRAL) o.renderOrder = 1
      meshes.set(o.name, o)
    })
    for (const material of originals) material.dispose()
    pickable = [...meshes.values()].filter(m => m.name !== NEUTRAL)
    scene.add(model)
    if (studio) {
      // Keep the soft key and edge highlights consistent as the camera orbits.
      scene.add(camera)
      camera.add(new THREE.HemisphereLight(0xe4edff, 0x737fa2, 1.05))
      for (const [hex, intensity, x, y, z] of [
        [0xfffaff, 2.65, -3, 4, 4], [0x99c9ff, 3.8, 4, 2, -3], [0x73f6dd, 2.6, -4, 0, -3],
      ]) {
        const light = new THREE.DirectionalLight(hex, intensity)
        light.position.set(x, y, z)
        camera.add(light, light.target)
      }
    } else {
      scene.add(new THREE.HemisphereLight(0xf4f8ff, 0x70796a, 2.1))
      const key = new THREE.DirectionalLight(0xffffff, 2.3); key.position.set(1.5, 2.5, 3); scene.add(key)
      const rim = new THREE.DirectionalLight(0xddffa9, 3.2); rim.position.set(-2, 1.5, -3); scene.add(rim)
    }
    const box = new THREE.Box3().setFromObject(model)
    mid = box.getCenter(new THREE.Vector3()); size = box.getSize(new THREE.Vector3())
    camera.position.set(mid.x, mid.y, mid.z + size.y * 2.1)
    controls = new OrbitControls(camera, canvas)
    controls.target.copy(mid)
    Object.assign(controls, { enablePan: false, enableDamping: !(media?.matches ?? reduceMotion), dampingFactor: 0.12,
      minPolarAngle: Math.PI * 0.2, maxPolarAngle: Math.PI * 0.8, minDistance: size.y * 0.9, maxDistance: size.y * 3 })
    controls.addEventListener('change', gate.request)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onCancel)
    canvas.addEventListener('lostpointercapture', onCancel)
    document.addEventListener('visibilitychange', updateVisibility)
    globalThis.addEventListener?.('resize', resize)
    media?.addEventListener?.('change', onMotion)
    ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null
    ro?.observe(container)
    io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([e]) => {
      visible = e.isIntersecting; updateVisibility()
    }) : null
    io?.observe(container)
    resize(); updateVisibility()
    return {
      meshNames: [...meshes.keys()],
      setColors(next) { colors = next; paint() },
      setLevels(next) { levels = next || {}; paint() },
      highlight(id) { selected = id || null; paint() },
      setView(view) {
        if (disposed || !['front', 'back'].includes(view)) return
        // Flush residual orbit inertia, then set an exact view with no animated camera travel.
        const damping = controls.enableDamping
        controls.enableDamping = false; controls.update()
        const distance = camera.position.distanceTo(mid)
        camera.position.set(mid.x, mid.y, mid.z + (view === 'front' ? distance : -distance))
        controls.target.copy(mid); controls.update(); controls.enableDamping = damping
        gate.request()
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}

import {
  BoxGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, DirectionalLight, DoubleSide, ExtrudeGeometry, Group,
  LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, Path, PerspectiveCamera,
  PlaneGeometry, PMREMGenerator, PointLight, RingGeometry, Scene, Shape, SphereGeometry, SRGBColorSpace, TorusGeometry, TubeGeometry,
  Vector2, Vector3, WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { LETTERS } from './ritual.js'

const HALF = 2.3 // half the bar
const PLATE = 1.5 // radius of the session's plate

function texture(w, h, draw, color) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  const map = new CanvasTexture(canvas)
  if (color) map.colorSpace = SRGBColorSpace
  map.anisotropy = 8
  return map
}

const vec = c => 'vec3(' + [c.r, c.g, c.b].map(n => n.toFixed(4)).join(',') + ')'

// The iron of the Start and Finish rituals. `iron` is what ironFor() answers (ritual.js), `glass` the
// look, `accent` the light inside it. Everything is posed from `pose`; nothing here keeps time.
export function createRitual(canvas, { iron, glass, light, accent, ink, bg, font, lost }) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' })
  if (!context) throw new Error('No WebGL2')
  const renderer = new WebGLRenderer({ canvas, context, alpha: true })
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1.05
  const world = new Scene()
  const camera = new PerspectiveCamera(30, 1, 0.1, 80)
  const pmrem = new PMREMGenerator(renderer)
  const room = pmrem.fromScene(new RoomEnvironment(), 0.05, 0.1, 100, { size: 64 }) // as first-rep/scene.js
  pmrem.dispose()
  world.environment = room.texture
  world.environmentIntensity = glass ? 0.9 : 0.5
  for (const [strength, ...at] of [[2.6, -3, 6, 5], [2.2, 6, 2, -3], [2.4, -6, 2, -4]]) {
    const lamp = new DirectionalLight(0xeaf1ff, strength)
    lamp.position.set(...at)
    world.add(lamp)
  }
  const hue = new Color(accent)
  const glow = new PointLight(hue, 0, 9)
  glow.position.set(0, 0.2, 1.6)
  world.add(glow)

  // Hot iron: bright core, darker edges. The surface darkens as it heats, so the light comes from inside.
  const hots = []
  const ember = vec(hue.clone().multiplyScalar(0.25))
  const core = vec(hue.clone().lerp(new Color(0xffffff), 0.45))
  function hot(material, radius = '0.0') {
    const heat = { value: 0 }
    const base = material.color.clone()
    material.emissive.set(0xffffff)
    material.onBeforeCompile = shader => {
      shader.uniforms.uHeat = heat
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;')
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nuniform float uHeat;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float inner = clamp((1.0 - smoothstep(0.1, 1.05, ${radius})) * mix(0.05, 1.0, facing * facing), 0.0, 1.0);
          vec3 molten = mix(${ember}, ${vec(hue)}, smoothstep(0.0, 0.55, inner));
          molten = mix(molten, ${core}, smoothstep(0.5, 1.0, inner) * uHeat);
          totalEmissiveRadiance *= molten * uHeat;`)
    }
    material.customProgramCacheKey = () => 'hot' + radius + accent
    const set = h => {
      heat.value = h
      material.color.copy(base).multiplyScalar(1 - 0.85 * h)
      material.envMapIntensity = 1 - 0.85 * h
    }
    hots.push([material, set])
    return material
  }

  // Light inside cast glass: a level that stays flat while the glass moves round it.
  const level = { value: -9 }
  const liquid = glass && new MeshStandardMaterial({ color: hue.clone().multiplyScalar(0.3), roughness: 0.35, emissive: 0xffffff, side: DoubleSide })
  if (liquid) liquid.onBeforeCompile = shader => {
    shader.uniforms.uLevel = level
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld;\nuniform float uLevel;')
      .replace('#include <clipping_planes_fragment>', 'if (vWorld.y > uLevel) discard;')
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance *= gl_FrontFacing
        ? mix(${ember}, ${vec(hue)}, smoothstep(-0.9, 0.0, vWorld.y - uLevel)) : ${core};`)
  }
  if (glass) {
    renderer.transmissionResolutionScale = 0.6
    // Glass needs something real behind it: over a clear canvas three.js fills in half-white and it turns milky.
    world.background = texture(512, 512, (g, s) => {
      g.fillStyle = bg
      g.fillRect(0, 0, s, s)
      const pool = g.createRadialGradient(s / 2, s * 0.56, 0, s / 2, s * 0.56, s * 0.52)
      const c = '#' + hue.getHexString()
      pool.addColorStop(0, c)
      pool.addColorStop(1, c + '00')
      g.globalAlpha = light ? 0.3 : 0.18
      g.fillStyle = pool
      g.fillRect(0, 0, s, s)
    }, true)
  }

  const cast = () => new MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.03, transmission: 1, thickness: 0.55, ior: 1.42, attenuationColor: hue, attenuationDistance: 2.6,
    specularIntensity: 0.7, envMapIntensity: light ? 0.8 : 1,
  })
  const metal = (color, metalness, roughness) => new MeshStandardMaterial({ color, metalness, roughness })
  const body = radius => glass ? cast() : hot(metal(0x33373e, 0.62, 0.55), radius)
  const steel = hot(metal(0xc9ced6, 0.95, 0.28))
  const hook = metal(0xc9ced6, 0.95, 0.28)
  const frame = metal(0x1b1d21, 0.55, 0.5)
  const stripe = metal(hue, 0, 0.5)
  const filled = mesh => {
    if (!glass) return mesh
    const inner = new Mesh(mesh.geometry, liquid)
    inner.scale.setScalar(0.93)
    mesh.add(inner)
    return mesh
  }

  const rig = new Group()
  rig.rotation.y = -0.5
  world.add(rig)
  const hero = new Group()
  rig.add(hero)
  const parts = []
  const discs = []
  const rod = (radius, length) => new CylinderGeometry(radius, radius, length, 32).rotateZ(Math.PI / 2)
  const disc = (R, t) => new LatheGeometry([[0.1, -t / 2], [R * 0.3, -t / 2], [R * 0.34, -t * 0.3], [R * 0.8, -t * 0.3], [R * 0.85, -t / 2],
    [R * 0.97, -t / 2], [R, -t * 0.36], [R, t * 0.36], [R * 0.97, t / 2], [R * 0.85, t / 2], [R * 0.8, t * 0.3], [R * 0.34, t * 0.3],
    [R * 0.3, t / 2], [0.1, t / 2]].map(p => new Vector2(...p)), 64).rotateZ(Math.PI / 2)
  const put = (geometry, material, x) => {
    const mesh = new Mesh(geometry, material)
    mesh.userData.x = mesh.position.x = x
    hero.add(mesh)
    parts.push(mesh)
    return mesh
  }

  // Where the iron rests, how far apart its stand is, how wide the view, how far it sinks.
  let low = -0.92, gap = 1.12, wide = 4.75, sink = 0
  if (iron.kind === 'pairs') {
    const n = 26 // short pieces, so it can bend like a real one
    const piece = rod(0.055, 3.3 / n + 0.012)
    for (let i = 0; i < n; i++) put(piece, steel, -1.65 + (i + 0.5) * 3.3 / n)
    const plate = body('length(vObj.yz) / 0.95')
    for (const side of [-1, 1]) {
      put(rod(0.12, 0.07), steel, side * 1.62)
      put(rod(0.082, 0.66), steel, side * 1.97)
      let x = 1.66
      for (const w of iron.plates) {
        const share = Math.sqrt(w / iron.max)
        const R = Math.max(0.3, 0.92 * share), t = Math.max(0.06, 0.17 * share)
        discs.push(filled(put(disc(R, t), plate, side * (x + t / 2))))
        x += t + 0.008
      }
      if (iron.plates.length) discs.push(put(new TorusGeometry(0.75 * Math.max(0.3, Math.sqrt(iron.plates[0] / iron.max)), 0.012, 8, 64).rotateY(Math.PI / 2), stripe, side * (x - 0.02)))
    }
  } else if (iron.kind === 'dumbbell') {
    const head = body()
    const hex = new CylinderGeometry(0.72, 0.72, 0.72, 6).rotateZ(Math.PI / 2).toNonIndexed()
    hex.computeVertexNormals() // six flat faces, not a round barrel
    const edge = new TorusGeometry(0.71, 0.016, 6, 6).rotateY(Math.PI / 2)
    const label = texture(256, 256, (g, s) => {
      g.fillStyle = '#e6e9ed'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = '700 ' + s * (iron.label.length > 3 ? 0.26 : 0.36) + 'px ' + font
      g.fillText(iron.label, s / 2, s / 2)
    }, true)
    put(rod(0.12, 1.4), steel, 0)
    for (const side of [-1, 1]) {
      filled(put(hex, head, side * 1.02))
      put(edge, stripe, side * 0.67)
      put(edge, stripe, side * 1.37)
      const face = put(new PlaneGeometry(0.9, 0.9).rotateY(side * Math.PI / 2), new MeshBasicMaterial({ map: label, transparent: true }), side * 1.385)
      face.renderOrder = 1
    }
    low = -0.64
    gap = 1.02
    wide = 4.3
  } else if (iron.kind === 'kettlebell') {
    const m = body()
    const ball = filled(new Mesh(new SphereGeometry(0.86, 48, 32), m))
    ball.scale.y = 0.94
    const foot = new Mesh(new CylinderGeometry(0.5, 0.54, 0.2, 40), m)
    foot.position.y = -0.76
    const path = [[-0.46, 0.5], [-0.6, 1], [-0.42, 1.38], [0, 1.47], [0.42, 1.38], [0.6, 1], [0.46, 0.5]].map(([x, y]) => new Vector3(x, y, 0))
    const grip = new Mesh(new TubeGeometry(new CatmullRomCurve3(path), 64, 0.125, 16), glass ? steel : m)
    hero.add(ball, foot, grip, new Mesh(new TorusGeometry(0.868, 0.018, 8, 64).rotateX(Math.PI / 2), stripe))
    low = -0.86
    gap = 0.5
    wide = 4.3
    sink = 0.15
  } else { // no iron of its own: the blank plate that Finish will stamp
    const ring = new Mesh(new TorusGeometry(1, 0.013, 8, 72).rotateY(Math.PI / 2), stripe)
    ring.position.x = 0.1
    const blank = new Group()
    blank.add(filled(new Mesh(disc(1.12, 0.26), body('length(vObj.yz) / 1.2'))), ring)
    blank.rotation.y = -Math.PI / 2 + 0.1
    hero.add(blank)
    low = -1.12
    gap = 0.5
    wide = 4.3
  }

  const posts = [-1, 1].map(side => {
    const post = new Group()
    const box = (w, h, d, material, x, y, z) => {
      const mesh = new Mesh(new BoxGeometry(w, h, d), material)
      mesh.position.set(x, y, z)
      post.add(mesh)
    }
    if (iron.kind === 'pairs') {
      box(0.26, 9, 0.26, frame, 0, -3.95, -0.42)
      box(0.28, 0.05, 0.28, stripe, 0, 0.57, -0.42)
      box(0.2, 0.1, 0.52, hook, 0, -0.11, -0.02)
      box(0.2, 0.3, 0.07, hook, 0, 0, 0.22)
    } else { // a stand in two halves
      box(1, 0.1, 1.1, hook, 0, low - 0.05, 0)
      box(1, 0.06, 0.05, stripe, 0, low - 0.13, 0.53)
      box(0.26, 8, 0.26, frame, 0, low - 4.1, 0)
    }
    rig.add(post)
    return { post, side }
  })

  // The session's own plate, one notch in the edge for each record, walking round from the upper right.
  let medal = null
  let heatMedal = () => {}
  function stamp({ name, date, total, unit, records }) {
    const shape = new Shape()
    const at = Array.from({ length: Math.min(records, 8) }, (_, i) => Math.PI * 0.25 + i * 0.3)
    if (!at.length) shape.absarc(0, 0, PLATE, 0, Math.PI * 2, false)
    at.forEach((a, i) => {
      const next = i + 1 < at.length ? at[i + 1] : at[0] + Math.PI * 2
      shape.absarc(0, 0, PLATE, a + 0.07, next - 0.07, false)
      shape.lineTo(Math.cos(next) * PLATE * 0.9, Math.sin(next) * PLATE * 0.9)
    })
    shape.closePath()
    const hole = new Path()
    hole.absarc(0, 0, 0.15, 0, Math.PI * 2, true)
    shape.holes.push(hole)
    const geometry = new ExtrudeGeometry(shape, { depth: 0.2, bevelSize: 0.035, bevelThickness: 0.035, bevelSegments: 3, curveSegments: 72 }).translate(0, 0, -0.2)
    const before = hots.length
    const slab = filled(new Mesh(geometry, body('length(vObj.xy) / 1.6')))
    const draw = (fg, back) => (g, s) => {
      g.fillStyle = back
      g.fillRect(0, 0, s, s)
      g.fillStyle = g.strokeStyle = fg
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.lineWidth = 5
      for (const q of [0.485, 0.345]) { g.beginPath(); g.arc(s / 2, s / 2, s * q, 0, 7); g.stroke() }
      const fit = (text, size, width) => {
        g.font = '700 ' + size + 'px ' + font
        const over = g.measureText(text).width / width
        if (over > 1) g.font = '700 ' + size / over + 'px ' + font
        return text
      }
      // Along the rim letter by letter, except in scripts whose letters join: those stay whole.
      const rim = (text, up) => {
        const radius = s * 0.415
        if (!LETTERS.test(text)) { fit(text, s * 0.07, s * 0.42); g.fillText(text, s / 2, up ? s * 0.09 : s * 0.91); return }
        g.font = '700 ' + s * 0.078 + 'px ' + font
        const widths = [...text].map(c => g.measureText(c).width + s * 0.012)
        const sum = widths.reduce((a, b) => a + b, 0)
        let a = -sum / 2 / radius
        ;[...text].forEach((c, i) => {
          a += widths[i] / 2 / radius
          g.save()
          g.translate(s / 2, s / 2)
          g.rotate(up ? a : -a)
          g.translate(0, up ? -radius : radius)
          g.fillText(c, 0, 0)
          g.restore()
          a += widths[i] / 2 / radius
        })
      }
      rim(name.length > 20 ? name.slice(0, 19) + '…' : name, true)
      rim(date, false)
      g.fillText(fit(total, s * 0.2, s * 0.5), s / 2, s * 0.335)
      g.fillText(fit(unit, s * 0.13, s * 0.4), s / 2, s * 0.665)
    }
    const face = hot(metal(0xffffff, 0.5, 0.55), 'length(vObj.xy) / 1.6')
    face.map = texture(1024, 1024, glass ? draw('#f7ffe6', '#10160a') : draw('#d3d8df', '#2b2f35'), true)
    face.emissiveMap = texture(1024, 1024, draw('#000', '#777')) // stamped marks stay dark while the face glows
    if (glass) { face.transparent = true; face.opacity = 0.94 }
    const front = new Mesh(new RingGeometry(0.17, PLATE * 0.9, 72), face)
    front.position.z = 0.04
    medal = new Group()
    medal.add(slab, front)
    medal.visible = false
    world.add(medal)
    const own = hots.splice(before)
    heatMedal = h => own.forEach(([, set]) => set(h))
  }

  // The workout's name, one card per piece, standing behind the glass so the glass can bend it.
  const cards = []
  let dist = 12
  const drop = el => +(el.style.transform.match(/, ?(-?[\d.]+)px/)?.[1] || 0)
  function word(els) {
    for (const { mesh } of cards.splice(0)) {
      world.remove(mesh)
      mesh.material.map.dispose()
      mesh.material.dispose()
      mesh.geometry.dispose()
    }
    const box = canvas.getBoundingClientRect()
    aim()
    camera.updateMatrixWorld()
    const deep = dist + 2.2
    const px = 2 * Math.tan(camera.fov * Math.PI / 360) * deep / box.height
    for (const el of els) {
      const r = el.getBoundingClientRect()
      const css = getComputedStyle(el)
      const pad = r.height * 0.2, w = r.width + pad * 2, h = r.height + pad * 2
      const k = Math.min(devicePixelRatio, 2, 1400 / h, 2000 / w)
      const map = texture(w * k, h * k, g => {
        g.scale(k, k)
        g.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily
        g.fillStyle = ink
        g.direction = css.direction
        g.textAlign = 'center'
        const m = g.measureText(el.textContent)
        g.fillText(el.textContent, w / 2, pad + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent)
      }, true)
      const mesh = new Mesh(new PlaneGeometry(w * px, h * px), new MeshBasicMaterial({ map, alphaTest: 0.5, alphaToCoverage: true, toneMapped: false }))
      mesh.quaternion.copy(camera.quaternion)
      mesh.position.set((r.left + r.width / 2 - box.left - box.width / 2) * px, -(r.top - drop(el) + r.height / 2 - box.top - box.height / 2) * px, -deep)
        .applyMatrix4(camera.matrixWorld)
      world.add(mesh)
      cards.push({ mesh, el, y: mesh.position.y, px })
    }
    request()
  }

  const pose = { y: 0, part: 0, bend: 0, heat: 0, shake: 0, gather: 0, medal: 0, mheat: 0, fade: 1 }
  function aim() {
    camera.position.set(pose.shake * 0.08, 0.55 - pose.shake * 0.12, dist)
    camera.lookAt(0, 0.32 - dist * 0.012, 0)
  }
  let raf = 0
  let gone = false
  function draw() {
    raf = 0
    if (gone) return
    const p = pose
    const forged = medal && p.medal > 0.4
    if (glass) {
      const full = forged ? 0.42 + 0.58 * p.mheat : Math.max(p.heat, 0.14 + 0.86 * Math.min(1, p.y / 1.15))
      const bottom = forged ? -PLATE : low
      level.value = (forged ? 0.35 : p.y - sink) + bottom - 2 * bottom * full * 1.04
      for (const c of cards) c.mesh.position.y = c.y - drop(c.el) * c.px
    }
    aim()
    hero.position.y = p.y - sink
    if (iron.kind === 'pairs') {
      const k = p.bend + 0.012
      for (const mesh of parts) {
        const x = mesh.userData.x
        mesh.position.y = -k * (x / HALF) ** 2
        mesh.rotation.z = -2 * k * x / (HALF * HALF)
      }
      for (const mesh of discs) {
        mesh.position.x = mesh.userData.x * (1 - p.gather)
        mesh.scale.setScalar(1 + p.gather * 0.5)
      }
    }
    for (const { post, side } of posts) post.position.set(side * (gap + p.part * dist * 0.62), -sink, 0)
    for (const [material, set] of hots) set(material === steel ? p.heat * 0.9 : p.heat)
    glow.intensity = Math.max(p.heat * (1 - p.gather), p.mheat) * 7
    hero.visible = p.fade > 0
    if (medal) {
      medal.visible = p.medal > 0.001
      medal.scale.setScalar(p.medal || 0.001)
      medal.position.y = 0.35
      medal.rotation.set(-0.08, -0.42 * p.medal - 1.8 * (1 - p.medal), 0)
      heatMedal(p.mheat)
    }
    renderer.render(world, camera)
  }
  const request = () => { raf ||= requestAnimationFrame(draw) }
  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    dist = Math.max(wide / (0.536 * camera.aspect), 9.5)
    camera.updateProjectionMatrix()
    request()
  }
  const resize = new ResizeObserver(fit)
  resize.observe(canvas)
  canvas.addEventListener('webglcontextlost', lost)
  fit()

  function dispose() {
    if (gone) return
    gone = true
    cancelAnimationFrame(raf)
    resize.disconnect()
    canvas.removeEventListener('webglcontextlost', lost)
    world.traverse(o => {
      o.geometry?.dispose()
      if (!o.material) return
      for (const key of ['map', 'emissiveMap']) o.material[key]?.dispose()
      o.material.dispose()
    })
    world.background?.dispose?.()
    room.dispose()
    renderer.dispose()
    if (!context.isContextLost()) renderer.forceContextLoss()
  }
  return { pose, stamp, word, request, dispose }
}

import {
  BufferGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Plane, RepeatWrapping, SRGBColorSpace
} from 'three'

// All maps are local.
function paint(size, draw, repeat = 1) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  draw(canvas.getContext('2d'), size)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.wrapS = map.wrapT = RepeatWrapping
  map.repeat.set(repeat, repeat)
  map.anisotropy = 4
  return map
}

function endStamp(ctx, n) {
  ctx.translate(n / 2, n / 2)
  ctx.scale(n / 512, n / 512)
  ctx.textAlign = 'center'
  // A dark cut and a lower lip under the ink read as recessed, even at a grazing angle.
  function stamp(text, y, size, ink) {
    ctx.font = '900 ' + size + 'px Arial, sans-serif'
    ctx.fillStyle = '#797f7a'
    ctx.fillText(text, 0, y + 2)
    ctx.strokeStyle = '#030504'
    ctx.lineWidth = 5
    ctx.strokeText(text, 0, y)
    ctx.fillStyle = ink
    ctx.fillText(text, 0, y)
  }
  const lime = '#c7ff38'
  stamp('20', 47, 169, '#e2e6df')
  stamp('K G', 110, 43, lime)
  stamp('I R O N V A N E', -91, 29, '#cdd0cd')
  ctx.fillStyle = lime
  ctx.fillRect(-28, 140, 9, 30)
  ctx.beginPath()
  ctx.moveTo(-15, 140)
  for (const [x, y] of [[-3, 140], [5, 160], [13, 140], [25, 140], [11, 170], [-1, 170]]) ctx.lineTo(x, y)
  ctx.fill()
}

function knurl(ctx, size) {
  ctx.fillStyle = '#717779'
  ctx.fillRect(0, 0, size, size)
  for (const sign of [-1, 1]) {
    for (let x = -size; x < size * 2; x += 16) {
      for (const [shift, color] of [[0, '#1c2021'], [3, '#d9dedc']]) {
        ctx.strokeStyle = color
        ctx.lineWidth = 2.6
        ctx.beginPath()
        ctx.moveTo(x + shift, 0)
        ctx.lineTo(x + shift + sign * size, size)
        ctx.stroke()
      }
    }
  }
}

// Sweep filleted corners along the die profile. At the end faces the outline
// narrows and then steps back into the head to form the recessed label pocket.
function headGeometry() {
  const outline = []
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3
    for (let j = -3; j <= 3; j++) {
      const b = a + j * Math.PI / 18
      outline.push([0.88 * Math.cos(a) + 0.12 * Math.cos(b), 0.88 * Math.sin(a) + 0.12 * Math.sin(b)])
    }
  }
  const profile = [
    [0.75, -0.56], [0.88, -0.55], [0.985, -0.45], [1, -0.4],
    [1, -0.32], [0.986, -0.30], [0.986, -0.27], [1, -0.25],
    [1, 0.245], [0.989, 0.265], [0.989, 0.286], [1, 0.306],
    [1, 0.39], [0.993, 0.428], [0.887, 0.536], [0.845, 0.55],
    [0.79, 0.55], [0.767, 0.534], [0.754, 0.502], [0.733, 0.496]
  ]
  const g = new BufferGeometry()
  const vertices = [], uv = [], indices = []
  const count = outline.length
  profile.forEach(([r, z], i) => {
    const start = indices.length
    outline.forEach(([x, y], j) => {
      vertices.push(r * x, r * y, z)
      uv.push(j / count * 3, z / 2)
      if (!i) return
      const a = (i - 1) * count + j, b = (i - 1) * count + (j + 1) % count
      indices.push(a, b, a + count, b, b + count, a + count)
    })
    if (i) g.addGroup(start, indices.length - start, i === 6 ? 1 : i === 10 ? 2 : 0)
  })
  for (const front of [false, true]) {
    const [r, z] = profile[front ? profile.length - 1 : 0]
    const base = vertices.length / 3
    const start = indices.length
    outline.forEach(([x, y], i) => {
      vertices.push(x * r, y * r, z)
      uv.push(x / 2 + 0.5, y / 2 + 0.5)
      if (i > 1) indices.push(base, base + i - Number(front), base + i - Number(!front))
    })
    g.addGroup(start, indices.length - start, front ? 3 : 0)
  }
  g.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

// Cast in clear glass and filled with light. `weight.userData.fill(share)` sets how full the heads
// are, from the lowest point to the highest, wherever the weight hangs.
export function buildWeight(envMap) {
  const weight = new Group()
  const stamp = paint(512, endStamp)
  const steel = new MeshStandardMaterial({ color: 0xd4d6d6, metalness: 0.87, roughness: 0.23 })
  const band = new MeshStandardMaterial({ color: 0x272a29, metalness: 0.6, roughness: 0.28 })
  const glass = new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.03, transmission: 1, thickness: 0.55, ior: 1.42,
    attenuationColor: 0x9fe01e, attenuationDistance: 2.6, specularIntensity: 0.7, envMap, envMapIntensity: 0.9 })
  const surface = new Plane()
  surface.normal.set(0, -1, 0)
  const light = new MeshStandardMaterial({ color: 0xb5ef31, emissive: 0x7fc010, emissiveIntensity: 0.9, roughness: 0.35,
    side: DoubleSide, clippingPlanes: [surface] })
  const mark = new MeshBasicMaterial({ map: stamp, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
  const none = new MeshBasicMaterial({ visible: false })
  const stripe = new MeshStandardMaterial({ color: 0xb5ef31, roughness: 0.58 })
  const cross = paint(256, knurl)
  cross.repeat.set(1.4, 2.25)
  const grip = new MeshStandardMaterial({ map: cross, metalness: 0.69, roughness: 0.37, bumpMap: cross, bumpScale: 0.014 })
  function cylinder(geometry, material, z) {
    const mesh = new Mesh(geometry, material)
    mesh.rotation.x = Math.PI / 2
    mesh.position.z = z
    weight.add(mesh)
  }
  cylinder(new CylinderGeometry(0.154, 0.154, 2.5, 48), steel, 0)
  cylinder(new CylinderGeometry(0.161, 0.161, 1.68, 48), grip, 0)
  const head = headGeometry()
  const collars = [[0.165, 0.028, 0.86, band], [0.168, 0.018, 0.898, steel],
    [0.202, 0.064, 1.016, steel], [0.27, 0.074, 1.08, band], [0.294, 0.076, 1.136, steel]]
  const pair = collars.map(([r, length]) => new CylinderGeometry(r, r, length, 48))
  for (const side of [-1, 1]) {
    const end = new Mesh(head, [glass, stripe, glass, glass])
    const core = new Mesh(head, light)
    core.scale.setScalar(0.92)
    end.add(core, new Mesh(head, [none, none, none, mark]))
    end.position.z = side * 1.71
    if (side < 0) end.rotation.y = Math.PI
    weight.add(end)
    collars.forEach(([, , z, material], i) => cylinder(pair[i], material, side * z))
  }
  weight.userData.fill = share => { surface.constant = weight.position.y - 1 + 2 * share }
  return weight
}

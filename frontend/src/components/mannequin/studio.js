// Procedural surface of the existing pose rig. Dimensions are metres. The
// skeleton drives all animation, including the weights at the curl grips.
import * as THREE from 'three'
import { RIG } from './poses.js'

const steel = 0xb9c5c3
const graphite = 0x536260
const lime = 0xc5ff3a

// An oval section at each station along the bone. Columns are distance from its
// first joint, transverse radius, sagittal radius and optional sagittal offset.
// Two small center-line indentations pick out the sternum and spine.
function surface(profile, tint, target, chest) {
  const xyz = [], colors = [], indices = []
  const divisions = 24
  const base = new THREE.Color(tint), highlight = new THREE.Color(lime)
  const tights = new THREE.Color(graphite)
  for (const [row, [y, width, depth, offset = 0]] of profile.entries()) {
    const fabric = chest && y < .16 ? tights : base
    for (let i = 0; i < divisions; i++) {
      const angle = i / divisions * Math.PI * 2
      const x = Math.sin(angle), z = Math.cos(angle)
      const seam = chest && y > 0.26 && y < 0.54 ? 1 - 0.075 * Math.pow(z, 24) : 1
      xyz.push(x * width, y, z * depth * seam + offset)
      // Restrict colour to the anterior surface of an explicitly mapped target.
      const zone = target ? Math.sin(Math.PI * Math.max(0, Math.min(1, (y - target[0]) / target[1]))) : 0
      const amount = Math.min(1, Math.max(0, z + zone - 1)) ** 0.6
      const color = fabric.clone().lerp(highlight, amount)
      colors.push(color.r, color.g, color.b)
      if (!row) continue
      const a = (row - 1) * divisions + i, b = (row - 1) * divisions + (i + 1) % divisions
      indices.push(a, b, b + divisions, a, b + divisions, a + divisions)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

const torso = [
  [-.086, 0, 0], [-.065, .116, .092, -.014], [.012, .167, .121, -.026],
  [.085, .165, .113, -.013], [.135, .147, .101, -.006], [.154, .145, .1, -.004],
  [.163, .14, .094], [.2, .136, .091], [.26, .14, .094],
  [.357, .166, .111, .006], [.39, .18, .112], [.406, .185, .125, .005],
  [.441, .189, .128, .005], [.493, .186, .11, .004],
  [.551, .188, .083], [.574, .158, .07], [.605, .079, .057], [.615, 0, 0],
]

const head = [
  [-.113, 0, 0, .039], [-.102, .038, .051, .036], [-.068, .061, .074, .012],
  [-.034, .073, .088], [-.011, .078, .092], [.016, .078, .097], [.052, .073, .089],
  [.081, .057, .07, -.003], [.102, .034, .043], [.111, 0, 0],
]
const upperArm = [
  [-.044, 0, 0], [-.026, .037, .038], [.018, .044, .046], [.074, .05, .06],
  [.125, .051, .066, .002], [.174, .05, .061], [.203, .053, .058],
  [.25, .063, .076], [.302, .063, .072], [.344, .047, .047], [.362, 0, 0],
]
const forearm = [
  [-.021, 0, 0], [.003, .034, .025], [.055, .032, .029], [.126, .042, .039],
  [.197, .049, .048], [.23, .045, .046], [.269, .039, .041], [.303, 0, 0],
]
const thigh = [
  [-.055, 0, 0], [-.04, .04, .041], [-.013, .053, .055], [.026, .058, .062],
  [.09, .062, .069, .004], [.181, .078, .091, .012], [.276, .091, .103, .009],
  [.358, .094, .107], [.438, .084, .109, -.014], [.476, .047, .068], [.49, 0, 0],
]
const shin = [
  [-.034, 0, 0], [-.006, .034, .041], [.056, .03, .037], [.13, .036, .044],
  [.207, .048, .06, -.012], [.267, .06, .075, -.018], [.302, .059, .072, -.019],
  [.368, .05, .059], [.42, .05, .054], [.46, 0, 0],
]
const shoe = [
  [-.012, 0, 0, -.02], [0, .036, .034, -.034], [.043, .046, .051, -.051],
  [RIG.ankleInFoot, .046, .05, -.05], [.117, .047, .034, -.034],
  [.16, .052, .027, -.027], [.196, .043, .02, -.024], [RIG.footLen, 0, 0, -.02],
]
const grip = [
  [-.043, 0, 0], [-.03, .039, .029], [.003, .047, .037], [.029, .04, .033], [.049, 0, 0],
]

function dumbbell() {
  const group = new THREE.Group()
  group.name = 'dumbbell'
  const shaft = new THREE.MeshStandardMaterial({ color: 0xc6cece, metalness: .48, roughness: .32 })
  const rubber = new THREE.MeshStandardMaterial({ color: 0x2e3638, roughness: .51 })
  const edge = new THREE.MeshStandardMaterial({ color: lime, emissive: 0x233600 })
  function ring(x, length, r, material, segments) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, segments), material)
    mesh.rotation.z = Math.PI / 2
    mesh.position.x = x
    group.add(mesh)
  }
  ring(0, .17, .014, shaft, 12)
  for (const sign of [-1, 1]) {
    ring(sign * .09, .046, .062, rubber, 8)
    ring(sign * .111, .005, .063, edge, 8)
    ring(sign * .114, .004, .055, rubber, 8)
    ring(sign * .118, .007, .018, shaft, 12)
  }
  return group
}

// These chains lie in sagittal planes. Rotating on X keeps the anterior side
// of the surface aligned even when an arm reaches above the shoulder.
function align(mesh, a, b) {
  mesh.position.fromArray(a)
  mesh.rotation.set(Math.atan2(b[2] - a[2], b[1] - a[1]), 0, 0)
}

export function studioRig(scene, pattern, exerciseId) {
  const curl = pattern === 'isolation' && exerciseId === '0294'
  const squat = pattern === 'squat' && exerciseId === '1197'
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .51, metalness: .13 })
  const meshes = {}
  function add(name, geometry) {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    scene.add(mesh)
    meshes[name] = mesh
  }
  add('head', surface(head, steel))
  add('neck', surface([[.06, 0, 0], [.08, .063, .067], [.163, .052, .057], [.23, 0, 0]], steel))
  add('torso', surface(torso, steel, null, true))

  // Share immutable left/right surfaces.
  const sides = ['L', 'R']
  const limbs = {
    upperArm: surface(upperArm, steel, curl && [.021, .189]),
    forearm: surface(forearm, steel),
    hand: surface(grip, graphite),
    thigh: surface(thigh, graphite, squat && [.033, .368]),
    shin: surface(shin, graphite),
    foot: surface(shoe, 0x839392),
  }
  const weights = {}
  const armPlane = {}
  for (const side of sides) {
    for (const [kind, shape] of Object.entries(limbs)) add(kind + side, shape)
    if (curl) {
      weights[side] = dumbbell()
      scene.add(weights[side])
      // The planar rig has only 80 mm between hand and thigh centre lines.
      // Rotate each entire chain about its shoulder to clear the inner plate,
      // keeping segment lengths, elbow flexion and timing exactly as authored.
      const axis = new THREE.Vector3(0, 0, side === 'L' ? 1 : -1)
      armPlane[side] = new THREE.Quaternion().setFromAxisAngle(axis, 14 * Math.PI / 180)
      weights[side].quaternion.copy(armPlane[side])
    }
  }

  const palmOffset = new THREE.Vector3()
  const pivot = new THREE.Vector3()
  function apply(s) {
    align(meshes.torso, s.pelvis, s.chest)
    align(meshes.neck, s.chest, s.head)
    meshes.head.position.fromArray(s.head)
    meshes.head.rotation.x = meshes.neck.rotation.x
    for (const side of sides) {
      const elbow = s['elbow' + side], wrist = s['wrist' + side], knee = s['knee' + side]
      align(meshes['upperArm' + side], elbow, s['shoulder' + side])
      align(meshes['forearm' + side], wrist, elbow)
      align(meshes['thigh' + side], knee, s['hip' + side])
      align(meshes['shin' + side], s['ankle' + side], knee)
      align(meshes['foot' + side], s['heel' + side], s['toe' + side])
      const hand = meshes['hand' + side]
      align(hand, wrist, elbow)
      hand.position.add(palmOffset.set(0, -.043, 0).applyQuaternion(hand.quaternion))
      if (curl) {
        pivot.fromArray(s['shoulder' + side])
        for (const arm of [meshes['upperArm' + side], meshes['forearm' + side], hand]) {
          arm.position.sub(pivot).applyQuaternion(armPlane[side]).add(pivot)
          arm.quaternion.premultiply(armPlane[side])
        }
        weights[side].position.copy(hand.position)
      }
    }
  }
  return apply
}

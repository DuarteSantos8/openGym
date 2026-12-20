import * as T from 'three'
import { RoundedBoxGeometry } from '../../node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js'

export const pi = Math.PI
export const v = (x, y, z) => new T.Vector3(x, y, z)
export const material = (color, metalness = .1, roughness = .52, more) =>
  new T.MeshStandardMaterial({ color, metalness, roughness, ...more })

// Neutral die-cast, moulded rubber, punctuating lime and warm accent finishes.
export const graphite = material(0x393f43, .63, .44)
export const charcoal = material(0x272b2d, .25, .52)
export const rubber = material(0x191b1d, .07, .71)
export const ink = material(0x0c0e10, .22, .4)
export const chrome = material(0xc2c9ce, .96, .18)
export const steel = material(0x9aa1a2, .89, .34)
export const brass = material(0xf7ae38, .86, .24)
export const lime = material(0xb9f338, .21, .41)
export const teal = material(0x168f85, .23, .4)
export const amber = material(0xff8943, .22, .47)
export const paper = material(0xe3e2d5, .02, .84)
export const stone = material(0xb8b9b2, .12, .61)
export const grey = material(0x70767a, .4, .54)

export function add(parent, obj, x = 0, y = 0, z = 0) {
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}
export const group = (p, ...at) => add(p, new T.Group(), ...at)
export const mesh = (p, g, m, ...at) => add(p, new T.Mesh(g, m), ...at)
// r178's RoundedBox computes its face normals from unit-cube distances.
// Offset that cube's fillets in world space to avoid warping thin sheets.
const rounded = new RoundedBoxGeometry(1, 1, 1, 3, .25)
export function box(p, m, w, h, d, x, y, z, r = .035) {
  const g = new T.BufferGeometry()
  const normal = rounded.attributes.normal
  const pos = rounded.attributes.position.clone()
  const bevel = Math.min(r, w / 2, h / 2, d / 2)
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i,
      Math.sign(pos.getX(i)) * (w / 2 - bevel) + normal.getX(i) * bevel,
      Math.sign(pos.getY(i)) * (h / 2 - bevel) + normal.getY(i) * bevel,
      Math.sign(pos.getZ(i)) * (d / 2 - bevel) + normal.getZ(i) * bevel)
  }
  g.setAttribute('position', pos)
  g.setAttribute('normal', normal.clone())
  return mesh(p, g, m, x, y, z)
}
export const cyl = (p, m, r, h, x, y, z, r2 = r) =>
  mesh(p, new T.CylinderGeometry(r2, r, h, 64), m, x, y, z)
export const ring = (p, m, r, t, x, y, z, arc) =>
  mesh(p, new T.TorusGeometry(r, t, 16, 88, arc), m, x, y, z)

export function tube(p, m, r, points, closed = false) {
  const curve = new T.CatmullRomCurve3(points.map(a => v(...a)), closed)
  return mesh(p, new T.TubeGeometry(curve, points.length * 10, r, 12, closed), m)
}
export function lathe(p, m, profile, ...at) {
  return mesh(p, new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 96), m, ...at)
}
export function polygon(points) {
  return new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)))
}
export function cut(shape, x, y, r) {
  const hole = new T.Path()
  hole.absarc(x, y, r, 0, pi * 2, true)
  shape.holes.push(hole)
}
export function die(p, m, shape, d, x, y, z, bevel = .015) {
  const g = new T.ExtrudeGeometry(shape, {
    depth: d - 2 * bevel, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 4, curveSegments: 24,
  })
  g.translate(0, 0, bevel - d / 2)
  return mesh(p, g, m, x, y, z)
}
export function annulus(p, m, radius, hole, d, x, y, z, bevel = .015) {
  const shape = new T.Shape()
  shape.absarc(0, 0, radius, 0, pi * 2, false)
  cut(shape, 0, 0, hole)
  return die(p, m, shape, d, x, y, z, bevel)
}

// Raised two-stroke monogram on small products, based on the login weight's label.
export function mark(p, m, x, y, z, s) {
  const logo = group(p, x, y, z)
  box(logo, m, .26, 1, .08, -.7, 0, 0)
  die(logo, m, polygon([[-.43,.5],[-.12,.5],[.16,-.18],[.44,.5],[.74,.5],[.33,-.5],[.01,-.5]]), .08, 0, 0, 0)
  logo.scale.setScalar(s)
  return logo
}

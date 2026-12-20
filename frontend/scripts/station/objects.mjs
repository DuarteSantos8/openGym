import * as T from 'three'
import {
  pi, group, mesh, box, cyl, ring, tube, lathe, cut, die, polygon, annulus, mark,
  graphite, grey, charcoal, ink, rubber, lime, chrome, steel, brass, teal, amber, paper, stone,
} from './parts.mjs'

function notebook(active) {
  const root = new T.Group()
  root.rotation.set(.065, -.394, -.084)
  box(root, graphite, 2.92, 3.86, .14, 0, 0, -.28, .06)
  box(root, paper, 2.8, 3.78, .4, 0, 0, -.02, .06)
  for (let i = 0; i < 4; i++) box(root, stone, 2.81, 3.79, .012, 0, 0, -.16 + .08 * i)
  for (const [i, mat] of [lime, amber, teal].entries()) {
    box(root, mat, .42, .45, .07, 1.4, .98 - i * .59, .1 - i * .14)
  }
  for (let i = 0; i < 9; i++) {
    const y = 1.52 - i * .38
    ring(root, steel, .44, .061, -1.35, y, 0).rotation.x = pi / 2
    box(root, grey, 2, .018, .02, .19, y, .184)
  }
  const lid = group(root, -1.42, 0, .29)
  lid.rotation.y = active ? -.49 : 0
  box(lid, charcoal, 2.92, 3.86, .2, 1.42, 0, 0, .08)
  box(lid, graphite, 2.49, 3.78, .04, 1.59, 0, .108)
  box(lid, lime, .16, 3.76, .04, 2.52, 0, .15)
  mark(lid, lime, 1.33, 1.04, .14, .59)
  for (let i = 0; i < 3; i++) {
    const y = .17 - i * .53
    const m = i === 2 ? grey : lime
    box(lid, m, .37, .37, .045, .84, y, .132, .018)
    box(lid, graphite, .29, .29, .04, .84, y, .145)
    if (i < 2) {
      box(lid, lime, .23, .08, .05, .78, y - .012, .17).rotation.z = -.79
      box(lid, lime, .41, .08, .05, .975, y + .05, .17).rotation.z = .84
    }
    box(lid, i === 2 ? grey : paper, .88, .086, .036, 1.67, y, .141)
  }
  return root
}

function calendar(active) {
  const root = new T.Group()
  root.rotation.y = -.49
  root.scale.setScalar(.8)
  box(root, charcoal, 3.8, .15, 2.24, 0, -1.63, 0, .07)
  box(root, graphite, 3.76, 3.25, .135, 0, -.08, -.51).rotation.x = .325
  const front = group(root, 0, -.08, .51)
  front.rotation.x = -.325
  box(front, graphite, 3.77, 3.23, .13, 0, 0, 0)
  box(front, stone, 3.6, 3.1, .23, 0, 0, .17)
  box(front, paper, 3.64, 3.11, .086, 0, 0, .305)
  box(front, lime, 3.65, .67, .098, 0, 1.22, .326)
  for (let i = -2; i <= 2; i++) {
    const x = i * .69
    cyl(front, rubber, .105, .045, x, 1.3, .38).rotation.x = pi / 2
    ring(front, chrome, .345, .072, x, 1.54, .12).rotation.y = pi / 2
    if (i > -2) box(front, charcoal, .2, .06, .07, x, .62, .345)
  }
  die(front, graphite, polygon([[-.65,.41],[.61,.41],[.61,.12],[.015,-1.19],[-.41,-1.19],[.18,.045],[-.65,.045]]), .07, 0, 0, .361)
  for (const x of [-1.3, 1.3]) {
    for (let y = 0; y < 3; y++) box(front, y === 2 ? stone : teal, .22, .22, .033, x, .1 - y * .48, .35)
  }
  if (active) {
    // Curl the turning sheet around its actual binding holes.
    const turn = group(front, 0, 1.31, .47)
    turn.rotation.x = -1.23
    const page = new T.PlaneGeometry(3.58, 2.8, 1, 32)
    const pos = page.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const t = (1.4 - pos.getY(i)) / 2.8
      pos.setY(i, -Math.sin(t * 1.6) * 1.75)
      pos.setZ(i, (1 - Math.cos(t * 1.6)) * .61)
    }
    page.computeVertexNormals()
    const surface = paper.clone()
    surface.side = T.DoubleSide
    mesh(turn, page, surface)
  }
  return root
}

function journal(active) {
  const root = new T.Group()
  root.rotation.y = -.42
  root.rotation.x = .19
  for (const side of [-1, 1]) {
    const leaf = group(root, 0, -.35, 0)
    leaf.rotation.z = side * .085
    box(leaf, teal, 2.12, .19, 3.26, side * 1.04, 0, 0, .09)
    box(leaf, paper, 1.99, .3, 3.11, side, .24, 0, .07)
    for (const y of [.145, .215, .325]) box(leaf, stone, 2, .011, 3.12, side, y, 0)
    box(leaf, teal, 1.52, .02, .17, side, .394, -1.13)
    for (let i = 0; i < 7; i++) {
      const z = i * .31 - .73
      box(leaf, side === 1 ? grey : graphite, .95 + .28 * (i % 2), .02, .05, side - .14, .395, z)
      box(leaf, i % 3 ? teal : lime, .19, .02, .16, side + .67, .395, z)
    }
  }
  box(root, lime, .19, .041, 1.15, -.25, -.12, 1.35).rotation.y = -.065
  const pen = group(root, 1.05, .2, .13)
  pen.rotation.y = -.28
  cyl(pen, graphite, .094, 2.42, 0, 0, 0).rotation.x = pi / 2
  cyl(pen, brass, .088, .26, 0, 0, 1.34, .012).rotation.x = pi / 2
  cyl(pen, chrome, .105, .12, 0, 0, -.63).rotation.x = pi / 2
  box(pen, brass, .07, .085, .76, 0, .092, -.87)
  if (active) {
    const page = group(root, 0, .04, 0)
    page.rotation.z = -1.14
    box(page, paper, 1.99, .035, 3.11, -1, 0, 0)
    for (let i = 0; i < 7; i++) box(page, grey, 1.5, .02, .032, -1, .02, i * .31 - .7)
  }
  return root
}

function trophy() {
  const root = new T.Group()
  root.rotation.y = -.185
  box(root, charcoal, 2.13, .27, 1.46, 0, -1.94, 0, .088)
  box(root, graphite, 1.92, .61, 1.32, 0, -1.54, 0, .11)
  box(root, brass, 1.42, .36, .08, 0, -1.54, .684)
  mark(root, charcoal, 0, -1.54, .73, .232)
  lathe(root, brass, [[0,-1.25],[.89,-1.25],[.88,-1.14],[.77,-1.1],[.68,-1.1],[.64,-.98],
    [.33,-.78],[.25,-.65],[.21,-.42],[.26,-.23],[.44,-.12],[.58,-.08],[.8,.08],
    [.98,.32],[1.14,.74],[1.21,1.22],[1.24,1.66],[1.32,1.72],[1.31,1.78],
    [1.21,1.8],[1.15,1.55],[1.08,.92],[.93,.48],[.66,.2],[.32,.04],[0,0]])
  for (const side of [-1, 1]) {
    const handle = group(root)
    handle.scale.x = side
    tube(handle, brass, .087, [[1.11,1.46,0],[1.58,1.54,0],[1.91,1.39,0],[1.84,.95,0],
      [1.59,.62,0],[1.09,.28,0],[.69,-.22,0],[.45,-.15,0]])
  }
  const badge = group(root, 0, .89, 1.21)
  badge.rotation.x = -.166
  cyl(badge, charcoal, .51, .07, 0, 0, 0).rotation.x = pi / 2
  ring(badge, brass, .525, .046, 0, 0, .04)
  const star = polygon(Array.from({ length: 10 }, (_, i) => {
    const angle = pi * (.5 + i / 5), r = i % 2 ? .195 : .409
    return [r * Math.cos(angle), r * Math.sin(angle)]
  }))
  die(badge, brass, star, .088, 0, 0, .075)
  return root
}

function timer(active) {
  const root = new T.Group()
  root.rotation.set(.16, .32, -.25)
  const face = (m, r, d, z) => { cyl(root, m, r, d, 0, -.22, z).rotation.x = pi / 2 }
  face(graphite, 1.6, .57, -.09)
  face(steel, 1.63, .22, .175)
  face(ink, 1.48, .09, .28)
  ring(root, chrome, 1.53, .077, 0, -.22, .299)
  ring(root, lime, .95, .047, 0, -.22, .34, 1.2).rotation.z = .368
  for (let i = 0; i < 60; i++) {
    const tick = group(root, 0, -.22, .351)
    tick.rotation.z = i * pi / 30
    const major = i % 5 === 0
    box(tick, major ? paper : grey, major ? .072 : .038, major ? .25 : .117,
      .033, 0, major ? 1.22 : 1.3, 0)
  }
  const hand = group(root, 0, -.22, .4)
  hand.rotation.z = active ? -1.8 : -1.09
  box(hand, lime, .111, 1.59, .045, 0, .51, 0)
  face(chrome, .15, .09, .45)
  mark(root, paper, 0, -.85, .37, .28)
  ring(root, steel, .42, .069, 0, 1.86, 0)
  for (const side of [-1, 0, 1]) {
    const button = group(root, 0, -.22, 0)
    button.rotation.z = side * .811
    const on = active && side === 0
    cyl(button, chrome, .195, .28, 0, 1.69, 0)
    cyl(button, side ? graphite : lime, side ? .23 : .3, .29, 0, on ? 1.814 : 1.97, 0)
    cyl(button, side ? chrome : lime, side ? .25 : .313, .05, 0, on ? 1.96 : 2.12, 0)
  }
  return root
}

function gear() {
  const root = new T.Group()
  root.rotation.set(.03, -.59, .15)
  const teeth = []
  for (let i = 0; i < 9; i++) {
    for (const [delta, r] of [[-.35,1.53],[-.245,1.64],[-.18,2.02],[.18,2.02],[.245,1.64],[.35,1.53]]) {
      const a = (i + delta) * pi * 2 / 9
      teeth.push([Math.cos(a) * r, Math.sin(a) * r])
    }
  }
  const shape = polygon(teeth)
  cut(shape, 0, 0, .65)
  for (let i = 0; i < 6; i++) {
    const a = i * pi / 3
    cut(shape, Math.cos(a) * 1.21, Math.sin(a) * 1.21, .185)
  }
  die(root, steel, shape, .69, 0, 0, 0, .069)
  annulus(root, graphite, .949, .586, .89, 0, 0, 0, .046)
  annulus(root, lime, .806, .697, .057, 0, 0, .463)
  ring(root, chrome, .636, .035, 0, 0, .446)
  return root
}

export const objects = { notebook, calendar, journal, trophy, timer, gear }

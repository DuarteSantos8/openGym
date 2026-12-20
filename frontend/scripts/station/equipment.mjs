import * as T from 'three'
import { buildWeight } from '../../src/first-rep/model.js'
import {
  add, amber, annulus, box, charcoal, chrome, cut, cyl, die, graphite, group, ink, lathe,
  lime, mark, material, pi, ring, rubber, steel, teal, tube,
} from './parts.mjs'

function rack(active) {
  const root = new T.Group()
  root.rotation.y = -.62
  root.scale.setScalar(.92)
  for (const x of [-1.86, 1.86]) {
    for (const z of [-.8, 1.02]) box(root, rubber, .36, .19, .5, x, -1.16, z)
    box(root, graphite, .26, .16, 2.25, x, -1.055, .11)
    box(root, steel, .22, 2.14, .21, x, -.06, .05).rotation.x = -.53
    box(root, graphite, .25, 1.96, .22, x, -.07, -.75).rotation.x = .19
  }
  const weight = buildWeight()
  for (const h of [0, 1]) {
    const y = -.68 + 1.24 * h, z = .41 - .73 * h
    for (const side of [-1, 1]) {
      const lip = z + .57 * side
      box(root, graphite, 3.62, .24, .34, 0, y, lip)
      box(root, lime, 3.46, .047, .03, 0, y, lip + .165)
      box(root, rubber, 3.56, .05, .35, 0, y + .137, lip)
    }
    for (const x of [-1.86, 1.86]) {
      box(root, graphite, .24, .3, 1.54, x, y, z)
      for (const s of [-.55, .55]) {
        cyl(root, chrome, .068, .27, x, y, z + s).rotation.z = pi / 2
      }
    }
    for (const x of [-1.15, -.39, .39, 1.15]) {
      const lift = active && h && x === .39 ? .42 : 0
      add(root, weight.clone(), x, y + .46 + lift, z).scale.setScalar(.336)
    }
  }
  return root
}

function plates(active) {
  const root = new T.Group()
  root.rotation.y = -.36
  for (let i = 0; i < 3; i++) {
    const disc = group(root, 0, (i - 1) * .59 + (active ? i * .22 : 0), 0)
    disc.rotation.x = -pi / 2
    disc.rotation.z = -.16 + .11 * i
    const shape = new T.Shape()
    shape.absarc(0, 0, 1.76, 0, pi * 2, false)
    cut(shape, 0, 0, .32)
    for (let j = 0; j < 3; j++) {
      const slot = new T.Path()
      const a = j * pi * 2 / 3 + pi / 2
      slot.absarc(0, 0, 1.37, a + .36, a - .36, true)
      slot.absarc(0, 0, .87, a - .36, a + .36, false)
      shape.holes.push(slot)
    }
    die(disc, i === 2 ? charcoal : rubber, shape, .54, 0, 0, 0, .06)
    annulus(disc, i === 2 ? lime : steel, 1.825, 1.76, .059, 0, 0, .07)
    annulus(disc, steel, .46, .23, .586, 0, 0, 0)
    annulus(disc, ink, .78, .445, .04, 0, 0, .275)
    ring(disc, chrome, .396, .026, 0, 0, .293)
    ring(disc, i === 2 ? lime : rubber, 1.56, .039, 0, 0, .26)
    for (let j = -1; j <= 1; j++) {
      const logo = group(disc)
      logo.rotation.z = j * pi * 2 / 3
      mark(logo, lime, 0, -1.107, .273, .3)
    }
  }
  return root
}

function treadmill(active) {
  const root = new T.Group()
  root.rotation.y = -.95
  root.scale.setScalar(.89)
  const belt = group(root, 0, -.98, 0)
  box(belt, charcoal, 2.1, .3, 4.2, 0, 0, 0, .15)
  box(belt, rubber, 1.64, .34, 4.15, 0, 0, 0, .15)
  for (let i = 0; i < 30; i++) {
    const z = -1.59 + .115 * i + (active ? .057 : 0)
    box(belt, ink, 1.55, .012, .014, 0, .171, z)
  }
  box(belt, graphite, 2.13, .48, .7, 0, .12, -1.81, .13)
  for (const s of [-1, 1]) {
    const x = .954 * s
    for (const z of [-1.79, 1.79]) box(belt, rubber, .225, .14, .4, x, -.2, z)
    box(belt, graphite, .29, .41, 4.29, x, 0, 0, .12)
    box(belt, lime, .012, .055, 3.97, 1.097 * s, .045, 0)
    box(belt, steel, .22, .036, 3.4, x, .202, .31)
    for (let j = 0; j < 3; j++) {
      box(belt, lime, .064, .015, .29, .697 * s, .172, -.974 + j * 1.08 + (active ? .54 : 0))
    }
    cyl(belt, chrome, .08, .03, 1.092 * s, -.02, 1.93).rotation.z = pi / 2
    box(root, steel, .2, 2.62, .26, x, .342, -1.46).rotation.x = -.16
    box(root, graphite, .245, .66, .32, x, -.436, -1.334).rotation.x = -.16
    box(root, graphite, .22, .19, 1.8, x, 1.06, -.825, .084).rotation.x = .11
    box(root, lime, .23, .197, .056, x, .998, -.245)
  }
  box(root, graphite, 2.31, .35, .77, 0, 1.26, -1.544, .136)
  const consoleDeck = group(root, 0, 1.805, -1.69)
  consoleDeck.rotation.x = -.39
  box(consoleDeck, graphite, 1.75, 1.06, .256, 0, 0, 0, .12)
  box(consoleDeck, ink, 1.5, .81, .05, 0, .03, .122)
  tube(consoleDeck, lime, .025, [[-.6,0],[-.32,0],[-.21,.21],[-.064,-.16],[.1,.09],[.2,0],[.6,0]].map(([x,y]) => [x,y,.166]))
  for (const [x,m] of [[-.28, lime], [0, steel], [.28, amber]]) {
    cyl(root, m, .085, .04, x, 1.446, -1.29)
  }
  return root
}

function bands(active) {
  const root = new T.Group()
  for (const [i, m] of [teal, amber, lime].entries()) {
    const loop = group(root, (1-i) * .148, .647 * (i - 1), (1-i) * .11)
    loop.rotation.y = [-.51, .23, .66][i]
    const stretch = active && i === 2
    loop.scale.x = stretch ? 2.22 : 1.63
    loop.scale.z = stretch ? .753 : 1
    annulus(loop, m, 1, .916, .616, 0, 0, 0, .023).rotation.x = pi / 2
    for (const side of [-1, 1]) {
      ring(loop, charcoal, 1.022, .012, 0, side * .228, 0).rotation.x = pi / 2
    }
    const patch = group(loop, 0, 0, 1.023)
    box(patch, rubber, .405, .549, .05, 0, 0, 0)
    mark(patch, m, 0, 0, .035, .268).scale.x = .163
  }
  return root
}

// Continuous laminated roll, from the leading flat edge into a three-turn spiral.
function mat(active) {
  const root = new T.Group()
  root.rotation.y = -.77
  const roll = active ? -1.36 : -.75
  const leading = 1.83
  function layer(m, radius) {
    const path = new T.Shape()
    path.moveTo(leading, -radius)
    for (const side of [0, 1]) {
      for (let i = 0; i <= 270; i++) {
        const k = side ? 270 - i : i
        const a = k * pi / 45, r = radius - side * .089 - k / 450
        path.lineTo(roll - r * Math.sin(a), -r * Math.cos(a))
      }
    }
    path.lineTo(leading, -radius + .089)
    path.closePath()
    die(root, m, path, 3.17, 0, 0, 0, .005).rotation.y = -pi/2
  }
  layer(teal, .84)
  layer(rubber, .744)
  for (let z = roll + .695; z < leading - .198; z += .069) {
    box(root, charcoal, 3.09, .01, .016, 0, -.647, z)
  }
  box(root, lime, 3.15, .01, .055, 0, -.647, leading - .116)
  mark(root, lime, 1.076, -.632, leading - .594, .343).rotation.x = -pi/2
  return root
}

function roller() {
  const root = new T.Group()
  root.rotation.y = -.681
  const body = group(root)
  body.rotation.y = pi / 2
  annulus(body, rubber, .879, .665, 3.48, 0, 0, 0, .058)
  annulus(body, lime, .708, .565, 3.497, 0, 0, 0, .028)
  annulus(body, charcoal, .593, .526, 3.336, 0, 0, 0, .021)
  for (const z of [-1.683, 1.683]) {
    annulus(body, graphite, .904, .794, .128, 0, 0, z, .036)
  }
  for (let k = 0; k < 14; k++) {
    const section = group(body)
    section.rotation.z = 2 * pi * k / 14
    for (const s of [-1, 1]) {
      box(section, graphite, .38, .24, .872, 0, .93, .467 * s, .077)
      for (const z of [1.116, 1.475]) {
        box(section, charcoal, .353, .278, .314, 0, .927, z * s, .077)
      }
    }
  }
  return root
}

function bag(active) {
  const root = new T.Group()
  root.rotation.y = -.634
  box(root, charcoal, 3.95, 1.92, 1.86, 0, -.396, 0, .528)
  box(root, rubber, 3.864, .42, 1.782, 0, -1.184, 0, .19)
  for (const s of [-1, 1]) {
    const end = group(root, 1.893 * s, -.513, 0)
    end.rotation.y = s * pi / 2
    box(end, graphite, 1.597, 1.489, .43, 0, 0, 0, .21)
    box(end, rubber, 1.406, 1.02, .12, 0, -.167, .228, .055)
    for (let i = -3; i <= 3; i++) {
      box(end, graphite, .067, .846, .064, .185*i, -.167, .282)
    }
    box(end, teal, 1.364, .088, .102, 0, .306, .263)
    ring(end, steel, .148, .038, 0, .65, .24)
    box(end, rubber, .184, .336, .078, 0, .429, .245)
    box(end, chrome, .199, .055, .064, 0, .523, .287)
  }
  box(root, graphite, 1.926, .979, .277, 0, -.591, .964, .132)
  box(root, ink, 1.771, .082, .04, 0, -.319, 1.095)
  box(root, chrome, .296, .068, .046, .583, -.318, 1.127)
  mark(root, lime, 0, -.718, 1.112, .435)
  box(root, material(0x020305, 0, 1), 3.088, .059, .84, 0, .568, 0)
  const flap = group(root, 0, .598, -.412)
  flap.rotation.x = active ? -.724 : 0
  box(flap, graphite, 3.058, .099, .848, 0, 0, .412)
  box(flap, lime, 3.046, .062, .042, 0, 0, .836)
  box(flap, chrome, .297, .079, .092, active ? -1.324 : 1.324, .012, .848)
  for (const s of [-1, 1]) {
    for (const x of [-1.129, 1.129]) {
      box(root, rubber, .272, 1.431, .128, x, -.457, .925 * s)
      box(root, steel, .307, .219, .136, x, .158, .976 * s)
      box(root, charcoal, .217, .127, .137, x, .158, 1.005 * s)
    }
    const path = [[-1.129,.201,1],[-1.059,.898,.849],[-.67,1.475,.65],
      [-.32,1.59,.599],[.32,1.59,.599],[.67,1.475,.65],[1.059,.898,.849],[1.129,.201,1]]
    tube(root, rubber, .097, path.map(([x,y,z]) => [x,y,z*s]))
    tube(root, graphite, .134, path.slice(2,6).map(([x,y,z]) => [x,y,z*s]))
    for (const x of [-.494, .494]) {
      cyl(root, lime, .138, .065, x, 1.541, .624 * s).rotation.z = pi / 2 - x * .612
    }
  }
  return root
}

// Neutral display bust. The tapered jaw and crown share the same neck pivot in both poses.
function profile(active) {
  const root = new T.Group()
  root.rotation.y = -.48
  const shell = material(0x93999e, .62, .43)
  const jersey = lathe(root, graphite, [[0,-1.672],[1.443,-1.672],[1.514,-1.652],
    [1.561,-1.592],[1.541,-1.313],[1.482,-1.093],[1.38,-.933],[1.119,-.798],
    [.799,-.704],[.55,-.579],[.327,-.554],[0,-.573]])
  jersey.scale.z = .544
  for (const s of [-1, 1]) {
    tube(root, teal, .055, [[.897*s,-.73,.01],[1.031*s,-.856,.303],[1.112*s,-1.114,.532],[1.094*s,-1.622,.594]])
  }
  mark(root, lime, 0, -1.234, .844, .331)
  cyl(root, shell, .48, .725, 0, -.279, -.09, .438)
  cyl(root, rubber, .643, .17, 0, -.602, -.059, .568)
  ring(root, lime, .588, .047, 0, -.561, -.059).rotation.x = pi/2
  const head = group(root, 0, .642, 0)
  head.rotation.y = active ? .586 : .026
  head.rotation.x = active ? .195 : -.036
  head.rotation.z = active ? -.108 : 0
  const face = lathe(head, shell, [[0,-.952],[.217,-.918],[.41,-.779],[.572,-.621],
    [.674,-.382],[.75,-.148],[.774,.206],[.74,.45],[.674,.646],[.514,.814],
    [.337,.888],[.18,.931],[0,.951]])
  const pos = face.geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    pos.setZ(i, pos.getZ(i) * 1.054 + .409 * Math.max(0, -.178-y) ** 1.73)
  }
  face.geometry.computeVertexNormals()
  const arc = Array.from({ length: 19 }, (_, i) => {
    const t = i/18*pi
    return [.964*Math.cos(t), .078 + Math.sin(t), 0]
  })
  tube(head, rubber, .112, arc)
  tube(head, lime, .061, arc.map(([x,y,z])=>[1.078*x, 1.053*y, z+.052]))
  for (const s of [-1, 1]) {
    const pad = group(head, s * .693, -.073, 0)
    pad.rotation.y = s * pi / 2
    for (const [m,r,h,z] of [[rubber,.405,.205,.095],[steel,.362,.119,.242],
      [graphite,.366,.128,.346],[lime,.313,.036,.424],[rubber,.235,.052,.442]]) {
      cyl(pad, m, r, h, 0, 0, z).rotation.x = pi/2
    }
  }
  return root
}

export const equipment = { rack, plates, treadmill, bands, mat, roller, bag, profile }

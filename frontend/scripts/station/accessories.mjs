import * as T from 'three'
import {
  amber, annulus, box, brass, charcoal, chrome, cyl, die, graphite, grey, group, ink,
  lathe, lime, mark, material, mesh, paper, pi, polygon, ring, rubber, steel, teal, tube,
} from './parts.mjs'

function roundRect(parent, mat, w, h, depth, radius, x, y, z, bevel = .038) {
  const face = new T.Shape()
  const corners = [[1,1], [-1,1], [-1,-1], [1,-1]]
  for (const [i, [sx, sy]] of corners.entries()) {
    face.absarc(sx * (w/2 - radius), sy * (h/2 - radius), radius, i*pi/2, (i+1)*pi/2)
  }
  face.closePath()
  return die(parent, mat, face, depth, x, y, z, bevel)
}

function disc(p, m, r, d, x, y, z) {
  const obj = cyl(p, m, r, d, x, y, z)
  obj.rotation.x = pi/2
  return obj
}

function scale() {
  const root = new T.Group()
  root.rotation.y = -.53
  const face = group(root)
  face.rotation.x = -pi/2
  roundRect(face, rubber, 3.6, 3.48, .425, .44, 0, 0, -.08, .114)
  roundRect(face, steel, 3.75, 3.63, .125, .441, 0, 0, .113)
  roundRect(face, graphite, 3.75, 3.63, .156, .441, 0, 0, .238)
  for (const x of [-1.204, 1.204]) {
    roundRect(face, charcoal, .853, 2.836, .119, .36, x, -.061, .31)
    for (let j = 0; j < 10; j++) {
      box(face, rubber, .715, .032, .017, x, -.563 + j * .121, .374)
    }
    for (const y of [-1.026, .872]) {
      roundRect(face, steel, .624, .533, .077, .182, x, y, .393, .031)
    }
  }
  const dial = group(face, 0, .823, .389)
  disc(dial, rubber, .877, .182, 0, 0, 0)
  ring(dial, chrome, .812, .058, 0, 0, .072)
  disc(dial, paper, .764, .073, 0, 0, .068)
  for (let i = -9; i <= 9; i++) {
    const tick = group(dial)
    tick.rotation.z = i*pi/12
    box(tick, i > 4 ? teal : ink, .061, i%3 ? .113 : .241, .025, 0, i%3 ? .641 : .584, .112)
  }
  const needle = group(dial)
  needle.rotation.z = .568
  die(needle, material(0xd93614), polygon([[-.068,-.191],[0,.663],[.068,-.191]]), .045, 0, 0, .142)
  disc(dial, graphite, .137, .066, 0, 0, .159)
  mark(face, lime, 0, -.826, .342, .489)
  return root
}

function camera() {
  const root = new T.Group()
  root.rotation.y = -.506
  roundRect(root, graphite, 3.9, 2.37, 1.18, .274, 0, -.139, 0, .098)
  roundRect(root, rubber, 3.801, 1.786, 1.27, .153, 0, -.281, 0, .092)
  box(root, rubber, .884, 2.035, 1.612, -1.562, -.253, .222, .295)
  box(root, graphite, .836, .287, 1.334, -1.525, .816, .174, .141)
  cyl(root, steel, .287, .212, -1.396, 1.105, .165)
  cyl(root, lime, .222, .06, -1.396, 1.239, .165)
  cyl(root, rubber, .318, .186, 1.465, 1.108, 0)
  cyl(root, steel, .277, .048, 1.465, 1.226, 0)
  const prism = polygon([[-.626,0],[-.384,.495],[.373,.495],[.616,0]])
  die(root, graphite, prism, 1.135, .117, 1.019, 0, .083)
  mark(root, paper, .12, 1.257, .579, .278)
  disc(root, amber, .092, .05, 1.53, .784, .607)
  for (const x of [-1,1]) {
    ring(root, steel, .157, .05, x * 2.012, .538, -.092).rotation.y = .766*x
  }
  const lens = group(root, .156, -.171, .594)
  disc(lens, steel, 1.088, .169, 0, 0, .071)
  disc(lens, graphite, 1.045, .865, 0, 0, .586)
  disc(lens, lime, 1.067, .081, 0, 0, .286)
  for (let i = 0; i < 68; i++) {
    const grip = group(lens)
    grip.rotation.z = i * pi / 34
    box(grip, rubber, .066, .106, .482, 0, 1.026, .66)
  }
  disc(lens, rubber, 1.022, .174, 0, 0, 1.036)
  annulus(lens, charcoal, .967, .684, .102, 0, 0, 1.136)
  for (const r of [.748, .825, .906]) ring(lens, graphite, r, .019, 0, 0, 1.183)
  ring(lens, chrome, .981, .026, 0, 0, 1.139)
  const glass = material(0x156661, .85, .165)
  const convex = mesh(lens, new T.SphereGeometry(.675, 64, 32), glass, 0, 0, 1.076)
  convex.scale.z = .244
  disc(lens, ink, .41, .052, 0, 0, 1.215)
  ring(lens, teal, .389, .018, 0, 0, 1.242)
  ring(lens, steel, .535, .023, 0, 0, 1.188, .605).rotation.z = 1.931
  return root
}

function tools() {
  const root = new T.Group()
  root.rotation.set(-.077, -.455, .043)
  roundRect(root, graphite, 3.72, 3.351, .636, .385, 0, 0, -.092, .106)
  roundRect(root, steel, 3.61, 3.23, .085, .33, 0, 0, .218)
  roundRect(root, charcoal, 3.52, 3.14, .099, .303, 0, 0, .297)
  for (const [y, x, accent] of [[.899, .479, lime], [0, -.748, teal], [-.899, .876, lime]]) {
    roundRect(root, ink, 2.932, .253, .084, .114, 0, y, .354, .019)
    box(root, accent, 1.43+x, .087, .06, (x-1.43)/2, y, .396)
    box(root, grey, 1.43-x, .057, .035, (x+1.43)/2, y, .396)
    disc(root, rubber, .398, .151, x, y, .471)
    disc(root, steel, .357, .195, x, y, .592)
    disc(root, accent, .296, .069, x, y, .716)
    for (let i = -1; i <= 1; i++) box(root, graphite, .037, .237, .032, x+i*.089, y, .75)
  }
  return root
}

function nutrition() {
  const root = new T.Group()
  const peel = material(0xffffff, .041, .362, { vertexColors: true })
  const contour = [[0,-1.031],[.28,-1.171],[.498,-1.244],[.756,-1.134],[.988,-.886],
    [1.21,-.454],[1.379,.054],[1.39,.47],[1.184,.907],[.827,1.068],
    [.506,1.058],[.151,.864],[0,.81]]
  const curve = new T.CatmullRomCurve3(contour.map(([x,y]) => new T.Vector3(x,y,0)))
  const surface = lathe(root, peel, curve.getPoints(64).map(p => [p.x,p.y]), 0, -.329, 0)
  const pos = surface.geometry.attributes.position
  const colors = []
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const a = Math.atan2(z, x)
    const lobe = Math.cos(5*a + y*.11) * Math.hypot(x,z)
    const k = 1 + (.024 + .012*y) * lobe
    pos.setXYZ(i, x*k, y * (1 + .047*lobe), z*k)
    const t = Math.max(0, y * .34 + .16 + .28 * Math.sin(2*a) + .071 * Math.sin(29*a + y))
    const shade = new T.Color(0xac1012).lerp(new T.Color(0xff7b19), t * t)
    colors.push(shade.r, shade.g, shade.b)
  }
  surface.geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  surface.geometry.computeVertexNormals()
  const wood = material(0x724827, .03, .92)
  tube(root, wood, .085, [[0,.342,0],[0,.868,.05],[-.105,1.137,.035],[-.319,1.342,-.105]])
  const stalk = group(root, -.129, 1.153, .036)
  stalk.rotation.z = .398
  stalk.rotation.x = -.556
  const leaf = new T.PlaneGeometry(1, 1, 32, 8)
  const lamina = leaf.attributes.position
  for (let i = 0; i < lamina.count; i++) {
    const t = lamina.getX(i) + .5, s = lamina.getY(i)
    const width = Math.sin(t*pi)
    lamina.setXYZ(i, 1.565*t, .852*width*s, width * (.264 - .275 * Math.abs(s)))
  }
  leaf.computeVertexNormals()
  mesh(stalk, leaf, material(0x669c0a, .06, .436, { side: T.DoubleSide }))
  tube(stalk, lime, .019, Array.from({ length: 17 }, (_,i) => [i*1.565/16, 0, .264*Math.sin(i*pi/16)]))
  return root
}

function learn() {
  const root = new T.Group()
  root.rotation.y = -.68
  root.scale.setScalar(.875)
  const crown = lathe(root, charcoal, [[0,-.968],[1.178,-.968],[1.257,-.946],[1.294,-.872],
    [1.292,-.768],[1.234,-.515],[1.263,-.112],[1.396,.285],[1.465,.49],[0,.512]])
  crown.scale.z = .948
  const edge = ring(root, lime, 1.272, .042, 0, -.828, 0)
  edge.rotation.x = pi/2
  edge.scale.y = .948
  mark(root, lime, 0, -.227, 1.205, .383).rotation.x = .188
  box(root, rubber, 3.79, .262, 3.79, 0, .611, 0, .069)
  box(root, graphite, 3.82, .097, 3.82, 0, .757, 0)
  const silk = material(0xf2b535, .412, .372)
  cyl(root, brass, .179, .108, 0, .831, 0)
  const cord = [[0,.827,.017],[.752,.846,.032],[1.376,.848,.139],[1.894,.836,.31],
    [1.983,.766,.32],[2.031,.286,.362],[2.044,-.101,.399]]
  tube(root, silk, .041, cord)
  const fringe = group(root, 2.044, -.113, .399)
  for (let i = 0; i < 18; i++) {
    const strand = group(fringe)
    strand.rotation.y = i * pi / 9
    tube(strand, i%2 ? silk : brass, .039, [[0,0,.054],[0,-.238,.068],
      [0,-.579,.118],[0,-.891 + Math.sin(i)*.044,.151]])
  }
  cyl(fringe, brass, .134, .207, 0, -.086, 0)
  cyl(fringe, silk, .146, .057, 0, -.133, 0)
  return root
}

function coach() {
  const root = new T.Group()
  root.rotation.set(-.133, -.519, -.073)
  const shell = new T.Shape()
  shell.moveTo(-1.488, 1.42)
  shell.lineTo(1.488, 1.42)
  shell.quadraticCurveTo(2.161, 1.42, 2.161, .744)
  shell.lineTo(2.161, -.41)
  shell.quadraticCurveTo(2.161, -1.076, 1.488, -1.076)
  shell.lineTo(-.39, -1.076)
  shell.lineTo(-1.404, -1.791)
  shell.lineTo(-1.404, -1.076)
  shell.quadraticCurveTo(-2.161, -1.076, -2.161, -.41)
  shell.lineTo(-2.161, .744)
  shell.quadraticCurveTo(-2.161, 1.42, -1.488, 1.42)
  die(root, graphite, shell, .683, 0, 0, -.04, .144)
  die(root, teal, shell, .119, 0, 0, .327, .055)
  const face = die(root, charcoal, shell, .186, 0, .004, .448, .076)
  face.scale.setScalar(.926)
  for (const x of [-1.168, 0, 1.168]) {
    disc(root, ink, .43, .116, x, .138, .567)
    ring(root, steel, .369, .036, x, .138, .632)
    disc(root, lime, .318, .111, x, .138, .642)
  }
  return root
}

export const accessories = { scale, camera, tools, nutrition, learn, coach }

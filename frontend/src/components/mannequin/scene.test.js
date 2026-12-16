import { afterEach, expect, it, vi } from 'vitest'
import { Box3, Vector3 } from 'three'
import { createMannequinScene } from './scene.js'
import { POSES, loopFor, poseFor } from './poses.js'

const { render } = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock('three', async importOriginal => ({
  ...await importOriginal(),
  WebGLRenderer: class {
    domElement = { addEventListener() {}, removeEventListener() {}, remove() {} }
    setPixelRatio() {}
    setSize() {}
    render = render
    dispose() {}
  },
}))

afterEach(() => {
  render.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup(pattern, onFrame, exerciseId) {
  let width = 240
  const host = { get clientWidth() { return width }, clientHeight: 340, append() {} }
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({}) }) })
  let resize
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = callback }
    observe() {}
    disconnect() {}
  })
  const rig = await createMannequinScene(host, { pattern, onFrame, exerciseId })
  return { rig, resizeTo(value) { width = value; resize() } }
}

it.each(Object.keys(POSES))('%s fits the actual camera at the key pose, throughout the loop, and after resize', async pattern => {
  const { rig, resizeTo } = await setup(pattern)
  const point = new Vector3()
  let worst
  render.mockImplementation((scene, camera) => {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    scene.traverse(mesh => {
      if (!mesh.isMesh) return
      const vertices = mesh.geometry.attributes.position
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld).project(camera)
        const extent = Math.max(Math.abs(point.x), Math.abs(point.y))
        if (extent > worst.extent) {
          worst = { ...worst, extent, geometry: mesh.geometry.type }
        }
      }
    })
  })
  try {
    const loop = loopFor(pattern)
    const times = [...poseFor(pattern).map(frame => frame.at), ...Array.from({ length: 64 }, (_, i) => i * loop / 64)]
    for (const width of [240, 354, 208, 240]) {
      worst = { extent: 0, width, at: 'resize' }
      resizeTo(width)
      expect(worst.extent, JSON.stringify(worst)).toBeLessThan(1)
      let max = worst
      for (const at of times) {
        worst = { extent: 0, width, at }
        rig.seek(at)
        if (worst.extent > max.extent) max = worst
      }
      expect(max.extent, JSON.stringify(max)).toBeLessThan(1)
    }
  } finally { rig.dispose() }
})

it.each([
  ['squat', '1197', ['thighL', 'thighR']],
  ['squat', '1760', []],
  ['isolation', '0294', ['upperArmL', 'upperArmR']],
  ['isolation', '0031', []],
])('limits the lime target tint to the pilot surfaces for %s %s', async (pattern, id, expected) => {
  const { rig } = await setup(pattern, null, id)
  try {
    const lit = render.mock.lastCall[0].children.filter(mesh => {
      const colors = mesh.geometry?.attributes.color
      if (!colors) return false
      for (let i = 0; i < colors.count; i++) {
        if (colors.getY(i) > .86 && colors.getZ(i) < .13) return true
      }
      return false
    })
    expect(lit.map(mesh => mesh.name)).toEqual(expected)
  } finally { rig.dispose() }
})

it('keeps plates attached and in frame through angle changes', async () => {
  const { rig, resizeTo } = await setup('isolation', null, '0294')
  try {
    const [scene, camera] = render.mock.lastCall
    const loads = scene.children.filter(o => o.name === 'dumbbell')
    expect(loads).toHaveLength(2)
    const vertex = new Vector3()
    const directions = []
    for (const view of ['front', 'back', 'default']) {
      rig.view(view)
      directions.push(camera.getWorldDirection(new Vector3()).toArray().join(','))
      for (const width of [210, 430]) {
        resizeTo(width)
        let fill = 0
        for (let i = 0; i < 20; i++) {
          rig.seek(i * loopFor('isolation') / 20)
          scene.updateMatrixWorld()
          camera.updateMatrixWorld()
          const hand = scene.getObjectByName('handL')
          expect(hand.position.distanceTo(loads[0].position)).toBeLessThan(0.001)
          for (const [index, side] of ['L', 'R'].entries()) {
            const thigh = new Box3().setFromObject(scene.getObjectByName('thigh' + side))
            expect(thigh.intersectsBox(new Box3().setFromObject(loads[index]))).toBe(false)
          }
          scene.traverse(o => {
            if (!o.isMesh) return
            const vertices = o.geometry.attributes.position
            for (let j = 0; j < vertices.count; j++) {
              vertex.fromBufferAttribute(vertices, j).applyMatrix4(o.matrixWorld).project(camera)
              fill = Math.max(fill, Math.abs(vertex.x), Math.abs(vertex.y))
            }
          })
        }
        expect(fill).toBeLessThan(1)
        expect(fill).toBeGreaterThan(0.81)
      }
    }
    expect(new Set(directions).size).toBe(3)
  } finally { rig.dispose() }
  const { rig: plain } = await setup('isolation', null, '0031')
  try { expect(render.mock.lastCall[0].getObjectByName('dumbbell')).toBeUndefined() } finally { plain.dispose() }
})

it('uses the requested speed without starting another draw loop', async () => {
  const onFrame = vi.fn()
  const { rig } = await setup('squat', onFrame)
  const callbacks = []
  vi.stubGlobal('requestAnimationFrame', f => callbacks.push(f))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.spyOn(performance, 'now').mockReturnValueOnce(10).mockReturnValueOnce(620).mockReturnValueOnce(820)
  try {
    rig.speed(0.5)
    expect(callbacks).toHaveLength(0)
    rig.play()
    callbacks.shift()()
    callbacks.shift()()
    expect(onFrame.mock.lastCall[0].name).toBe('bottom')
    expect(callbacks).toHaveLength(1)
    callbacks.shift()()
    expect(onFrame.mock.lastCall[0].name).toBe('ascending')
  } finally { rig.dispose() }
})

it.each([
  ['approaching the key pose', 900, 1],
  ['returning from the key pose', 2050, 2],
  ['before the loop wraps', 4300, 0],
  ['after the loop wraps', 100, 0],
])('reports the nearest displayed core pose when paused: %s', async (_, time, index) => {
  const onFrame = vi.fn()
  const { rig } = await setup('core', onFrame)
  try {
    rig.seek(time)
    rig.pause()
    expect(onFrame.mock.lastCall[0].note).toBe(poseFor('core')[index].note)
  } finally { rig.dispose() }
})

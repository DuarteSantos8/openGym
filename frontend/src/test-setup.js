// Vitest setup, run before every test file (vite.config.js test.setupFiles).
//
// Node 24 and later ship a Web Storage of their own: `localStorage` sits on the global and is
// unusable unless node was started with --localstorage-file (undefined, or a getter that throws).
// Vitest's happy-dom environment does not overwrite a global that already exists, so a happy-dom
// test got Node's instead of happy-dom's and the first getItem threw: 565 failures on Node 26
// (#733). Node 22, which CI uses, has none, and nothing here changes anything there.
//
// The stand-in is happy-dom's own Storage, and the `Storage` global goes with it: the multi-tab
// and quota tests patch Storage.prototype.setItem, and Node's Storage class would leave that
// patch on a prototype nobody uses.
import { Storage } from 'happy-dom'

// `in`, not reading s.getItem: happy-dom binds a method onto the instance the first time it is
// read, and then a test that patches Storage.prototype.setItem (the multi-tab and quota tests)
// never sees the calls.
const usable = s => s != null && typeof s === 'object' && 'getItem' in s && 'setItem' in s

export function ensureWebStorage(g = globalThis) {
  // Only a DOM environment; a node-environment test that wants storage brings its own stub.
  if (typeof g.document === 'undefined') return
  for (const key of ['localStorage', 'sessionStorage']) {
    let current
    try { current = g[key] } catch { current = null }
    if (usable(current)) continue
    Object.defineProperty(g, key, { value: new Storage(), configurable: true, writable: true })
    if (g.Storage !== Storage) Object.defineProperty(g, 'Storage', { value: Storage, configurable: true, writable: true })
  }
}

ensureWebStorage()

// Browsers expose event fields (target, key, clientX...) as enumerable WebIDL attributes; happy-dom
// declares them as class getters, which are not. Redact copies an event's fields with for...in, so
// without this a handler's e.target is undefined in tests only.
export function enumerableEventFields(g = globalThis) {
  if (typeof g.Event !== 'function') return
  for (const name of Object.getOwnPropertyNames(g)) {
    if (!name.endsWith('Event')) continue
    let C
    try { C = g[name] } catch { continue }
    if (typeof C !== 'function' || !(C === g.Event || C.prototype instanceof g.Event)) continue
    for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(C.prototype)))
      if (d.get && !d.enumerable && d.configurable) Object.defineProperty(C.prototype, key, { ...d, enumerable: true })
  }
}

enumerableEventFields()

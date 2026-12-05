// Small secrets this browser keeps for the user: the WebDAV password (lib/webdav-run.js) and the
// openNutrition link's token (lib/sister-nutrition.js). Never in S (which syncs and exports).
//
// They live in this origin's localStorage under the key the secure-storage plugin's web
// implementation used before the native shells were removed (docs/next/adr/0016-universal-web-app.md):
// `capacitor-storage_<key>`, the value JSON-encoded. Keeping that exact key means a password saved
// before the change is still found, and a remove still deletes the copy that is already there.
// A browser has no store that other scripts on the same origin cannot read; this is the same
// trade the web app has always made, and it is why only these two device-local secrets go here.
// Where localStorage is unavailable (private modes, tests without it) a process-local map keeps
// the value for the visit.
const PREFIX = 'capacitor-storage_'
const memory = new Map()

const store = () => {
  try { return globalThis.localStorage || null } catch { return null }
}

export async function secureGet(key) {
  const ls = store()
  if (ls) {
    try {
      const raw = ls.getItem(PREFIX + key)
      if (raw != null) {
        let v = raw
        try { v = JSON.parse(raw) } catch { /* a bare string */ }
        return typeof v === 'string' && v ? v : null
      }
    } catch { /* fall through */ }
  }
  return memory.get(key) || null
}

export async function secureSet(key, value) {
  const v = String(value || '').trim()
  if (!v) return secureRemove(key)
  const ls = store()
  if (ls) {
    try { ls.setItem(PREFIX + key, JSON.stringify(v)); memory.delete(key); return } catch { /* fall through */ }
  }
  memory.set(key, v)
}

export async function secureRemove(key) {
  const ls = store()
  if (ls) { try { ls.removeItem(PREFIX + key) } catch { /* nothing to clear */ } }
  memory.delete(key)
}

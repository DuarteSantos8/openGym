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
//
// Each key is in one of two states, and a read never mixes them:
//   - stored: the last save or remove reached localStorage and read back as written. `memory`
//     has no entry and localStorage is the answer.
//   - held: the last save or remove did not verifiably reach localStorage. `memory` has the
//     entry (the value, or null for "removed") and it is the only answer for the rest of the
//     visit; whatever localStorage still holds is older and is never read. The old copy is also
//     deleted where that is possible, so a reload cannot bring a replaced password back.
// A save counts as stored only when the value reads back exactly; a write that throws, is cut
// short or cannot be checked is a failed save.
const PREFIX = 'capacitor-storage_'
const memory = new Map()

const store = () => {
  try { return globalThis.localStorage || null } catch { return null }
}

// True only when localStorage verifiably holds no copy of the key any more.
const clearStored = (ls, key) => {
  try { ls.removeItem(PREFIX + key); return ls.getItem(PREFIX + key) == null } catch { return false }
}

export async function secureGet(key) {
  if (memory.has(key)) return memory.get(key)
  const ls = store()
  if (ls) {
    try {
      const raw = ls.getItem(PREFIX + key)
      if (raw != null) {
        let v = raw
        try { v = JSON.parse(raw) } catch { /* a bare string */ }
        return typeof v === 'string' && v ? v : null
      }
    } catch { /* nothing readable */ }
  }
  return null
}

export async function secureSet(key, value) {
  const v = String(value || '').trim()
  if (!v) return secureRemove(key)
  const ls = store()
  if (ls) {
    const raw = JSON.stringify(v)
    let stored = false
    try { ls.setItem(PREFIX + key, raw); stored = ls.getItem(PREFIX + key) === raw } catch { /* a failed save */ }
    if (stored) { memory.delete(key); return }
    // The save failed. Whatever is in storage now is the old value or a broken one: delete it,
    // and answer from memory either way.
    clearStored(ls, key)
  }
  memory.set(key, v)
}

export async function secureRemove(key) {
  const ls = store()
  // A copy that could not be deleted must not answer again during this visit.
  if (ls && !clearStored(ls, key)) memory.set(key, null)
  else memory.delete(key)
}

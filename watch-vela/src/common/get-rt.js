// Minimal helper to fetch the single shared runtime object created in app.ux.
export function getRt (vm) {
  try {
    if (vm && vm.$app && vm.$app.$def && typeof vm.$app.$def.getRuntime === 'function') {
      return vm.$app.$def.getRuntime()
    }
  } catch (e) {
    // fallback below
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.__opengym) return globalThis.__opengym
  } catch (e) {
    // ignore
  }
  try {
    if (typeof global !== 'undefined' && global.__opengym) return global.__opengym
  } catch (e) {
    // ignore
  }
  return null
}

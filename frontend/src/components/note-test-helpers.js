// Test helper for the note boxes: set a field's value by hand, then fire `input` so React hears it. Call inside act().
export const setField = (el, v) => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const NativePromise = Promise;
const nativeThen = NativePromise.prototype.then;
const nativeSpecies = Object.getOwnPropertyDescriptor(NativePromise, Symbol.species)?.get;

function effectiveDescriptor(value, key) {
  if (value == null || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
  for (let object = value; object !== null; object = Object.getPrototypeOf(object)) {
    const field = Object.getOwnPropertyDescriptor(object, key);
    if (field) return field;
  }
  return undefined;
}

// The intrinsic checks the Promise brand; a raw binding is never passed to
// await or Promise.resolve.
export function bindingCompletion(result, takeBinding) {
  try {
    const constructor = effectiveDescriptor(result, 'constructor');
    if (!constructor || !Object.hasOwn(constructor, 'value')) return null;
    if (constructor.value === undefined) {
      // An own undefined constructor selects the intrinsic's default species.
      if (!Object.hasOwn(result, 'constructor') || Object.getPrototypeOf(result) !== NativePromise.prototype) return null;
    } else if (constructor.value !== NativePromise || !nativeSpecies ||
        Object.getOwnPropertyDescriptor(NativePromise, Symbol.species)?.get !== nativeSpecies) return null;
    return Reflect.apply(nativeThen, result, [takeBinding]);
  } catch { return null; }
}

export function hasUnsafeThen(value) {
  const field = effectiveDescriptor(value, 'then');
  return field !== undefined && (!Object.hasOwn(field, 'value') || typeof field.value === 'function');
}

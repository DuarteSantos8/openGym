// Data shapes shared by the Study release gate. They do not confer admission.
export const isStudyId = (value) => typeof value === 'string' && value.length <= 80
  && /^study-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export const isStudyText = (value, limit = 2000) => typeof value === 'string'
  && value.length <= limit && value.trim() === value && value.length > 0
  && !value.includes('://') && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);

// Fold whitespace and non-rendering format characters for labels displayed
// on a single logical line and for searches. This comparison never rewrites
// authored strings, IDs, or pins.
export const studyLabelKey = (text) => text.trim().replace(/\s+/gu, ' ')
  .replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFC').toLowerCase().normalize('NFC');

export function studyDataField(object, key) {
  if (!object || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

export function studyFields(value, keys) {
  if (!value || typeof value !== 'object') return null;
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(value).length !== keys.length) return null;
  const result = {};
  for (const key of keys) {
    const part = studyDataField(value, key);
    if (part === undefined) return null;
    result[key] = part;
  }
  return result;
}

export function studyList(value, min, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const size = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!Number.isSafeInteger(size) || size < min || size > max || Reflect.ownKeys(value).length !== size + 1) return null;
  const parts = [];
  for (let i = 0; i < size; i += 1) {
    const part = studyDataField(value, i);
    if (part === undefined) return null;
    parts.push(part);
  }
  return parts;
}

export function studyRefs(value, ids, min = 1, max = 16) {
  const parts = studyList(value, min, max);
  return parts && new Set(parts).size === parts.length && parts.every((id) => ids.has(id)) ? parts : null;
}

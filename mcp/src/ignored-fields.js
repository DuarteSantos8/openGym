/* The fields a write tool was given and does not know (#1613).

   The write tools' schemas used to be plain zod objects, which drop a key they do not know
   without a word: `per_side: true` or a typo like `rep_min` came back as `saved: true` with
   nothing applied, and the assistant told the user it was done. The objects are now loose
   (they keep the key), and this names every such key by its path, so the answer can carry them
   as `ignored_fields` next to whatever was saved.

   Why not refuse the call instead (`.strict()`): a client that sends one key too many today gets
   its call through, and a refusal would break it. The likeliest of those is a client that reads a
   routine with get_routine and hands slots back to update_routine as they came (`position`,
   `summary`, `mode`): those keys mean nothing to a write and never did. Saying them keeps every
   working call working and still tells the assistant what did not land. */

// zod v4: the schema under optional(), nullable(), default() and friends.
function unwrap(s) {
  let cur = s
  for (let i = 0; i < 10 && cur?._zod?.def; i++) {
    const d = cur._zod.def
    if (d.innerType) cur = d.innerType
    else if (d.type === 'pipe' && d.in) cur = d.in
    else break
  }
  return cur
}

const isPlain = v => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * The paths of every key in `value` that `schema` (a zod object, or a raw shape) does not name,
 * e.g. ['exercises[0].per_side']. Lists and unions are walked; anything else has no keys.
 */
export function ignoredFields(schema, value, path = '') {
  const s = unwrap(schema)
  const def = s?._zod?.def
  const out = []
  if (!def) {
    // A raw shape ({ name: z.string(), ... }), as the tools declare their parameters.
    if (isPlain(schema) && isPlain(value)) return ignoredInShape(schema, value, path)
    return out
  }
  if (def.type === 'object' && isPlain(value)) return ignoredInShape(def.shape, value, path)
  if (def.type === 'array' && Array.isArray(value)) {
    value.forEach((v, i) => out.push(...ignoredFields(def.element, v, `${path}[${i}]`)))
    return out
  }
  if (def.type === 'union') {
    const want = Array.isArray(value) ? 'array' : isPlain(value) ? 'object' : null
    const option = want && def.options.find(o => unwrap(o)?._zod?.def?.type === want)
    return option ? ignoredFields(option, value, path) : out
  }
  return out
}

function ignoredInShape(shape, value, path) {
  const out = []
  for (const [k, v] of Object.entries(value)) {
    const at = path ? `${path}.${k}` : k
    if (!Object.hasOwn(shape, k)) out.push(at)
    else out.push(...ignoredFields(shape[k], v, at))
  }
  return out
}

/** The answer with `ignored_fields` and a line saying what they mean, when there are any. */
export function withIgnored(result, ignored) {
  if (!ignored.length || !isPlain(result)) return result
  return {
    ...result,
    ignored_fields: ignored,
    ignored_note: 'openGym does not know these fields, so they were not applied (everything else was handled as the answer says). Tell the user, check the tool\'s parameters for the right name, and call again if it matters.',
  }
}

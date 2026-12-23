// Portable format for an externally supplied catalogue. Keep the row layout in sync with
// scripts/catalogue/build.mjs so existing workout IDs remain valid.
const idPattern = /^\d{4,5}$/
const record = v => !!v && typeof v === 'object' && !Array.isArray(v)
const validId = v => typeof v === 'string' && idPattern.test(v)
const present = v => v && (!Array.isArray(v) || v.length)

export function makeCataloguePack(exercises, i18n = {}, v13Ids = []) {
  const rows = exercises.filter(e => !e.variantOf).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1).map(e => {
    const row = { id: e.id, n: e.name, bp: e.bodyPart, eq: e.equipment, tg: e.target,
      mg: e.secondaryMuscles[0] || '', sm: e.secondaryMuscles, img: e.id + '.webp', gif: e.id + '.mp4' }
    if (e.category) row.cat = e.category
    if (e.machineKind) row.mk = e.machineKind
    if (e.hold) row.hd = 1
    if (e.side) row.sd = 1
    if (e.assisted) row.assisted = true
    if (e.track === 'distance') row.ds = 1
    if (e.needs) row.nd = e.needs
    if (e.femaleVariant) row.fv = e.femaleVariant
    if (e.maleVariant) row.mv = e.maleVariant
    return row
  })
  const aliases = Object.fromEntries(exercises.filter(e => e.variantOf).map(e => [e.id, e.variantOf]))
  const muscleMap = {}
  const en = { instructions: {}, description: {} }
  for (const e of exercises) {
    if (e.muscleMap) {
      const m = e.muscleMap
      muscleMap[e.id] = { ...(m.bodyPart ? { bp: m.bodyPart } : {}),
        ...(m.primaries ? { primaries: m.primaries } : {}),
        ...(m.secondaries ? { secondaries: m.secondaries } : {}),
        ...(m.weights ? { muscleWeights: m.weights } : {}) }
    }
    if (!e.variantOf) {
      if (present(e.instructions)) en.instructions[e.id] = e.instructions
      if (present(e.description)) en.description[e.id] = e.description
    }
  }
  const translations = { en }
  for (const [lang, entries] of Object.entries(i18n)) {
    const pack = { name: {}, instructions: {}, description: {} }
    for (const [id, row] of Object.entries(entries)) {
      for (const key of Object.keys(pack)) if (present(row[key])) pack[key][id] = row[key]
    }
    if (lang !== 'en') translations[lang] = pack
  }
  return { version: 1, rows, aliases, muscleMap, translations, v13Ids }
}

export function validateCataloguePack(pack) {
  const fail = () => { throw new Error('Invalid catalogue data') }
  if (!record(pack) || pack.version !== 1 || !Array.isArray(pack.rows) || !pack.rows.length ||
      pack.rows.length > 20000 || !record(pack.aliases) || !record(pack.muscleMap) ||
      !record(pack.translations) || !Array.isArray(pack.v13Ids)) fail()
  const ids = new Set()
  for (const row of pack.rows) {
    if (!record(row) || !validId(row.id) || ids.has(row.id)) fail()
    ids.add(row.id)
    for (const key of ['n', 'bp', 'eq', 'tg']) if (typeof row[key] !== 'string' || !row[key] || row[key].length > 500) fail()
    if (row.img !== row.id + '.webp' || row.gif !== row.id + '.mp4' ||
        (row.fv != null && !validId(row.fv)) || (row.mv != null && !validId(row.mv))) fail()
    if (!Array.isArray(row.sm) || row.sm.some(s => typeof s !== 'string')) fail()
  }
  for (const [id, target] of Object.entries(pack.aliases)) if (!validId(id) || ids.has(id) || !ids.has(target)) fail()
  for (const id of Object.keys(pack.muscleMap)) if (!validId(id) || !record(pack.muscleMap[id])) fail()
  for (const [lang, values] of Object.entries(pack.translations)) {
    if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(lang) || !record(values)) fail()
    for (const [kind, entries] of Object.entries(values)) {
      if (!['name', 'instructions', 'description'].includes(kind) || !record(entries)) fail()
      for (const [id, value] of Object.entries(entries)) {
        if (!ids.has(id) || (kind === 'instructions' ? !Array.isArray(value) || value.some(s => typeof s !== 'string') : typeof value !== 'string')) fail()
      }
    }
  }
  if (pack.v13Ids.some(id => !validId(id))) fail()
  return pack
}

export function catalogueMediaPaths(pack) {
  const paths = new Set()
  for (const row of pack.rows) {
    for (const id of [row.id, row.fv, row.mv].filter(Boolean)) {
      paths.add('media/still/' + id + '.webp')
      paths.add('media/clip/' + id + '.mp4')
    }
  }
  return paths
}

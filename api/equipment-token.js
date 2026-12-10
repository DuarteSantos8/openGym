import { randomBytes } from 'node:crypto';
import catalog from './equipment-catalog.json' with { type: 'json' };
import { ScopeError } from './tokens.js';

const list = value => Array.isArray(value) ? value : [];
const union = (a, b) => [...new Set([...a, ...b])];
const nameKey = name => name.trim().normalize('NFC').toLowerCase();
const bad = message => { throw new ScopeError(400, 'equipment-input', message); };

export function addEquipment(cur, body) {
  if (Object.keys(body).some(k => !['name', 'equipment', 'machines', 'dumbbells', 'dryRun', 'baseRev'].includes(k))) {
    bad('equipment changes support name, equipment, machines and dumbbells');
  }
  const { name, equipment = [], machines = [], dumbbells = {} } = body;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) bad('name must contain 1 to 100 characters');
  if (!Array.isArray(equipment) || equipment.length > catalog.equipment.length ||
      equipment.some(x => !catalog.equipment.includes(x))) bad('equipment must contain known equipment names');
  if (!Array.isArray(machines) || machines.length > Object.keys(catalog.machines).length ||
      machines.some(x => typeof x !== 'string' || !Object.hasOwn(catalog.machines, x))) bad('machines must contain known machine IDs');
  if (!dumbbells || typeof dumbbells !== 'object' || Array.isArray(dumbbells)) bad('dumbbells must be an object with kg or lb lists');
  for (const [unit, weights] of Object.entries(dumbbells)) {
    if (!['kg', 'lb'].includes(unit) || !Array.isArray(weights) || weights.length > 200 ||
        weights.some(w => !Number.isFinite(w) || w <= 0 || w >= 10000)) bad('use kg or lb with up to 200 positive dumbbell weights');
  }

  const profiles = list(cur.equipProfiles);
  const matches = profiles.filter(p => p?.id && typeof p.name === 'string' && nameKey(p.name) === nameKey(name));
  if (matches.length > 1) throw new ScopeError(409, 'ambiguous-gym', 'more than one gym has that name');
  const previous = matches[0];
  const hasWeights = Object.values(dumbbells).some(weights => weights.length);
  if (!previous && !equipment.length && !machines.length && !hasWeights) bad('add at least one piece of equipment to create a gym');

  const profile = previous ? { ...previous } : {
    id: 'eq' + randomBytes(8).toString('hex'), name: name.trim(), equipment: [], accV: catalog.version,
    plates: {}, dumbbells: {}, barDefaults: {}, stackWeights: {},
  };
  if (equipment.length || machines.length || hasWeights) {
    profile.equipment = union(list(profile.equipment), [...equipment, ...machines.flatMap(id => catalog.machines[id]), ...(hasWeights ? ['dumbbell'] : [])]);
  }
  const kinds = list(previous?.machines).filter(id => Object.hasOwn(catalog.machines, id));
  const addSmithKind = equipment.includes('smith machine') && (kinds.length > 0 || machines.length > 0);
  if (machines.length || addSmithKind) {
    const inferred = Object.keys(catalog.machines).filter(id => catalog.machines[id].some(eq => list(previous?.equipment).includes(eq)));
    profile.machines = union(kinds.length ? kinds : inferred, addSmithKind ? [...machines, 'smith'] : machines);
  }

  const mirrored = previous && (cur.invGym ?? cur.activeEquipId) === previous.id;
  const next = { ...cur };
  if (hasWeights) {
    const own = profile.dumbbells ?? cur.dumbbells ?? {};
    const top = mirrored ? cur.dumbbells ?? {} : {};
    const inventory = { ...own };
    const mirror = { ...top };
    for (const key of [...Object.keys(dumbbells), 'none']) {
      if (key !== 'none' && !dumbbells[key].length) continue;
      const a = own[key], b = top[key];
      const latest = (Number(a?._ts) || 0) > (Number(b?._ts) || 0) ? a : b ?? a;
      const ts = Math.max(Date.now(), (Number(latest?._ts) || 0) + 1);
      let entry = latest;
      if (key === 'none') {
        if (latest?.on === true) entry = { on: false, _ts: ts };
      } else {
        const weights = union(list(latest?.weights), dumbbells[key]).sort((x, y) => x - y);
        if (JSON.stringify(weights) !== JSON.stringify(latest?.weights)) entry = { weights, _ts: ts };
      }
      // A retry can add no weight and still need to repair one of the active gym's copies.
      if (entry) inventory[key] = mirror[key] = entry;
    }
    profile.dumbbells = inventory;
    if (mirrored) next.dumbbells = mirror;
  }
  const changed = !previous || JSON.stringify(profile) !== JSON.stringify(previous) ||
    JSON.stringify(next.dumbbells) !== JSON.stringify(cur.dumbbells);
  next.equipProfiles = previous ? profiles.map(p => p === previous ? profile : p) : [...profiles, profile];
  return { profile, next, changed };
}

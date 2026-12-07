/* The compact form of a rank spec (api/social/exercise-specs.js), and back. Pure.
 *
 *   "std|k|conf|flags|muscles"   e.g. "bench-press|1|s||chest:1,front-delts:0.4,triceps:0.4"
 *   "-|reason"                   not ranked (classify.js WHY_NONE)
 *
 * flags: s<share> your body is the load, a assisted, u one side, b<mode> bands (load, add, assist). */
const MIN_MUSCLE = 0.3; // a muscle a movement barely touches is not ranked by it

export function encodeSpec(spec, muscles = {}) {
  if (!spec || spec.none) return '-|' + (spec?.none || 'unknown');
  const flags = [
    spec.share != null ? 's' + spec.share : '',
    spec.assisted ? 'a' : '', spec.uni ? 'u' : '', spec.band ? 'b' + spec.band : '',
  ].filter(Boolean).join(';');
  const ms = Object.entries(muscles).filter(([, w]) => w >= MIN_MUSCLE).map(([m, w]) => m + ':' + Math.round(w * 100) / 100).join(',');
  return [spec.std, spec.k ?? 1, spec.conf, flags, ms].join('|');
}

export function decodeSpec(code) {
  if (typeof code !== 'string' || !code) return null;
  const [std, k, conf, flags = '', ms = ''] = code.split('|');
  if (std === '-') return { none: k || 'unknown' };
  const out = { std, k: Number(k) || 1, conf };
  for (const f of flags.split(';')) {
    if (!f) continue;
    if (f[0] === 's') out.share = Number(f.slice(1));
    else if (f === 'a') out.assisted = true;
    else if (f === 'u') out.uni = true;
    else if (f[0] === 'b') out.band = f.slice(1);
  }
  out.muscles = {};
  for (const p of ms.split(',')) { if (!p) continue; const [m, w] = p.split(':'); out.muscles[m] = Number(w); }
  return out;
}

/** Muscles of one of your own exercises (its primaries 1, secondaries 0.4, or its saved weights). */
export function customMuscles(ex) {
  const out = {};
  if (ex?.muscleWeights && typeof ex.muscleWeights === 'object') {
    for (const [m, w] of Object.entries(ex.muscleWeights)) if (Number(w) > 0 && Number(w) <= 1) out[m] = Number(w);
  }
  if (!Object.keys(out).length) {
    for (const m of Array.isArray(ex?.primaries) ? ex.primaries : []) if (typeof m === 'string') out[m] = 1;
    for (const m of Array.isArray(ex?.secondaries) ? ex.secondaries : []) if (typeof m === 'string' && !out[m]) out[m] = 0.4;
  }
  return out;
}

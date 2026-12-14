/** An exercise the lifter left out of statistics and records (R10): frontend/src/lib/stats-exclude.js
 *  isStatsExcluded, copied because the API image cannot import the frontend. Change both together
 *  (parity test api/test/stats-exclude.test.js). No map, or no entry, leaves everything counted. */
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const isStatsExcluded = (S, exId) => { const m = S?.exStatsOff; return exId != null && isMap(m) && isMap(m[exId]) && m[exId].off === true; };

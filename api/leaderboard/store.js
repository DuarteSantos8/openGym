/* What the leaderboard keeps between requests (docs/LEADERBOARD.md), in DATA_DIR/leaderboard.json:
 *
 *   kudos       { "<toUid>|<day>|<exerciseId>": [fromUid, ...] }   a clap on someone's record
 *   challenges  [{ id, title, metric, ex, start, end, by, members: [uid], created }]
 *   notify      { week, ranks: { uid: rank }, passed: ["a>b"], weekly: { uid: week } }
 *
 * Written temp-then-rename (durable.js). Small by construction: kudos older than a year and
 * challenges ended more than a year ago are dropped on write, and `notify` holds one week. A
 * profile that is gone is filtered out where the data is read, so deleting an account needs
 * nothing here. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';

export const MAX_ACTIVE_CHALLENGES = 20;
const KEEP_DAYS = 366;
const DAY = 86400000;

const empty = () => ({ kudos: {}, challenges: [], notify: { week: null, ranks: {}, passed: [], weekly: {} } });
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);

export const kudosKey = (to, d, id) => `${to}|${d}|${id}`;

export function createLeaderboardStore({ file, now = () => Date.now() }) {
  let data = null;
  // A file that is there but cannot be read is never treated as empty: the next write would
  // replace it and lose every challenge and clap. Only a missing file starts empty.
  const load = () => {
    if (data) return data;
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') { console.error('leaderboard store unreadable, leaving it untouched', e.message); throw e; }
      data = empty();
      return data;
    }
    if (!isMap(raw)) throw new Error('leaderboard store: the file is not an object, leaving it untouched');
    data = {
      ...empty(), ...raw,
      kudos: isMap(raw.kudos) ? raw.kudos : {},
      challenges: Array.isArray(raw.challenges) ? raw.challenges : [],
      notify: isMap(raw.notify) ? raw.notify : empty().notify,
    };
    return data;
  };
  const cutoff = () => new Date(now() - KEEP_DAYS * DAY).toISOString().slice(0, 10);
  // Writes a new version and only then makes it the one in memory: a failed write leaves the
  // last saved state visible, so a retry sees what is on disk.
  const commit = next => {
    const keep = cutoff();
    const pruned = {
      ...next,
      kudos: Object.fromEntries(Object.entries(next.kudos).filter(([k, v]) => k.split('|')[1] >= keep && Array.isArray(v) && v.length)),
      challenges: next.challenges.filter(c => c.end >= keep),
    };
    atomicWrite(file, JSON.stringify(pruned), 0o600);
    data = pruned;
    return pruned;
  };

  return {
    /* ---------- kudos ---------- */
    kudosFor(key) { return load().kudos[key] || []; },
    /** Gives or takes back one clap; the new list. */
    setKudos(key, from, on) {
      const d = load();
      const cur = new Set(d.kudos[key] || []);
      if (on) cur.add(from); else cur.delete(from);
      return commit({ ...d, kudos: { ...d.kudos, [key]: [...cur] } }).kudos[key] || [];
    },

    /* ---------- challenges ---------- */
    challenges() { return load().challenges; },
    challenge(id) { return load().challenges.find(c => c.id === id) || null; },
    activeCount(today) { return load().challenges.filter(c => c.end >= today).length; },
    addChallenge(c) {
      const made = { ...c, id: 'ch_' + crypto.randomBytes(6).toString('base64url'), created: now() };
      const d = load();
      commit({ ...d, challenges: [...d.challenges, made] });
      return made;
    },
    updateChallenge(id, fn) {
      const d = load();
      const cur = d.challenges.find(c => c.id === id);
      if (!cur) return null;
      const next = fn(cur);
      commit({ ...d, challenges: d.challenges.map(c => (c.id === id ? next : c)) });
      return next;
    },
    removeChallenge(id) {
      const d = load();
      const rest = d.challenges.filter(c => c.id !== id);
      if (rest.length === d.challenges.length) return false;
      commit({ ...d, challenges: rest });
      return true;
    },

    /* ---------- notifications ---------- */
    notifyState() { return load().notify; },
    setNotifyState(next) { commit({ ...load(), notify: next }); },
  };
}

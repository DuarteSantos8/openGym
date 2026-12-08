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
  const load = () => {
    if (data) return data;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      data = { ...empty(), ...(isMap(raw) ? raw : {}) };
      if (!isMap(data.kudos)) data.kudos = {};
      if (!Array.isArray(data.challenges)) data.challenges = [];
      if (!isMap(data.notify)) data.notify = empty().notify;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('leaderboard store unreadable, starting empty', e.message);
      data = empty();
    }
    return data;
  };
  const cutoff = () => new Date(now() - KEEP_DAYS * DAY).toISOString().slice(0, 10);
  const save = () => {
    const keep = cutoff();
    const d = load();
    d.kudos = Object.fromEntries(Object.entries(d.kudos).filter(([k, v]) => k.split('|')[1] >= keep && Array.isArray(v) && v.length));
    d.challenges = d.challenges.filter(c => c.end >= keep);
    atomicWrite(file, JSON.stringify(d), 0o600);
  };

  return {
    /* ---------- kudos ---------- */
    kudosFor(key) { return load().kudos[key] || []; },
    /** Gives or takes back one clap; the new list. */
    setKudos(key, from, on) {
      const d = load();
      const cur = new Set(d.kudos[key] || []);
      if (on) cur.add(from); else cur.delete(from);
      d.kudos[key] = [...cur];
      save();
      return d.kudos[key];
    },

    /* ---------- challenges ---------- */
    challenges() { return load().challenges; },
    challenge(id) { return load().challenges.find(c => c.id === id) || null; },
    activeCount(today) { return load().challenges.filter(c => c.end >= today).length; },
    addChallenge(c) {
      const made = { ...c, id: 'ch_' + crypto.randomBytes(6).toString('base64url'), created: now() };
      load().challenges.push(made);
      save();
      return made;
    },
    updateChallenge(id, fn) {
      const d = load();
      const i = d.challenges.findIndex(c => c.id === id);
      if (i < 0) return null;
      d.challenges[i] = fn(d.challenges[i]);
      save();
      return d.challenges[i];
    },
    removeChallenge(id) {
      const d = load();
      const before = d.challenges.length;
      d.challenges = d.challenges.filter(c => c.id !== id);
      if (d.challenges.length !== before) save();
      return d.challenges.length !== before;
    },

    /* ---------- notifications ---------- */
    notifyState() { return load().notify; },
    setNotifyState(next) { load().notify = next; save(); },
  };
}

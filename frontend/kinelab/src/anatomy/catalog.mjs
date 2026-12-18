// Catalog validation and branded reader retained from L02-atlas/input/catalog.mjs.
import { isStudyId, isStudyText, studyLabelKey } from './study-content-fields.mjs';

const RECORD_KEYS = ['id', 'name', 'aliases', 'system', 'region', 'side', 'meshId', 'description', 'function', 'clinicalNote', 'sourceRefs', 'license'];
const SIDES = ['left', 'right', 'midline', 'none'];
const OPTION_KEYS = ['sourceIds', 'meshIds'];
const FILTER_KEYS = ['system', 'region', 'side'];
const MAX_RECORDS = 256;
const MAX_ALIASES = 32;
const MAX_SOURCE_REFS = 32;
const MAX_ALLOWLIST = 1024;
const MAX_SLUG = 128;
const MAX_NAME = 128;
const MAX_TEXT = 2000;
const MAX_QUERY = 256;
const VALIDATED = new WeakSet();

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isSlug(v, prefix) {
  return typeof v === 'string' && v.length > prefix.length && v.length <= MAX_SLUG &&
    v.startsWith(prefix) && /^[a-z0-9-]+$/.test(v);
}

function isBoundedText(v, max, allowEmpty) {
  if (typeof v !== 'string' || v.length > max) return false;
  if (v.includes('://')) return false;
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c < 32 || c === 127) return false;
  }
  return allowEmpty || v.trim().length > 0;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function snapshotArray(v, cap) {
  if (!Array.isArray(v) || Object.getPrototypeOf(v) !== Array.prototype) return null;
  // cap check reads only the own length descriptor so over-cap collections are never enumerated
  const ld = Object.getOwnPropertyDescriptor(v, 'length');
  if (ld === undefined || !('value' in ld)) return null;
  const n = ld.value;
  if (!Number.isInteger(n) || n < 0 || n > cap) return null;
  if (Object.getOwnPropertySymbols(v).length !== 0) return null;
  if (Object.getOwnPropertyNames(v).length !== n + 1) return null;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const d = Object.getOwnPropertyDescriptor(v, i);
    if (d === undefined || d.enumerable !== true || !('value' in d)) return null;
    out.push(d.value);
  }
  return out;
}

function snapshotRecord(rec) {
  if (!isPlainObject(rec)) return null;
  if (Object.getOwnPropertySymbols(rec).length !== 0) return null;
  if (Object.getOwnPropertyNames(rec).length !== RECORD_KEYS.length) return null;
  const descs = Object.getOwnPropertyDescriptors(rec);
  const out = {};
  for (const k of RECORD_KEYS) {
    const d = descs[k];
    if (d === undefined || d.enumerable !== true || !('value' in d)) return null;
    out[k] = d.value;
  }
  return out;
}

function snapshotOptions(options) {
  if (!isPlainObject(options)) return null;
  const out = {};
  for (const k of OPTION_KEYS) {
    const d = Object.getOwnPropertyDescriptor(options, k);
    if (d === undefined || d.enumerable !== true || !('value' in d)) return null;
    out[k] = d.value;
  }
  return out;
}

function snapshotFilters(filters) {
  if (!isPlainObject(filters)) return null;
  if (Object.getOwnPropertySymbols(filters).length !== 0) return null;
  const out = {};
  for (const k of Object.getOwnPropertyNames(filters)) {
    if (!FILTER_KEYS.includes(k)) return null;
    const d = Object.getOwnPropertyDescriptor(filters, k);
    if (d === undefined || d.enumerable !== true || !('value' in d)) return null;
    if (typeof d.value !== 'string') return null;
    out[k] = d.value;
  }
  return out;
}

function allowlistSet(list, validId) {
  const arr = snapshotArray(list, MAX_ALLOWLIST);
  if (arr === null) return null;
  const set = new Set();
  for (const v of arr) {
    if (!validId(v) || set.has(v)) return null;
    set.add(v);
  }
  return set;
}

const validReleaseText = (value, max, allowEmpty) => (allowEmpty && value === '') || isStudyText(value, max);

function normalizeRecord(rec, sourceSet, meshSet, validId, validLicense, release) {
  const snap = snapshotRecord(rec);
  if (snap === null) return null;
  const validText = release ? validReleaseText : isBoundedText;
  if (!validId(snap.id)) return null;
  if (!validText(snap.name, MAX_NAME, false)) return null;
  if (!validText(snap.system, MAX_NAME, false)) return null;
  if (!validText(snap.region, MAX_NAME, false)) return null;
  if (!validText(snap.description, MAX_TEXT, false)) return null;
  if (!validText(snap.function, MAX_TEXT, false)) return null;
  if (!validText(snap.clinicalNote, MAX_TEXT, true)) return null;
  if (!SIDES.includes(snap.side)) return null;
  if (!validLicense(snap.license)) return null;
  const aliases = snapshotArray(snap.aliases, MAX_ALIASES);
  if (aliases === null) return null;
  for (const a of aliases) {
    if (!validText(a, MAX_NAME, false)) return null;
  }
  if (release) {
    const names = [snap.name, ...aliases].map(studyLabelKey);
    if (new Set(names).size !== names.length) return null;
  }
  if (snap.meshId !== null && (!validId(snap.meshId) || !meshSet.has(snap.meshId))) return null;
  const refs = snapshotArray(snap.sourceRefs, MAX_SOURCE_REFS);
  if (refs === null || refs.length === 0) return null;
  const refSet = new Set();
  for (const ref of refs) {
    if (!validId(ref) || !sourceSet.has(ref) || refSet.has(ref)) return null;
    refSet.add(ref);
  }
  return {
    id: snap.id,
    name: snap.name.trim(),
    aliases: aliases.map((a) => a.trim()),
    system: snap.system.trim(),
    region: snap.region.trim(),
    side: snap.side,
    meshId: snap.meshId,
    description: snap.description.trim(),
    function: snap.function.trim(),
    clinicalNote: snap.clinicalNote.trim(),
    sourceRefs: refs,
    license: snap.license
  };
}

function validatedCatalog(records, options, validId, validLicense, release = false) {
  const opts = snapshotOptions(options);
  if (opts === null) return null;
  const sourceSet = allowlistSet(opts.sourceIds, validId);
  const meshSet = allowlistSet(opts.meshIds, validId);
  if (sourceSet === null || meshSet === null) return null;
  const rows = snapshotArray(records, MAX_RECORDS);
  if (rows === null || (release && rows.length === 0)) return null;
  const seen = new Set();
  const out = [];
  for (const rec of rows) {
    const normalized = normalizeRecord(rec, sourceSet, meshSet, validId, validLicense, release);
    if (normalized === null) return null;
    if (seen.has(normalized.id)) return null;
    seen.add(normalized.id);
    out.push(normalized);
  }
  VALIDATED.add(out);
  return deepFreeze(out);
}

export function validateCatalog(records, options = {}) {
  return validatedCatalog(records, options, (id) => isSlug(id, 'fixture-'), (id) => isSlug(id, 'fixture-license-'));
}

// Release records use a separate namespace and a closed license ledger. The
// catalog brand establishes search integrity, not rights or release approval.
export function validateStudyCatalog(records, { sourceIds, meshIds, licenseIds }) {
  return validatedCatalog(records, { sourceIds, meshIds }, isStudyId, (id) => licenseIds.has(id), true);
}

export function searchStructures(catalog, query, filters = {}) {
  if (!Array.isArray(catalog) || !VALIDATED.has(catalog)) return [];
  if (typeof query !== 'string' || query.length > MAX_QUERY) return [];
  const f = snapshotFilters(filters);
  if (f === null) return [];
  const q = studyLabelKey(query);
  const out = [];
  for (const rec of catalog) {
    if (f.system !== undefined && rec.system !== f.system) continue;
    if (f.region !== undefined && rec.region !== f.region) continue;
    if (f.side !== undefined && rec.side !== f.side) continue;
    if (q.length === 0) {
      out.push(rec);
      continue;
    }
    let hit = studyLabelKey(rec.name).includes(q);
    if (!hit) {
      for (const a of rec.aliases) {
        if (studyLabelKey(a).includes(q)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) out.push(rec);
  }
  return out;
}

export function reconcileSelectedId(catalog, selectedId) {
  if (!Array.isArray(catalog) || !VALIDATED.has(catalog) || typeof selectedId !== 'string') return null;
  for (const rec of catalog) {
    if (rec.id === selectedId) return selectedId;
  }
  return null;
}

// Original synthetic examples for the local development candidate. The source ID
// identifies this authored fixture only; it is not a citation or a rights grant.
export const DEVELOPMENT_PROVENANCE_ID = 'fixture-kinelab-study-original';
export const DEVELOPMENT_REFERENCE_NOTICE = 'Licensed anatomical references: unavailable in this candidate.';

const studyRecord = (slug, name, aliases, system, region, side, description, role) => ({
  id: `fixture-${slug}`, name, aliases, system, region, side, meshId: null,
  description, function: role, clinicalNote: '', sourceRefs: [DEVELOPMENT_PROVENANCE_ID],
  license: 'fixture-license-local-only', // Fixture-schema sentinel, not a license assertion.
});

export const DEVELOPMENT_CATALOG = validateCatalog([
  studyRecord('crown-junction', 'Crown junction', ['top diamond', 'apex'], 'Core relays', 'Upper center', 'midline',
    'The diamond-shaped node at the top of the model.', 'Both drawn routes start at this node.'),
  studyRecord('axial-relay', 'Axial relay', ['middle relay', 'central relay'], 'Core relays', 'Center', 'midline',
    'The faceted relay at the middle of the model.', 'It connects the top diamond with the lower box.'),
  studyRecord('lower-hub', 'Lower hub', ['branch hub', 'lower box'], 'Core relays', 'Lower center', 'midline',
    'The box below the axial relay.', 'The two drawn routes branch at this box.'),
  studyRecord('west-gate', 'West gate', ['west switch', 'left gate'], 'Branch gates', 'West branch', 'left',
    'The triangular node on the model’s west (front-view left) branch.', 'It sits between the shared hub and the west terminal.'),
  studyRecord('east-gate', 'East gate', ['east switch', 'right gate'], 'Branch gates', 'East branch', 'right',
    'The triangular node on the model’s east (front-view right) branch.', 'It sits between the shared hub and the east terminal.'),
  studyRecord('west-terminal', 'West terminal', ['west endpoint', 'left endpoint'], 'Terminals', 'West branch', 'left',
    'The outer faceted tip on the model’s west branch.', 'The west route ends at this node.'),
  studyRecord('east-terminal', 'East terminal', ['east endpoint', 'right endpoint'], 'Terminals', 'East branch', 'right',
    'The outer faceted tip on the model’s east branch.', 'The east route ends at this node.'),
], { sourceIds: [DEVELOPMENT_PROVENANCE_ID], meshIds: [] });

if (DEVELOPMENT_CATALOG === null) throw new Error('The original Study fixture failed catalog validation.');

import { validateStudyCatalog } from './catalog.mjs';
import { bindStudyProjector, validateStudyMeshes, validateStudyRoutes } from './neuro-schematic.mjs';
import { prepareStudyPractical } from './quiz-engine.mjs';
import { isStudyId, isStudyText, studyDataField, studyFields, studyList, studyRefs } from './study-content-fields.mjs';

const MAX_ENTRIES = 4;
const MAX_BYTES = 128 * 1024;
const INVENTORIES = new WeakMap();
const EMPTY = Object.freeze({ kind: 'empty' });
const unavailable = (reason) => Object.freeze({ kind: 'unavailable', reason });
const BAD_ATTRIBUTION = Symbol('Study attribution is incomplete');
const PACK_KEYS = ['schema', 'id', 'version', 'classification', 'title', 'review', 'licenses', 'sources',
  'structures', 'geometry', 'routes', 'questions'];
const PIN_KEYS = ['id', 'version', 'classification', 'byteLength', 'sha256', 'educatorReviewId', 'rightsReviewId', 'bytes'];
const RELEASE_LICENSES = new Map([
  ['CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ['CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/'],
  ['CC-BY-SA-4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  ['LicenseRef-WrittenPermission', null],
]);
const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;

/**
 * A build-owned allowlist, not an importer. Supply only statically bundled
 * Uint8Array bytes with independently recorded release pins; never populate
 * this from URLs, DOM state, a selected file, or a pack's own declarations.
 * Pins cover the exact payload (including whitespace and the review records).
 */
export function createStudyReleaseInventory(input) {
  try {
    const manifest = studyFields(input, ['activeId', 'entries']);
    const entries = manifest && studyList(manifest.entries, 0, MAX_ENTRIES);
    if (!entries || (entries.length ? !isStudyId(manifest.activeId) : manifest.activeId !== null)) return null;
    const ids = new Set();
    let selected = null;
    for (const value of entries) {
      const pin = studyFields(value, PIN_KEYS);
      if (!pin || !isStudyId(pin.id) || ids.has(pin.id) || !Number.isSafeInteger(pin.version) || pin.version < 1
        || !['synthetic-test', 'educational-reference'].includes(pin.classification)
        || !isStudyId(pin.educatorReviewId) || !isStudyId(pin.rightsReviewId) || pin.educatorReviewId === pin.rightsReviewId
        || typeof pin.sha256 !== 'string' || pin.sha256.length !== 64 || /[^a-f0-9]/.test(pin.sha256)
        || !Number.isSafeInteger(pin.byteLength) || pin.byteLength < 1 || pin.byteLength > MAX_BYTES
        || !ArrayBuffer.isView(pin.bytes) || Object.getPrototypeOf(pin.bytes) !== Uint8Array.prototype
        || byteLength.call(pin.bytes) !== pin.byteLength) return null;
      ids.add(pin.id);
      if (pin.id === manifest.activeId) {
        const bytes = new Uint8Array(pin.byteLength);
        bytes.set(pin.bytes);
        selected = { ...pin, bytes };
      }
    }
    if (entries.length && !selected) return null;
    const handle = Object.freeze({});
    INVENTORIES.set(handle, selected);
    return handle;
  } catch { return null; }
}

// Intentionally empty in the app. Held review packets and test geometry must
// not be added here. A future release needs independent checks for these bytes.
export const LOCAL_STUDY_RELEASE_INVENTORY = createStudyReleaseInventory({ activeId: null, entries: [] });

export async function loadStudyRelease(inventory, { signal } = {}) {
  try {
    if (signal?.aborted) return unavailable('cancelled');
    if (!INVENTORIES.has(inventory)) return unavailable('invalid-content');
    const pin = INVENTORIES.get(inventory);
    if (!pin) return EMPTY;
    const subtle = globalThis.crypto?.subtle;
    if (typeof subtle?.digest !== 'function') return unavailable('verification-unsupported');
    const digest = await subtle.digest('SHA-256', pin.bytes);
    if (signal?.aborted) return unavailable('cancelled');
    const sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
    if (sha256 !== pin.sha256) return unavailable('integrity');
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(pin.bytes);
      return validatePack(parseStudyJson(text), pin);
    } catch (error) {
      return unavailable(error === BAD_ATTRIBUTION ? 'attribution' : 'invalid-content');
    }
  } catch { return unavailable('load-failed'); }
}

function parseStudyJson(text) {
  const parsed = JSON.parse(text);
  // JSON.parse alone accepts last-wins duplicate fields. Inspect each JSON
  // string key (including escaped names) within its own object after syntax check.
  const stack = [];
  for (const [token, colon] of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"[\t\n\r ]*(:)?|[{}\[\]]/g)) {
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > 12) return null;
    } else if (token === '}' || token === ']') stack.pop();
    else if (colon) {
      const keys = stack.at(-1);
      const key = JSON.parse(token.slice(0, -1));
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return parsed;
}

function reviewMatches(value, id, scope) {
  const item = studyFields(value, ['id', 'status', 'scope', 'reviewer']);
  return item?.id === id && item.status === 'approved' && item.scope === scope && isStudyText(item.reviewer, 160);
}

function readLicenses(input, synthetic, rightsId) {
  const rows = studyList(input, 1, 8);
  if (!rows) return null;
  const licenses = new Map();
  for (const value of rows) {
    const row = studyFields(value, ['id', 'notice', 'termsUrl', 'evidenceRef']);
    if (!row || licenses.has(row.id) || !isStudyText(row.notice) || row.evidenceRef !== rightsId) return null;
    if (synthetic ? row.id !== 'synthetic-original' || row.termsUrl !== null
      : !RELEASE_LICENSES.has(row.id) || row.termsUrl !== RELEASE_LICENSES.get(row.id)) return null;
    licenses.set(row.id, Object.freeze(row));
  }
  return licenses;
}

function isHttpsCitation(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\s\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href === value;
  } catch { return false; }
}

function readSources(input, synthetic, licenses) {
  const rows = studyList(input, 1, 64);
  if (!rows) return null;
  const sources = new Map();
  for (const value of rows) {
    const row = studyFields(value, ['id', 'title', 'credit', 'section', 'url', 'license']);
    if (!row || !isStudyId(row.id) || sources.has(row.id) || !licenses.has(row.license)
      || ![row.title, row.credit, row.section].every((part) => isStudyText(part, 256))
      || (synthetic ? row.url !== null : !isHttpsCitation(row.url))) return null;
    sources.set(row.id, Object.freeze(row));
  }
  return sources;
}

function validatePack(input, pin) {
  if (input?.schema !== 'kinelab-study-release/v1' || input.id !== pin.id || input.version !== pin.version
    || input.classification !== pin.classification || !isStudyText(input.title, 128)) return unavailable('invalid-content');
  // Deliberately coarse reason codes, and only after the pinned envelope
  // matches. Never return raw rejected fields, identifiers, or errors.
  if (!Object.hasOwn(input, 'review')) return unavailable('unapproved');
  if (!Object.hasOwn(input, 'licenses') || !Object.hasOwn(input, 'sources')) return unavailable('attribution');
  if (!Object.hasOwn(input, 'geometry')) return unavailable('geometry');
  const pack = studyFields(input, PACK_KEYS);
  if (!pack) return unavailable('invalid-content');
  const review = studyFields(pack.review, ['educator', 'rights']);
  if (!review || !reviewMatches(review.educator, pin.educatorReviewId, 'educational-accuracy')
    || !reviewMatches(review.rights, pin.rightsReviewId, 'static-study-distribution')) return unavailable('unapproved');
  const synthetic = pack.classification === 'synthetic-test';
  const licenses = readLicenses(pack.licenses, synthetic, pin.rightsReviewId);
  const sources = licenses && readSources(pack.sources, synthetic, licenses);
  if (!sources) return unavailable('attribution');
  const citations = new Map([...sources].map(([id, row]) => [id, Object.freeze({ ...row, license: licenses.get(row.license) })]));
  const attributionOf = (row, maxRefs = 16) => {
    const license = licenses.get(studyDataField(row, 'license'));
    const refs = studyRefs(studyDataField(row, 'sourceRefs'), citations, 1, maxRefs);
    if (!license || !refs) throw BAD_ATTRIBUTION;
    return Object.freeze({ license, sources: Object.freeze(refs.map((id) => citations.get(id))) });
  };
  const meshes = validateStudyMeshes(pack.geometry, attributionOf);
  if (!meshes) return unavailable('geometry');
  const structures = studyList(pack.structures, 1, 256);
  if (!structures?.every((row) => isStudyId(row?.id))) return unavailable('invalid-content');
  const structureCredits = new Map();
  for (const row of structures) {
    if (isStudyId(row.meshId) && !meshes.has(row.meshId)) return unavailable('geometry');
    structureCredits.set(row.id, Object.freeze({
      description: attributionOf(row, 32), geometry: meshes.get(row.meshId)?.attribution ?? null,
    }));
  }
  const catalog = validateStudyCatalog(structures, {
    sourceIds: [...sources.keys()], meshIds: [...meshes.keys()], licenseIds: licenses,
  });
  if (!catalog) return unavailable('invalid-content');
  const routes = validateStudyRoutes(pack.routes, catalog, attributionOf);
  if (!routes) return unavailable('invalid-content');
  const project = bindStudyProjector(meshes, catalog, routes);
  if (!project) return unavailable('geometry');
  const createPractical = prepareStudyPractical(pack.questions, catalog, project, attributionOf, structureCredits);
  if (!createPractical) return unavailable('invalid-content');
  const content = Object.freeze({ classification: pack.classification, id: pack.id, version: pack.version, title: pack.title,
    catalog, routes, project, createPractical, structureAttribution: (id) => structureCredits.get(id) });
  return Object.freeze({ kind: 'admitted', content });
}

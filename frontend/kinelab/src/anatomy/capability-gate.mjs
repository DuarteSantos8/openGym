/**
 * Per-capability restrictions for the Anatomy module.
 *
 * This layer sits UNDER the surface gate in preview-gate.mjs and can only narrow
 * it: a capability is available when the surface gate authorized the page AND the
 * capability itself is qualified. It does not add an origin, a marker or any other
 * way to open Anatomy; the surface allowlist is unchanged and is still governed by
 * docs/kinelab-anatomy/RELEASE-HOLD-STATUS.md (T01-T36 acceptance and the owner's
 * authorization).
 *
 * Statuses describe engineering state only:
 *   'dev-qualified'  implemented and covered by the development test suites; not a
 *                    formal ledger acceptance and not a clinical or licensing claim.
 *   'held'           must stay off everywhere until every listed blocker is cleared.
 */

function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

export const ANATOMY_CAPABILITIES = deepFreeze({
  bodyReference: {
    label: 'Illustrative body reference',
    kind: 'educational',
    status: 'dev-qualified',
    // Procedural geometry drawn by this app; no third-party asset.
    blockers: [],
  },
  educationalOverlays: {
    label: 'Illustrative muscle and joint guides',
    kind: 'educational',
    status: 'dev-qualified',
    blockers: [],
  },
  studyPractice: {
    label: 'Study and practice (fixture content)',
    kind: 'educational',
    status: 'dev-qualified',
    // Reviewed study content is a separate admission: the release inventory in
    // study-release.mjs stays empty until educator and rights reviews exist.
    blockers: [],
  },
  referenceAtlas: {
    label: 'BodyParts3D elbow and knee reference atlas',
    kind: 'asset',
    status: 'dev-qualified',
    // This is one source-attributed, byte-pinned development pack, not a grant
    // for arbitrary meshes or a clinical/educator qualification. The loader
    // independently compares every file to its reviewed source/conversion pins.
    packId: 'bodyparts3d-4-0-regions-v1',
    blockers: [],
  },
  licensedAnatomyMeshes: {
    label: 'Additional anatomical mesh packs',
    kind: 'asset',
    status: 'held',
    blockers: ['Additional packs require their own source, rights and conversion review; only the named regional reference pack is admitted'],
  },
  faceHandVision: {
    label: 'Face and hand tracking',
    kind: 'data-processing',
    status: 'held',
    blockers: ['Privacy review of additional face/hand processing (owner item D1)', 'T01/T03 external qualification'],
  },
  anatomyRecordingReplay: {
    label: 'Anatomy recording and replay',
    kind: 'data-processing',
    status: 'held',
    blockers: ['Privacy review and replay-consent qualification (owner item D1)'],
  },
  clinicalInterpretation: {
    label: 'Clinical interpretation of anatomy',
    kind: 'clinical',
    status: 'held',
    blockers: ['No clinical validation exists; schematic structures must not be presented as clinically verified'],
  },
});

function capability(id) {
  return typeof id === 'string' && Object.hasOwn(ANATOMY_CAPABILITIES, id) ? ANATOMY_CAPABILITIES[id] : null;
}

function resolveOne(cap, surfaceAuthorized) {
  if (surfaceAuthorized !== true) return { available: false, reason: anatomyLockReason(false) };
  const reviewedReference = cap === ANATOMY_CAPABILITIES.referenceAtlas &&
    cap.kind === 'asset' && cap.packId === 'bodyparts3d-4-0-regions-v1';
  if (cap.status !== 'dev-qualified' || (cap.kind !== 'educational' && !reviewedReference)) {
    return { available: false, reason: cap.blockers.join('; ') || 'Not qualified' };
  }
  return { available: true, reason: '' };
}

/**
 * @param {{ surfaceAuthorized?: boolean }} [env] result of the surface gate; only a strict `true` opens anything
 * @returns {Object<string, { available: boolean, reason: string }>}
 */
export function resolveAnatomyCapabilities({ surfaceAuthorized } = {}) {
  return Object.fromEntries(
    Object.entries(ANATOMY_CAPABILITIES).map(([id, cap]) => [id, resolveOne(cap, surfaceAuthorized)]),
  );
}

export function isAnatomyCapabilityAvailable(id, { surfaceAuthorized } = {}) {
  const cap = capability(id);
  return cap !== null && resolveOne(cap, surfaceAuthorized).available;
}

/** Text for the locked Anatomy entry; empty when the surface is authorized. */
export function anatomyLockReason(surfaceAuthorized) {
  return surfaceAuthorized === true
    ? ''
    : 'Anatomy is under a release hold on this address: educational features are built but not yet accepted for release.';
}

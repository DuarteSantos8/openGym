import { createFitCalibration, validateFit } from './calibration.mjs';
import { solveHandRig } from './hand-rig.mjs';
import { solveHeadTransform, solveJaw } from './head-rig.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createProjection } from './projection.mjs';
import { createQualifiedLiveScene } from './qualified-live-scene.mjs';
import { dataList, dataRecord, ownData } from './qualified-resources.mjs';
import { associateHand } from './subject-association.mjs';

const AUTHORED = 'authored-row-major-x-right-y-up-z-toward-viewer';
const HAND_AXES = 'x-along-segment-y-neutral-z-toward-viewer';
const HEAD_LAYERS = new Set(['skull', 'jaw', 'eyes', 'brain', 'facialMuscles']);
const SIDES = ['left', 'right'];
const VIEW_FIELDS = ['width', 'height', 'sourceWidth', 'sourceHeight', 'dpr', 'fit', 'mirrored'];
const SCENE_FIELDS = ['origin', 'fetch', 'manifest', 'reviewedAssets', 'createThree'];
const PACK_FIELDS = ['id', 'path', 'sha256', 'bytes', 'metersPerUnit', 'side', 'parent', 'lod', 'source', 'license'];
const MIN_NORMAL_F32 = 2 ** -126;
const LEASE_CAMERA_Z = 1000; // T11's orthographic camera position.
const LEASE_NEAR = 0.1, LEASE_FAR = 2000; // Three r160 defaults used by T11.
const F32_ROUNDOFF_MARGIN = 2 ** -20; // 16 binary32 unit roundoffs.
const EMPTY = Object.freeze([]);
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isId = value => typeof value === 'string' && value.trim() === value && ID.test(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (row, key) => isRecord(row) ? ownData(row, key) : undefined;
const positive = value => Number.isFinite(value) && value > 0;
const finite32 = value => Number.isFinite(Math.fround(value));

// This lease cannot implement T19/T20 materials or opacity. Don't silently
// substitute the reviewed authored appearance for another requested style.
function selectedLayers(config) {
  const layers = field(config, 'layers');
  return field(config, 'enabled') === true && field(config, 'mode') === 'anatomy' &&
    field(config, 'style') === 'solid' && field(config, 'opacity') === 1 && isRecord(layers) ? layers : null;
}

function readMapping(input) {
  const layer = field(input, 'layer');
  const hand = layer === 'hands';
  if (!hand && !HEAD_LAYERS.has(layer)) return null;
  const row = dataRecord(input, hand ? ['layer', 'assetId', 'side', 'segmentId'] : ['layer', 'assetId']);
  if (!row || !isId(row.assetId) || (hand && (!SIDES.includes(row.side) || !isId(row.segmentId)))) return null;
  return { ...row, key: hand ? `${row.side}:${row.segmentId}` : layer };
}

function snapshotInventories(manifest, reviewedAssets) {
  const catalog = dataRecord(manifest, ['version', 'assets']);
  if (catalog?.version !== 1 || catalog.assets === reviewedAssets) return null;
  // Slot selection and the scene must use the same scalars. Preserve shared
  // row/source/license identities so the loader still rejects self-review.
  const snapshots = new WeakMap();
  function inventory(input) {
    const rows = dataList(input, 256);
    if (!rows) return null;
    const byId = new Map();
    for (const row of rows) {
      if (!isRecord(row)) return null;
      if (!snapshots.has(row)) snapshots.set(row, dataRecord(row, PACK_FIELDS));
      const entry = snapshots.get(row);
      if (!entry || !isId(entry.id) || byId.has(entry.id)) return null;
      byId.set(entry.id, entry);
    }
    return byId;
  }
  const candidate = inventory(catalog.assets), reviewed = inventory(reviewedAssets);
  return candidate && reviewed ? { candidate, reviewed } : null;
}

function uniqueKeys(rows, field) {
  const seen = new Set(), duplicates = new Set();
  for (const row of rows) {
    const value = row[field];
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return value => !duplicates.has(value);
}

function selectSlots(mappings, layers, { candidate, reviewed }, head, hand) {
  const rows = mappings.map(readMapping).filter(Boolean);
  const uniqueLayer = uniqueKeys(rows, 'key'), uniqueAsset = uniqueKeys(rows, 'assetId');
  const slots = [];
  for (const row of rows) {
    if (field(layers, row.layer) !== true || !uniqueLayer(row.key) || !uniqueAsset(row.assetId)) continue;
    const asset = candidate.get(row.assetId), pin = reviewed.get(row.assetId);
    if (!asset || !pin) continue;
    const { side: assetSide, metersPerUnit: units } = asset;
    if (pin.side !== assetSide || pin.metersPerUnit !== units || !positive(units) || !positive(Math.fround(units))) continue;
    if (row.layer === 'hands') {
      const rig = hand.rigs[row.side];
      const segments = dataList(field(rig, 'segments'), 27);
      if (assetSide !== row.side || typeof hand.handsFor !== 'function' || field(rig, 'side') !== row.side ||
          field(rig, 'unit') !== 'm' || field(rig, 'axes') !== HAND_AXES ||
          !segments?.some(segment => field(segment, 'id') === row.segmentId)) continue;
    } else if ((assetSide !== 'midline' && assetSide !== 'none') || typeof head.authoredPoseFor !== 'function' ||
        field(head.fit, 'inputConvention') !== AUTHORED || (row.layer === 'jaw' && !isRecord(head.jaw))) continue;
    slots.push({ ...row, units });
  }
  return slots;
}

function authoredPose(raw) {
  const pose = dataRecord(raw, ['inputConvention', 'matrix', 'jawOpen']) ?? dataRecord(raw, ['inputConvention', 'matrix']);
  // T12's raw matrix is untyped detector order, not T13's authored rotation.
  if (pose?.inputConvention !== AUTHORED) return null;
  const matrix = dataList(pose.matrix, 16);
  return matrix?.length === 16 ? { matrix, jawOpen: pose.jawOpen } : null;
}

function compose(parent, local) {
  const result = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) {
    result.push(parent[r] * local[c] + parent[r + 1] * local[4 + c] + parent[r + 2] * local[8 + c] +
      (c === 3 ? parent[r + 3] : 0));
  }
  return [...result, 0, 0, 0, 1];
}

function usableMatrix(matrix, { width, height, mirrored }, units) {
  if (!matrix?.every(finite32) || matrix[12] !== 0 || matrix[13] !== 0 || matrix[14] !== 0 || matrix[15] !== 1 ||
      ![matrix[3] + width / 2, matrix[7] - height / 2, matrix[11] - LEASE_CAMERA_Z].every(finite32)) return false;
  // T11 composes the slot with the reviewed asset's meters-per-unit child.
  // Check sign and noncollapse in that Float32 linear frame, not bare JS doubles.
  const axes = [0, 4, 8].map(i => matrix.slice(i, i + 3).map(x => Math.fround(x * units)));
  const lengths = axes.map(axis => Math.hypot(...axis));
  if (!lengths.every(length => Number.isFinite(length) && length >= MIN_NORMAL_F32)) return false;
  const [[a, b, c], [d, e, f], [g, h, i]] = axes.map((axis, row) => axis.map(x => x / lengths[row]));
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return det * (mirrored ? -1 : 1) > 1 - 1e-5;
}

function readView(raw, body) {
  const view = dataRecord(raw, VIEW_FIELDS);
  if (!view || view.sourceWidth !== body.width || view.sourceHeight !== body.height ||
      ![view.width, view.height, view.dpr].every(positive) || typeof view.mirrored !== 'boolean' ||
      (view.fit !== 'contain' && view.fit !== 'cover')) return null;
  const dpr = Math.min(view.dpr, 2);
  return [view.width, view.height].every(css => Math.floor(css * dpr) >= 1 && css <= 4096 &&
    Math.floor(css * dpr) <= 4096) ? view : null;
}

function currentRows(observations, clock) {
  const sources = new Map();
  for (const observation of dataList(observations, 3) ?? EMPTY) {
    if (!isCurrentObservation(observation, clock)) continue;
    const { source, quality } = observation;
    sources.set(source, sources.has(source) || quality !== 'good' ? null : observation);
  }
  const body = sources.get('body');
  const same = source => {
    const row = sources.get(source);
    return row && body && row.frameId === body.frameId && row.timeMs === body.timeMs &&
      row.width === body.width && row.height === body.height ? row : null;
  };
  return { body, face: same('face'), carrier: same('hand') };
}

function solveHands(candidates, rig, body, nowMs, view, side) {
  const request = { side, candidates, nowMs };
  const match = associateHand(request, body);
  if (!match) return null;
  const { observation } = match;
  return { rows: solveHandRig(observation, { hand: request, body, view, rig }), wrist: observation.landmarks.image[0] };
}

const hasFit = fit => fit && (fit.scale !== 1 || fit.offsetXCssPx !== 0 || fit.offsetYCssPx !== 0);

function pivotRig(raw, dimension) {
  try {
    const pivot = dataList(field(raw, 'pivot'), 3);
    return pivot?.length === 3 && pivot.every(Number.isFinite) ? {
      pivot, unit: field(raw, 'unit'), axes: field(raw, 'axes'), [dimension]: field(raw, dimension),
    } : null;
  } catch { return null; }
}

function fittedHead(base, fit) {
  // Give the solver and witness the very same authored pivot. Do not use this
  // snapshot on the neutral path, which must retain the exact legacy solve.
  try {
    return {
      inputConvention: field(base, 'inputConvention'), model: pivotRig(field(base, 'model'), 'spanM'),
      anchorIndex: field(base, 'anchorIndex'), spanIndices: field(base, 'spanIndices'),
      scale: fit.scale, offsetX: fit.offsetXCssPx, offsetY: fit.offsetYCssPx,
    };
  } catch { return null; }
}

function hingeTarget(headMatrix, [x, y, z], { width, height }) {
  // The hinge is fixed by the local rotation. Its intended y-up CSS position
  // comes from the Head alone, not from the composed matrix being checked.
  return [headMatrix[0] * x + headMatrix[1] * y + headMatrix[2] * z + (headMatrix[3] + width / 2),
    headMatrix[4] * x + headMatrix[5] * y + headMatrix[6] * z + (headMatrix[7] - height / 2)];
}

function stableFittedHead(matrix, units, pivot, target, { width, height }) {
  const f32 = Math.fround;
  const uploads = value => Number.isFinite(value) && (value === 0 || Math.abs(value) >= MIN_NORMAL_F32);
  const vertex = pivot.map(meters => f32(meters / units));
  if (!vertex.every(uploads)) return false;
  const half = [width / 2, height / 2];
  const lease = [half[0], -half[1], -LEASE_CAMERA_Z];
  const scales = [2 / width, 2 / height, -2 / (LEASE_FAR - LEASE_NEAR)].map(f32);
  const biases = [-1, 1, f32(-(LEASE_FAR + LEASE_NEAR) / (LEASE_FAR - LEASE_NEAR))];
  const cssError = [];
  for (let axis = 0; axis < 3; axis++) {
    const i = axis * 4;
    // r160 composes the asset scale and lease/camera translation before upload.
    const linear = matrix.slice(i, i + 3).map(value => f32(value * units));
    if (!linear.every(uploads)) return false;
    const translation = f32(matrix[i + 3] + lease[axis]);
    const terms = linear.map((value, j) => value * vertex[j]);
    const magnitude = terms.reduce((sum, value) => sum + Math.abs(value), 1 + Math.abs(translation));
    if (!finite32(magnitude)) return false; // Includes intermediate GPU overflow.
    const eye = terms.reduce((sum, value) => sum + value, translation);
    const eyeError = F32_ROUNDOFF_MARGIN * magnitude;
    const scale = scales[axis], bias = biases[axis];
    const clip = scale * eye + bias;
    // Bound staged or fused multiplication/addition in the dot and projection.
    const clipError = Math.abs(scale) * eyeError + F32_ROUNDOFF_MARGIN *
      (1 + Math.abs(bias) + Math.abs(scale) * (Math.abs(eye) + eyeError));
    if (axis === 2) {
      if (!(clip - clipError > -1 && clip + clipError < 1)) return false;
    } else {
      cssError.push(Math.abs((clip - bias) * half[axis] - target[axis]) + clipError * half[axis]);
    }
  }
  return Math.hypot(...cssError) <= 1;
}

function placementProjection({ sourceWidth, sourceHeight, width, height, fit, mirrored }) {
  return createProjection({ sourceWidth, sourceHeight, viewportWidth: width, viewportHeight: height, fit, mirrored });
}

function handFitTransform(fit, wrist, view, projection) {
  const anchor = projection?.imageToDisplay(wrist);
  if (!anchor) return null;
  // One similarity transform per hand, in the centered y-up T11 lease.
  // Scale around this hand's projected wrist (z = 0), not each link pivot.
  // The offset is requested in display CSS pixels, after the single mirror.
  const { scale, offsetXCssPx, offsetYCssPx } = fit;
  const x = (1 - scale) * (anchor.x - view.width / 2) + offsetXCssPx;
  const y = (1 - scale) * (view.height / 2 - anchor.y) - offsetYCssPx;
  return matrix => matrix.map((value, i) => i < 12 ? scale * value + (i === 3 ? x : i === 7 ? y : 0) : value);
}

function stableFittedLink(matrix, slot, segment, { width, height }) {
  const pivot = dataList(field(segment, 'pivot'), 3), span = field(segment, 'spanM');
  if (pivot?.length !== 3 || !pivot.every(Number.isFinite) || !positive(span)) return false;
  const start = pivot.map(value => value / slot.units);
  const end = [(pivot[0] + span) / slot.units, start[1], start[2]];
  if (![...start, end[0]].every(value => finite32(value) && (value === 0 || Math.abs(value) >= MIN_NORMAL_F32)) ||
      !(Math.fround(end[0]) > Math.fround(start[0]))) return false;

  // T17 validated the neutral endpoints. The new transform can reintroduce
  // cancellation when T11 uploads the adjusted model-view and asset vertices.
  // Use a conservative Float32 error envelope on the two authored endpoints,
  // not a second rig solve. Leave enough margin for orthographic projection.
  const extent = [Math.max(Math.abs(start[0]), Math.abs(end[0])), Math.abs(start[1]), Math.abs(start[2])];
  const lease = [width / 2, -height / 2, -LEASE_CAMERA_Z];
  const error = lease.map((origin, axis) => {
    const i = axis * 4;
    const magnitude = extent.reduce((sum, value, j) => sum + Math.abs(matrix[i + j] * slot.units) * value,
      1 + Math.abs(origin) + Math.abs(matrix[i + 3] + origin));
    return magnitude * 2 ** -20;
  });
  const length = Math.hypot(matrix[0], matrix[4]) * span;
  return error.every(bound => bound <= 0.25) && 2 * Math.hypot(error[0], error[1]) < length;
}

function handBatch(raw, carrier) {
  const batch = dataList(raw, 2);
  if (!batch?.length) return null;
  const rows = batch.map(row => field(row, 'observation'));
  // T16's tracker uses the single observation itself, or a 42-point carrier
  // for exactly two distinct candidates. Never solve on the flattened carrier.
  if (rows.length === 1) return rows[0] === carrier ? batch : null;
  return carrier.landmarks.image.length === 42 && !rows.includes(carrier) && rows[0] !== rows[1] ? batch : null;
}

function readEvidence(read, parse, ...args) {
  try {
    const value = read(...args);
    if (value instanceof Promise) {
      // Observe accidental async failures without awaiting or publishing the result.
      void Promise.prototype.then.call(value, undefined, () => {});
      return null;
    }
    return parse(value, ...args);
  } catch { return null; }
}

/**
 * Opt-in AnatomyController factory. Pass its exact attachment, explicit
 * solid/opaque config, build-reviewed layer mappings and scene providers.
 * readViewport, subjectCountFor, authoredPoseFor and handsFor are synchronous
 * lookups. The caller must have same-capture/single-subject evidence; this
 * adapter cannot qualify raw SDK matrices or infer subject identity.
 *
 * An own nonempty fitCameraKey opts this attachment into surface.fit. The
 * owner must retire the attachment and advance sessionToken on any physical
 * source change or capture restart; a display mirror is not a source change.
 * The capability accepts only Head/Hand, takes its own ticket for apply/reset,
 * and changes the next normal draw, not the stock config or capture cadence.
 * A nonneutral Head fit replaces legacy manual scalars; neutral uses T13 as-is.
 */
export async function createQualifiedPlacementSurface(attachment, options) {
  let scene;
  try {
    const layers = selectedLayers(field(options, 'config'));
    if (!layers) return null;
    const { canvas, sessionToken, cancellation } = attachment ?? {};
    if (!Number.isSafeInteger(sessionToken) || sessionToken < 0 || cancellation?.aborted !== false ||
        typeof cancellation.onAbort !== 'function') return null;
    const mappings = dataList(field(options, 'mappings'), 64);
    const readViewport = field(options, 'readViewport'), subjectCountFor = field(options, 'subjectCountFor');
    if (!mappings?.length || typeof readViewport !== 'function' || typeof subjectCountFor !== 'function') return null;
    const settings = dataRecord(field(options, 'scene'), SCENE_FIELDS);
    if (!settings || typeof settings.createThree !== 'function') return null;
    const rawHead = field(options, 'head'), rawHand = field(options, 'hand'), rigs = field(rawHand, 'rigs');
    const head = { fit: field(rawHead, 'fit'), jaw: field(rawHead, 'jaw'), authoredPoseFor: field(rawHead, 'authoredPoseFor') };
    const hand = { rigs: { left: field(rigs, 'left'), right: field(rigs, 'right') }, handsFor: field(rawHand, 'handsFor') };
    const inventories = snapshotInventories(settings.manifest, settings.reviewedAssets);
    if (!inventories) return null;
    const slots = selectSlots(mappings, layers, inventories, head, hand);
    if (!slots.length || cancellation.aborted !== false) return null;
    const fitCameraKey = field(options, 'fitCameraKey');
    // The scene must see the original provider result: only it qualifies
    // completion, owns the decoder receiver, and retires late binding leases.
    scene = await createQualifiedLiveScene({
      origin: settings.origin, fetch: settings.fetch, createThree: settings.createThree,
      manifest: { version: 1, assets: [...inventories.candidate.values()] },
      reviewedAssets: [...inventories.reviewed.values()],
      enabled: true, canvas, cancellation, assetIds: slots.map(slot => slot.assetId),
    });
    if (!scene || scene.status !== 'ready' || cancellation.aborted !== false) {
      scene?.dispose();
      return null;
    }
    const calibration = typeof fitCameraKey === 'string' && fitCameraKey.length ? createFitCalibration() : null;
    calibration?.setSource(fitCameraKey, sessionToken);
    return ownedSurface({ scene, cancellation, slots, sessionToken, readViewport, subjectCountFor, head, hand, calibration });
  } catch {
    scene?.dispose();
    return null;
  }
}

function ownedSurface({ scene, cancellation, slots, sessionToken, readViewport, subjectCountFor, head, hand, calibration }) {
  let retired = false, drawing = false, submitting = false, hasView = false, normalizingFit = false;
  const live = () => cancellation.aborted === false && scene.status === 'ready' && !retired;
  const canEdit = ticket => ticket != null && !drawing && !submitting && live() && ticket === calibration.ticket();
  const fit = calibration && Object.freeze({
    ticket: () => live() ? calibration.ticket() : null,
    apply(region, raw, ticket) {
      if (normalizingFit || (region !== 'head' && region !== 'hand') || !canEdit(ticket)) return false;
      normalizingFit = true;
      try {
        // A caller-supplied descriptor trap can retire/reset the surface. Fence
        // that read before passing plain, bounded scalars to the existing store.
        const next = validateFit(raw);
        return canEdit(ticket) && calibration.apply(region, next, ticket);
      } finally { normalizingFit = false; }
    },
    reset(ticket) {
      if (!canEdit(ticket)) return false;
      calibration.reset();
      return true;
    },
  });

  function release() {
    try { scene.clear(); } finally { scene.dispose(); }
  }

  function submit(placements) {
    submitting = true;
    try { return hasView ? scene.draw(placements) : scene.clear(); }
    finally {
      submitting = false;
      // T11 cannot clear mid-submit. Retire synchronously after the borrow ends.
      if (retired) release();
    }
  }

  function hide() {
    if (!retired) submit(EMPTY); // With a viewport this also hides every slot.
    return false;
  }

  function draw(packet) {
    if (drawing || submitting || !live()) return false;
    drawing = true;
    try {
      const layers = selectedLayers(field(packet, 'config'));
      const active = slots.filter(slot => field(layers, slot.layer) === true);
      if (!active.length) return hide();
      const nowMs = field(packet, 'nowMs');
      const { body, face, carrier } = currentRows(field(packet, 'observations'), { sessionToken, nowMs });
      if (!body || (!face && !carrier) || readEvidence(subjectCountFor, value => value, body) !== 1 || !live()) return hide();
      const view = readEvidence(readViewport, value => readView(value, body));
      if (!view || !live()) return hide();
      const visualFit = calibration?.snapshot();
      let projection;
      const project = () => projection ??= placementProjection(view);
      const placements = [];
      const push = (slot, matrix, pivot, target) => {
        if (usableMatrix(matrix, view, slot.units) && (!pivot || stableFittedHead(matrix, slot.units, pivot, target, view))) {
          placements.push({ id: slot.assetId, matrix });
        }
      };

      if (face && active.some(slot => slot.layer !== 'hands')) {
        const pose = readEvidence(head.authoredPoseFor, authoredPose, face);
        if (!live()) return hide();
        if (pose) {
          const headFit = visualFit?.head;
          const adjusting = hasFit(headFit);
          const fitInput = adjusting ? fittedHead(head.fit, headFit) : head.fit;
          const source = { observation: face, sessionToken, nowMs, poseFor: () => pose };
          const solved = solveHeadTransform(source, fitInput, project());
          if (!live()) return hide();
          if (solved.visible) {
            const anchor = adjusting && project().imageToDisplay(face.landmarks.image[fitInput.anchorIndex]);
            const target = anchor && [anchor.x + headFit.offsetXCssPx, -anchor.y - headFit.offsetYCssPx];
            if (!adjusting || target) for (const slot of active) {
              if (slot.layer === 'hands') continue;
              if (slot.layer === 'jaw') {
                const rig = adjusting ? pivotRig(head.jaw, 'maxOpenRadians') : head.jaw;
                const jaw = solveJaw(pose.jawOpen, rig);
                if (!jaw.visible) continue;
                const matrix = compose(solved.matrix, jaw.matrix);
                if (adjusting) push(slot, matrix, rig.pivot, hingeTarget(solved.matrix, rig.pivot, view));
                else push(slot, matrix);
              } else if (adjusting) push(slot, solved.matrix, fitInput.model.pivot, target);
              else push(slot, solved.matrix);
            }
          }
        }
      }

      if (carrier && active.some(slot => slot.layer === 'hands')) {
        const batch = readEvidence(hand.handsFor, handBatch, carrier);
        if (!live()) return hide();
        if (batch) for (const side of SIDES) {
          const selected = active.filter(slot => slot.side === side);
          if (!selected.length) continue;
          const rig = hand.rigs[side];
          const solved = solveHands(batch, rig, { observation: body, subjectCount: 1 }, nowMs, view, side);
          if (!solved?.rows.length) continue;
          const adjusting = hasFit(visualFit?.hand);
          const adjust = adjusting ? handFitTransform(visualFit.hand, solved.wrist, view, project()) : null;
          if (adjusting && !adjust) continue;
          const segments = adjust ? dataList(field(rig, 'segments'), 27) : null;
          const fitted = [];
          for (const row of solved.rows) {
            if (!row.visible || row.side !== side) continue;
            const slot = selected.find(slot => slot.segmentId === row.id);
            if (!slot) continue;
            if (!adjust) {
              push(slot, row.matrix);
              continue;
            }
            const matrix = adjust(row.matrix);
            const segment = segments?.find(value => field(value, 'id') === row.id);
            if (!usableMatrix(matrix, view, slot.units) || !stableFittedLink(matrix, slot, segment, view)) {
              // Don't draw a disconnected fitted chain; the other side is independent.
              fitted.length = 0;
              break;
            }
            fitted.push({ id: slot.assetId, matrix });
          }
          placements.push(...fitted);
        }
      }
      if (!live() || !placements.length) return hide();
      hasView = scene.resize(view);
      return hasView && live() && submit(placements) && live();
    } catch { return hide(); }
    finally { drawing = false; }
  }

  return Object.freeze({
    ...(fit ? { fit } : {}),
    draw,
    clear: () => !drawing && !submitting && hide(),
    dispose() {
      if (retired) return;
      retired = true;
      calibration?.setSource(null, sessionToken);
      if (!submitting) release();
    },
  });
}

import { BODY_CHAIN, CENTRAL_MUSCLE_REGIONS, hasBodyWorldSegment, readBodyImageSegment,
  solveBodyChain } from './body-rig.mjs';
import { buildEducationalOverlay, EDUCATIONAL_GUIDE_LABEL, measuredJointGuide } from './educational-overlays.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createProjection } from './projection.mjs';

// Names and schematic shapes come from educational-overlays. These are visual
// anchors, not muscle origins, insertions, physical joint axes or anatomy meshes.
const CHAIN_BY_ID = new Map(BODY_CHAIN.map(node => [node.id, node]));
const [trunk, leftHip, rightHip] = CENTRAL_MUSCLE_REGIONS;
const GROUPS = [
  [leftHip, 'pelvis'], [rightHip, 'pelvis'],
  ['left-thigh'], ['right-thigh'], ['left-upper-arm'], ['right-upper-arm'],
  [trunk, 'shoulder-girdle', 'pelvis'], // A connector requires both torso roots.
];
const JOINTS = ['left-upper-arm', 'right-upper-arm', 'left-thigh', 'right-thigh', 'left-shank', 'right-shank'];
const sideOf = id => id.startsWith('left-') ? 'left' : id.startsWith('right-') ? 'right' : 'midline';

function onDisplay(observation, segment, projection) {
  const image = readBodyImageSegment(observation, segment);
  if (!image) return null;
  const [from, to] = image.map(point => projection.imageToDisplay(point));
  // Projection returns null for non-finite points, including joint anchors.
  if (!from || !to) return null;
  const span = Math.hypot(from.x - to.x, from.y - to.y);
  return Number.isFinite(span) && span >= 1 ? { from, to } : null;
}

function visibleParents(observation, ownership, projection) {
  const projected = new Map();
  // Use the existing parent-first solver for world eligibility. As in T23, a
  // collapsed or missing image parent also hides descendants in display space.
  for (const { id, parentId, visible } of solveBodyChain(observation, ownership)) {
    if (!visible || (parentId !== null && !projected.has(parentId))) continue;
    const segment = onDisplay(observation, CHAIN_BY_ID.get(id), projection);
    if (segment) projected.set(id, segment);
  }
  return projected;
}

function muscleGroups(observation, parents, projection, mirrored) {
  const groups = [];
  for (const [segment, parent = segment, otherParent] of GROUPS) {
    if (!parents.has(parent) || (otherParent && !parents.has(otherParent))) continue;
    const id = typeof segment === 'string' ? segment : segment.id;
    const geometry = typeof segment === 'string' ? parents.get(parent) :
      hasBodyWorldSegment(observation, segment) && onDisplay(observation, segment, projection);
    if (!geometry) continue;
    // Adapt the projected, eligible chain/central anchor to the existing shape
    // builder's same-ID contract. The actual attachment stays in parentId.
    const guide = buildEducationalOverlay({ id, ...geometry }, { id, visible: true });
    if (!guide) continue;
    const { name, base, tip, sideA, sideB } = guide;
    // Finite endpoints do not prevent overflow in the shape's offset math.
    if (![base, tip, sideA, sideB].every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) continue;
    groups.push({ id, parentId: parent, side: sideOf(id), guide: { name, base, tip,
      sideA: mirrored ? sideB : sideA, sideB: mirrored ? sideA : sideB } });
  }
  return groups;
}

function jointGuides(observation, parents, measurement) {
  if (measurement?.sessionToken !== observation.sessionToken || measurement.frameId !== observation.frameId ||
      measurement.timeMs !== observation.timeMs) return [];
  const joints = [], labels = measurement.labels;
  for (const parentId of JOINTS) {
    const segment = parents.get(parentId);
    if (!segment) continue;
    const label = measuredJointGuide(parentId, labels);
    if (label) joints.push({ parentId, side: sideOf(parentId), label, anchor: segment.from });
  }
  return joints;
}

/**
 * Detached synthetic fixture: build a complete replacement scene in display
 * pixels, or return null to hide. The caller supplies its current generation,
 * exact latest Body frame ID (including loss) and monotonic tick, and replaces
 * rather than merges presentation. No cache, observation selection, rendering
 * loop or recording. Optional measurement is the same-frame envelope
 * { sessionToken, frameId, timeMs, labels } of already formatted Motion labels.
 */
export function buildDevelopmentMuscleScene(input) {
  if (input?.developmentFixture !== true) return null;
  const config = input.config;
  if (config?.enabled !== true || config.mode !== 'anatomy') return null;
  const muscles = config.muscles === true, joints = config.joints === true;
  if (!muscles && !joints) return null;

  const { observation, sessionToken, frameId, nowMs } = input;
  const ownership = { sessionToken, nowMs };
  if (!isCurrentObservation(observation, ownership) || observation.source !== 'body' ||
      observation.frameId !== frameId || observation.quality === 'lost') return null;

  const { viewportWidth, viewportHeight, mirrored = false } = input;
  const projection = createProjection({ sourceWidth: observation.width, sourceHeight: observation.height,
    viewportWidth, viewportHeight, mirrored });
  if (!projection) return null;
  const parents = visibleParents(observation, ownership, projection);
  const groups = muscles ? muscleGroups(observation, parents, projection, mirrored) : [];
  const readings = joints ? jointGuides(observation, parents, input.measurement) : [];
  return groups.length || readings.length ? { label: EDUCATIONAL_GUIDE_LABEL, groups, joints: readings } : null;
}

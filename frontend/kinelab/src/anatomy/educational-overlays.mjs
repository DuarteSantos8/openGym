export const EDUCATIONAL_GUIDE_LABEL = 'Illustrative muscle & joint guides';

const GROUPS = Object.freeze({
  'left-upper-arm': 'L deltoid group', 'right-upper-arm': 'R deltoid group',
  'left-hip-region': 'L gluteal group', 'right-hip-region': 'R gluteal group',
  'left-thigh': 'L quadriceps group', 'right-thigh': 'R quadriceps group',
  'trunk-centerline': 'Trunk wall group',
});
const MOTION_LABELS = Object.freeze({
  'left-upper-arm': ['leftShoulder', 'L shoulder'], 'right-upper-arm': ['rightShoulder', 'R shoulder'],
  'left-forearm': ['leftElbow', 'L elbow'], 'right-forearm': ['rightElbow', 'R elbow'],
  'left-thigh': ['leftHip', 'L hip (trunk–thigh)'], 'right-thigh': ['rightHip', 'R hip (trunk–thigh)'],
  'left-shank': ['leftKnee', 'L knee'], 'right-shank': ['rightKnee', 'R knee'],
});

// Only Motion's already-formatted, current-frame degrees are eligible. Never
// calculate a new angle from a drawing. Strings are bounded scalar data.
export function measuredJointGuide(segment, labels) {
  if (!Object.hasOwn(MOTION_LABELS, segment) || !labels || typeof labels !== 'object') return null;
  const [key, name] = MOTION_LABELS[segment];
  const degrees = Object.getOwnPropertyDescriptor(labels, key)?.value;
  return typeof degrees === 'string' && /^(?:0|[1-9]\d{0,2})°$/u.test(degrees) && Number(degrees.slice(0, -1)) <= 180
    ? `${name} ${degrees}` : null;
}

/**
 * A procedural teaching mark, not muscle anatomy, activation, force, or an angle.
 * As in L05, a group vanishes without its own valid parent limb. Place it on the
 * observed image axis, not by treating detector-world metres as display pixels.
 */
export function buildEducationalOverlay({ id, from, to }, parent) {
  if (parent?.id !== id || parent.visible !== true || !Object.hasOwn(GROUPS, id)) return null;
  const dx = to.x - from.x, dy = to.y - from.y;
  const span = Math.hypot(dx, dy);
  if (!Number.isFinite(span) || span < 1) return null;

  const halfWidth = Math.min(12, span * 0.16);
  const pointAt = (t, offset = 0) => ({
    x: from.x + t * dx - offset * dy / span,
    y: from.y + t * dy + offset * dx / span,
  });
  return {
    name: GROUPS[id],
    base: pointAt(0.18), tip: pointAt(0.87),
    sideA: pointAt(0.45, halfWidth), sideB: pointAt(0.45, -halfWidth),
    joint: { x: from.x, y: from.y, radius: Math.min(6, span * 0.12) },
  };
}

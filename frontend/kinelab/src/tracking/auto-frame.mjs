const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const TORSO_INDICES = new Set([11, 12, 23, 24]);
const CHAIN_INDICES = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const FULL_FRAME = 'translate(0.00%, 0.00%) scale(1.000)';
const MAX_ZOOM = 1.12;

function confidence(point) {
  const value = Math.min(point.visibility ?? 1, point.presence ?? 1);
  return Number.isFinite(value) ? value : 0;
}

/** Measured skeletal extent in the untouched camera coordinate system. */
export function subjectBounds(landmarks, threshold = .55) {
  if (!Array.isArray(landmarks) || landmarks.length === 0) return null;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  let torsoPoints = 0;
  const observed = new Set();
  let clipped = false;
  for (const [index, point] of landmarks.entries()) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.isReliable === false || point.isStale || point.displayOnly || confidence(point) < threshold) continue;
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
    const inFrame = point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
    if (inFrame) {
      observed.add(index);
      if (TORSO_INDICES.has(index)) torsoPoints++;
    } else {
      // Reliable-but-offscreen coordinates are evidence to expand the view, not crop it.
      clipped = true;
    }
  }
  const head = [0, 7, 8].some(i => observed.has(i));
  const feet = [29, 31].some(i => observed.has(i)) && [30, 32].some(i => observed.has(i));
  const completeChain = head && feet && CHAIN_INDICES.every(i => observed.has(i));
  return bottom > top ? { left, right, top, bottom, torsoPoints, completeChain, clipped } : null;
}

// Display only: the detector and recorded measurements continue using the entire source.
// Enlargement requires a complete observed skeleton. Missing limbs widen the preview
// immediately instead of making a torso-only detection appear to fill the camera view.
export function followTransform(bounds, videoAspect, stageAspect, mirrored) {
  if (!bounds || bounds.torsoPoints < 2 ||
      !Number.isFinite(videoAspect) || !Number.isFinite(stageAspect) ||
      !(videoAspect > 0 && stageAspect > 0)) return null;
  const { left, right, top, bottom } = bounds;
  if (![left, right, top, bottom].every(Number.isFinite) ||
      !(right >= left && bottom > top)) return null;
  if (!bounds.completeChain || bounds.clipped) return FULL_FRAME;

  // A pixel-proportional safety margin accounts for the skull above the nose, feet,
  // and the space needed for raised arms or the next movement. It grows on narrow
  // portrait video, rather than treating normalized x/y as identical pixel units.
  const padY = Math.max(.055, (bottom - top) * .08);
  const padX = Math.max(.055 / videoAspect, (right - left) * .12);
  const padded = { left: left - padX, right: right + padX, top: top - padY, bottom: bottom + padY };
  if (padded.left < .025 || padded.right > .975 || padded.top < .025 || padded.bottom > .975) {
    return FULL_FRAME;
  }
  const zoom = clamp(1 / Math.max(padded.right - padded.left, padded.bottom - padded.top), 1, MAX_ZOOM);
  const halfTravel = (zoom - 1) / 2;
  // object-fit: contain can letterbox on either axis; translation uses stage units.
  const width = Math.min(1, videoAspect / stageAspect);
  const height = Math.min(1, stageAspect / videoAspect);
  const x = (0.5 - (left + right) / 2) * (mirrored ? -1 : 1);
  const y = 0.5 - (top + bottom) / 2;
  const dx = 100 * width * clamp(x * zoom, -halfTravel, halfTravel);
  const dy = 100 * height * clamp(y * zoom, -halfTravel, halfTravel);
  return `translate(${dx.toFixed(2)}%, ${dy.toFixed(2)}%) scale(${zoom.toFixed(3)})`;
}

const positiveFinite = value => Number.isFinite(value) && value > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPoint = point => Number.isFinite(point?.x) && Number.isFinite(point?.y);
const pointOrNull = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;

function usableAxis(center, extent) {
  if (!Number.isFinite(center) || !positiveFinite(extent)) return false;
  const low = center - extent / 2;
  const high = center + extent / 2;
  return Number.isFinite(low) && Number.isFinite(high) && low < high;
}

/**
 * Convert normalized image x/y to CSS pixels relative to the viewport origin
 * and back, without clipping. Mirror affects x only; labels stay with callers.
 * `follow` is the current centered uniform CSS transform snapshot:
 * {scale, translateX, translateY}, with translations resolved to CSS pixels.
 * Omit it for children of the actual follow-layer, which CSS already moves.
 */
export function createProjection(options) {
  if (!isRecord(options)) return null;
  const { sourceWidth, sourceHeight, viewportWidth, viewportHeight,
    fit = 'contain', mirrored = false, follow = null } = options;
  if (![sourceWidth, sourceHeight, viewportWidth, viewportHeight].every(positiveFinite) ||
      (fit !== 'contain' && fit !== 'cover') || typeof mirrored !== 'boolean' ||
      (follow !== null && !isRecord(follow))) return null;

  const { scale: zoom = 1, translateX = 0, translateY = 0 } = follow ?? {};
  if (!positiveFinite(zoom) || !Number.isFinite(translateX) || !Number.isFinite(translateY)) return null;
  const fitX = viewportWidth / sourceWidth;
  const fitY = viewportHeight / sourceHeight;
  const fitScale = fit === 'contain' ? Math.min(fitX, fitY) : Math.max(fitX, fitY);
  const contentWidth = sourceWidth * fitScale * zoom;
  const contentHeight = sourceHeight * fitScale * zoom;
  const centerX = viewportWidth / 2 + translateX;
  const centerY = viewportHeight / 2 + translateY;
  if (!usableAxis(centerX, contentWidth) || !usableAxis(centerY, contentHeight)) return null;
  const signedWidth = mirrored ? -contentWidth : contentWidth;

  return Object.freeze({
    imageToDisplay(point) {
      if (!isPoint(point)) return null;
      return pointOrNull(centerX + (point.x - 0.5) * signedWidth,
        centerY + (point.y - 0.5) * contentHeight);
    },
    displayToImage(point) {
      if (!isPoint(point)) return null;
      return pointOrNull(0.5 + (point.x - centerX) / signedWidth,
        0.5 + (point.y - centerY) / contentHeight);
    },
  });
}

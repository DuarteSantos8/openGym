// Keep the cue check and SVG painter on exactly the same coordinate grid.
export const studySvgNumber = (n) => n.toFixed(2);
const rounded = (n) => Number(studySvgNumber(n));
const INSET = 12; // Space for the non-scaling marker stroke and viewport edge.
const PAD = 8;
// The release practical switches to text below 204px of plot container width
// (at least 200px after borders/letterboxing); see dev-study-panel.css.
const MIN_PLOT_PX = 200;

export function studyRingFits({ center, radius }, { width, height }) {
  const [x, y] = center.map(rounded);
  const r = rounded(radius);
  return x - r >= INSET && x + r <= width - INSET && y - r >= INSET && y + r <= height - INSET;
}

export function studyFaceBounds(faces) {
  const points = faces.flatMap(({ points }) => points);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function paintsFacet(target, scene) {
  if (!studyRingFits(target, scene)) return false;
  const px = MIN_PLOT_PX / scene.width;
  return target.faces.some(({ points }) => {
    const [[ax, ay], [bx, by], [cx, cy]] = points.map((xy) => xy.map(rounded));
    const area2 = Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay));
    const edge = Math.max(Math.hypot(bx - ax, by - ay), Math.hypot(cx - bx, cy - by), Math.hypot(ax - cx, ay - cy));
    // A nonzero area alone can still paint only the 1.6px stroke. Require
    // both area and minimum altitude in CSS pixels on the serialized triangle.
    return area2 * px * px >= 24 && area2 * px >= 3 * edge;
  });
}

export function fitStudyCue(scene) {
  const target = scene.items.find(({ marked }) => marked);
  if (!target?.faces.length) return null;
  if (paintsFacet(target, scene)) return scene;

  // Keep the authored front perspective and relative positions. Translate and
  // scale that projection around the *visible target*, not the atlas bounds or
  // the vertex mean. The context may crop, but can't cover the foreground cue.
  const [left, top, right, bottom] = studyFaceBounds(target.faces);
  const origin = [(left + right) / 2, (top + bottom) / 2];
  const center = [scene.width / 2, scene.height / 2];
  const radius = Math.min(...center) - INSET - PAD;
  const extent = Math.max(...target.faces.flatMap(({ points }) => points.map(([x, y]) =>
    Math.hypot(x - origin[0], y - origin[1]))));
  if (!(extent > 0)) return null;
  const scale = radius / extent;
  const move = ([x, y]) => [center[0] + (x - origin[0]) * scale, center[1] + (y - origin[1]) * scale];
  const fitted = scene.items.map((shape) => shape.kind === 'link'
    ? { ...shape, points: shape.points.map(move) }
    : { ...shape, center: move(shape.center), radius: shape.radius * scale,
      faces: shape.faces.map((face) => ({ ...face, points: face.points.map(move) })) });
  const mark = fitted.find(({ marked }) => marked);
  mark.center = center;
  mark.radius = radius + PAD - 1; // Rounding and stroke clearance at the fit limit.
  return paintsFacet(mark, scene) ? { ...scene, items: fitted } : null;
}

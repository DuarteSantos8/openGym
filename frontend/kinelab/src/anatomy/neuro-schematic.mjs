// Ordered schematic route validation retained from L02-atlas/input/neuro-schematic.mjs.
import { DEVELOPMENT_CATALOG, DEVELOPMENT_PROVENANCE_ID, searchStructures } from './catalog.mjs';
import { isStudyId, isStudyText, studyDataField, studyFields, studyList, studyRefs } from './study-content-fields.mjs';

const ROUTE_KEYS = ['id', 'kind', 'pathIds', 'sourceRef'];
const MAX_ROUTES = 16;
const MAX_PATH_IDS = 8;
const MAX_ROUTE_ID_LENGTH = 64;
const ROUTE_ID = /^fixture-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function enumerableData(obj, key) {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  return desc?.enumerable && Object.hasOwn(desc, 'value') ? desc : null;
}

function snapshotArray(value, min, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  // Read the own length descriptor before enumerating any keys.
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!Number.isInteger(length) || length < min || length > max) return null;
  if (Reflect.ownKeys(value).length !== length + 1) return null;
  const out = [];
  for (let i = 0; i < length; i += 1) {
    const desc = enumerableData(value, i);
    if (desc === null) return null;
    out.push(desc.value);
  }
  return out;
}

function snapshotRoute(value) {
  if (value === null || typeof value !== 'object') return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  if (Reflect.ownKeys(value).length !== ROUTE_KEYS.length) return null;
  const out = {};
  for (const key of ROUTE_KEYS) {
    const desc = enumerableData(value, key);
    if (desc === null) return null;
    out[key] = desc.value;
  }
  return out;
}

export function validateNeuroSchematic(routes, catalog) {
  try {
    const entries = snapshotArray(routes, 1, MAX_ROUTES);
    if (entries === null) return null;
    // R3's public reader checks its private brand; an unbranded array yields no records.
    const records = searchStructures(catalog, '');
    if (records.length < 2) return null;
    const sourcesById = new Map(records.map(({ id, sourceRefs }) => [id, sourceRefs]));
    const routeIds = new Set();
    const out = [];

    for (const entry of entries) {
      const route = snapshotRoute(entry);
      if (route === null) return null;
      const { id, kind, sourceRef } = route;
      if (kind !== 'schematic' || typeof id !== 'string' || id.length > MAX_ROUTE_ID_LENGTH ||
          !ROUTE_ID.test(id) || routeIds.has(id) || typeof sourceRef !== 'string') return null;

      const pathIds = snapshotArray(route.pathIds, 2, MAX_PATH_IDS);
      if (pathIds === null || new Set(pathIds).size !== pathIds.length ||
          pathIds.some((nodeId) => !sourcesById.get(nodeId)?.includes(sourceRef))) return null;

      routeIds.add(id);
      out.push(Object.freeze({
        id, kind, pathIds: Object.freeze(pathIds), sourceRef,
        interpretation: 'Illustrative reference only'
      }));
    }
    return Object.freeze(out);
  } catch {
    // Reflection on malformed inputs (such as a revoked proxy) can throw.
    return null;
  }
}

export function validateStudyRoutes(routes, catalog, attributionOf) {
  const rows = studyList(routes, 0, MAX_ROUTES);
  if (!rows) return null;
  const ids = new Set();
  const structureIds = new Set(searchStructures(catalog, '').map(({ id }) => id));
  const checked = [];
  for (const entry of rows) {
    const id = studyDataField(entry, 'id');
    if (!isStudyId(id) || ids.has(id)) return null;
    const attribution = attributionOf(entry);
    const row = studyFields(entry, ['id', 'kind', 'label', 'pathIds', 'sourceRefs', 'license', 'limitation']);
    if (!attribution || row?.kind !== 'schematic' || !isStudyText(row.label, 128) || !isStudyText(row.limitation)) return null;
    const path = studyRefs(row.pathIds, structureIds, 2, MAX_PATH_IDS);
    if (!path) return null;
    ids.add(row.id);
    checked.push(Object.freeze({ ...row, attribution, pathIds: Object.freeze(path), sourceRefs: Object.freeze([...row.sourceRefs]),
      interpretation: 'Illustrative reference only' }));
  }
  return Object.freeze(checked);
}

const route = (side) => ({
  id: `fixture-${side}-route`, kind: 'schematic', sourceRef: DEVELOPMENT_PROVENANCE_ID,
  pathIds: ['crown-junction', 'axial-relay', 'lower-hub', `${side}-gate`, `${side}-terminal`]
    .map((name) => `fixture-${name}`),
});

export const DEVELOPMENT_ROUTES = validateNeuroSchematic([route('west'), route('east')], DEVELOPMENT_CATALOG);
if (DEVELOPMENT_ROUTES === null) throw new Error('The original Study fixture failed route validation.');

export const SCHEMATIC_SIZE = Object.freeze({ width: 560, height: 420 });
export const DEFAULT_STUDY_ORBIT = Object.freeze({ yaw: -18, pitch: 12, zoom: 1 });

// Original 3D primitives in arbitrary schematic coordinates. The stations,
// relative distances and paths do not model real anatomy or physiology.
function prism(sides, turn = Math.PI / 2) {
  const ring = Array.from({ length: sides }, (_, i) => {
    const angle = turn + i * Math.PI * 2 / sides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  const indexes = ring.map((_, i) => i);
  return {
    vertices: [-1, 1].flatMap((z) => ring.map(([x, y]) => [x, y, z])),
    faces: [
      [...indexes].reverse(), indexes.map((i) => i + sides),
      ...indexes.map((i) => {
        const next = (i + 1) % sides;
        return [i, next, next + sides, i + sides];
      }),
    ],
  };
}

const diamond = {
  vertices: [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]],
  faces: [[0, 3, 2], [0, 4, 3], [0, 5, 4], [0, 2, 5], [1, 2, 3], [1, 3, 4], [1, 4, 5], [1, 5, 2]],
};
const relay = prism(6);
const hub = prism(4, Math.PI / 4);
const gate = prism(3);
const palette = {
  core: [104, 216, 202],
  gate: [249, 176, 102],
  terminal: [183, 170, 250],
};
const station = (center, radii, mesh, color) => ({
  center, color, faces: mesh.faces,
  vertices: mesh.vertices.map((vertex) => vertex.map((coord, axis) => center[axis] + coord * radii[axis])),
});
const stations = new Map([
  ['fixture-crown-junction', station([0, 2.28, .32], [.49, .54, .43], diamond, palette.core)],
  ['fixture-axial-relay', station([0, .84, -.42], [.44, .45, .28], relay, palette.core)],
  ['fixture-lower-hub', station([0, -.62, .57], [.68, .56, .43], hub, palette.core)],
  ['fixture-west-gate', station([-1.38, -.9, .97], [.49, .48, .29], gate, palette.gate)],
  ['fixture-east-gate', station([1.38, -.82, -.88], [.49, .48, .29], gate, palette.gate)],
  ['fixture-west-terminal', station([-2.21, -1.84, .61], [.34, .4, .47], diamond, palette.terminal)],
  ['fixture-east-terminal', station([2.21, -1.84, -.44], [.34, .4, .47], diamond, palette.terminal)],
]);
if (stations.size !== DEVELOPMENT_CATALOG.length || DEVELOPMENT_CATALOG.some(({ id }) => !stations.has(id))) {
  throw new Error('Each fictional catalog record needs exactly one original schematic station.');
}

const routeLinks = (routes) => [...new Map(routes.flatMap(({ pathIds }) => pathIds.slice(1).map((end, i) => {
  const start = pathIds[i];
  return [`${start}:${end}`, [start, end]];
}))).values()];
const links = routeLinks(DEVELOPMENT_ROUTES);

// Small, inline unitless solids; no executable assets, measured scale, or patient input.
export function validateStudyMeshes(geometry, attributionOf) {
  const fields = studyFields(geometry, ['units', 'meshes']);
  if (fields?.units !== 'unitless-schematic') return null;
  const rows = studyList(fields.meshes, 1, 32);
  if (!rows) return null;
  const meshes = new Map();
  for (const entry of rows) {
    const id = studyDataField(entry, 'id');
    if (!isStudyId(id) || meshes.has(id)) return null;
    const attribution = attributionOf(entry);
    const mesh = studyFields(entry, ['id', 'color', 'vertices', 'triangles', 'sourceRefs', 'license']);
    if (!attribution || !mesh) return null;
    const color = studyList(mesh.color, 3, 3);
    const points = studyList(mesh.vertices, 4, 64);
    const polygons = studyList(mesh.triangles, 4, 96);
    if (!color?.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) || !points || !polygons) return null;
    const vertices = points.map((point) => studyList(point, 3, 3));
    if (vertices.some((point) => !point?.every((n) => Number.isFinite(n) && Math.abs(n) <= 3))
      || new Set(vertices.map((point) => point.join(','))).size !== points.length) return null;
    const faces = validateFaces(polygons, vertices);
    if (!faces) return null;
    const center = [0, 1, 2].map((axis) => vertices.reduce((sum, point) => sum + point[axis], 0) / vertices.length);
    meshes.set(mesh.id, { vertices, faces, center, color, attribution });
  }
  return meshes;
}

function validateFaces(polygons, vertices) {
  const edges = new Map();
  const triangles = new Set();
  const used = new Set();
  const faces = [];
  const neighbors = polygons.map(() => []);
  const faceVolumes = [];
  for (const polygon of polygons) {
    const faceIndex = faces.length;
    const face = studyList(polygon, 3, 3);
    if (!face || new Set(face).size !== 3 || face.some((v) => !Number.isInteger(v) || v < 0 || v >= vertices.length)) return null;
    const key = [...face].sort((a, b) => a - b).join(',');
    if (triangles.has(key)) return null;
    triangles.add(key);
    const [a, b, c] = face.map((index) => vertices[index]);
    const u = b.map((n, i) => n - a[i]);
    const v = c.map((n, i) => n - a[i]);
    const normal = u.map((_, i) => u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]);
    if (Math.hypot(...normal) < 1e-6) return null;
    faceVolumes.push(a.reduce((sum, n, i) => sum + n * normal[i], 0));
    for (let i = 0; i < 3; i += 1) {
      const start = face[i];
      const end = face[(i + 1) % 3];
      used.add(start);
      const edge = `${Math.min(start, end)}:${Math.max(start, end)}`;
      const direction = start < end ? 1 : -1;
      const first = edges.get(edge);
      if (!first) edges.set(edge, { faceIndex, direction });
      else if (first.direction === -direction) {
        first.direction = 0;
        neighbors[faceIndex].push(first.faceIndex);
        neighbors[first.faceIndex].push(faceIndex);
      } else return null;
    }
    faces.push(face);
  }
  if (used.size !== vertices.length || [...edges.values()].some(({ direction }) => direction !== 0)) return null;

  // Opposite edge pairs close each shell, but don't establish its orientation.
  // Check volume per edge-connected shell so another shell can't mask bad winding
  // or flatness. Sharing a vertex alone does not connect shells. This is not a
  // general mesh-topology or anatomical-accuracy check.
  const visited = new Set();
  for (let i = 0; i < faces.length; i += 1) {
    if (visited.has(i)) continue;
    let volume6 = 0;
    const pending = [i];
    visited.add(i);
    while (pending.length) {
      const index = pending.pop();
      volume6 += faceVolumes[index];
      for (const neighbor of neighbors[index]) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        pending.push(neighbor);
      }
    }
    if (!(volume6 > 1e-6)) return null;
  }
  return faces;
}

export function bindStudyProjector(meshes, catalog, routes) {
  const bound = new Map();
  const used = new Set();
  for (const { id, meshId } of catalog) {
    if (meshId === null) continue;
    if (used.has(meshId) || !meshes.has(meshId)) return null;
    used.add(meshId);
    bound.set(id, meshes.get(meshId));
  }
  if (used.size !== meshes.size) return null;
  // Don't draw a shortcut across a missing (text-only) station.
  const drawnLinks = routeLinks(routes).filter(([a, b]) => bound.has(a) && bound.has(b));
  const frame = atlasFrame(meshes);
  return (view) => projectSchematic(bound, drawnLinks, view, frame);
}

const CAMERA_DISTANCE = 11;
const radians = Math.PI / 180;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const finiteOr = (n, fallback) => Number.isFinite(n) ? n : fallback;

function atlasFrame(meshes) {
  const vertices = [...meshes.values()].flatMap(({ vertices }) => vertices);
  const center = [0, 1, 2].map((axis) => {
    const axisValues = vertices.map((point) => point[axis]);
    return (Math.min(...axisValues) + Math.max(...axisValues)) / 2;
  });
  const radius = Math.max(...vertices.map((point) => Math.hypot(...point.map((value, axis) => value - center[axis]))));
  const inset = Math.min(SCHEMATIC_SIZE.width, SCHEMATIC_SIZE.height) / 2 - 16;
  // An enclosing sphere stays bounded as it orbits. Use its nearest depth to
  // bound perspective, then apply the user's zoom on top of this fixed lens.
  return { center, focal: inset * (CAMERA_DISTANCE - radius) / (CAMERA_DISTANCE * radius) };
}

const DEFAULT_PROJECTION_FRAME = Object.freeze({ center: Object.freeze([0, 0, 0]), focal: 62 });

function makeProjection(yaw, pitch, zoom, frame = DEFAULT_PROJECTION_FRAME) {
  const { center: [originX, originY, originZ], focal } = frame;
  const cy = Math.cos(yaw * radians);
  const sy = Math.sin(yaw * radians);
  const cp = Math.cos(pitch * radians);
  const sp = Math.sin(pitch * radians);
  return ([vx, vy, vz]) => {
    const x = vx - originX;
    const y = vy - originY;
    const z = vz - originZ;
    const rx = x * cy + z * sy;
    const rz = z * cy - x * sy;
    const ry = y * cp - rz * sp;
    const depth = y * sp + rz * cp;
    const scale = focal * zoom * CAMERA_DISTANCE / (CAMERA_DISTANCE - depth);
    return [SCHEMATIC_SIZE.width / 2 + rx * scale, SCHEMATIC_SIZE.height / 2 - ry * scale, depth];
  };
}

// Perspective projection flips the y axis; a clockwise screen face faces the viewer.
function signedArea(points) {
  return points.reduce((area, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    return area + x * nextY - y * nextX;
  }, 0);
}

function visibleFaces(projected, faces, color) {
  return faces.flatMap((face) => {
    const vertices = face.map((i) => projected[i]);
    const points = vertices.map(([x, y]) => [x, y]);
    if (signedArea(points) >= -.0001) return [];
    const depth = vertices.reduce((sum, vertex) => sum + vertex[2], 0) / vertices.length;
    // Intentional facet differentiation plus a small camera-space depth cue.
    const shade = .66 + (face[0] % 3) * .089 + (depth + 3) * .025;
    return [{ points, depth, fill: `rgb(${color.map((channel) => Math.round(channel * shade)).join(' ')})` }];
  }).sort((a, b) => a.depth - b.depth);
}

/** Projects the local schematic to a renderer-independent display list; no media or runtime assets. */
export function projectDevelopmentSchematic(view) {
  return projectSchematic(stations, links, view);
}

function projectSchematic(stations, links, {
  yaw = DEFAULT_STUDY_ORBIT.yaw, pitch = DEFAULT_STUDY_ORBIT.pitch, zoom = DEFAULT_STUDY_ORBIT.zoom,
  visibleIds = null, highlightedId = null, opacity = 1, dimUnmarked = false,
} = {}, frame) {
  const project = makeProjection(finiteOr(yaw, 0) % 360, clamp(finiteOr(pitch, 0), -80, 80), clamp(finiteOr(zoom, 1), .5, 3), frame);
  const alpha = clamp(finiteOr(opacity, 1), 0, 1);
  const shown = (id) => visibleIds === null || visibleIds.has(id);
  const items = [];
  for (const [a, b] of links) {
    if (!shown(a) || !shown(b)) continue;
    const start = project(stations.get(a).center);
    const end = project(stations.get(b).center);
    items.push({ kind: 'link', points: [start.slice(0, 2), end.slice(0, 2)],
      depth: (start[2] + end[2]) / 2, opacity: alpha * (dimUnmarked ? .58 : 1) });
  }
  for (const [id, shape] of stations) {
    if (!shown(id)) continue;
    const [x, y, depth] = project(shape.center);
    const projected = shape.vertices.map(project);
    const marked = id === highlightedId;
    items.push({
      kind: 'mesh', id, depth, center: [x, y], marked,
      radius: Math.max(...projected.map(([vx, vy]) => Math.hypot(vx - x, vy - y))) + 8,
      opacity: alpha * (dimUnmarked && !marked ? .48 : 1),
      faces: visibleFaces(projected, shape.faces, shape.color),
    });
  }
  return { ...SCHEMATIC_SIZE, items: items.sort((a, b) => a.depth - b.depth) };
}

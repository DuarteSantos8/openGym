import { DEVELOPMENT_CATALOG, reconcileSelectedId, searchStructures } from './catalog.mjs';
import {
  DEFAULT_STUDY_ORBIT, DEVELOPMENT_ROUTES, SCHEMATIC_SIZE, projectDevelopmentSchematic,
} from './neuro-schematic.mjs';
import { studyFaceBounds, studyRingFits, studySvgNumber as svgNumber } from './study-cue.mjs';

// Navigation, bounded controls and one command path for buttons/keys follow
// L06-study/input/study-view.mjs. Entry/stop fencing lives in dev-study-panel.mjs.
const layersFor = (catalog) => new Map(catalog.map(({ system }) => [`layer:${system}`, system]));
const DEFAULT_VIEW = Object.freeze({ ...DEFAULT_STUDY_ORBIT, selectedId: null, isolation: 'all', opacity: 1 });
const KEY_ACTIONS = new Map([
  ['ArrowLeft', 'orbit-left'], ['ArrowRight', 'orbit-right'],
  ['ArrowUp', 'orbit-up'], ['ArrowDown', 'orbit-down'],
  ['+', 'zoom-in'], ['=', 'zoom-in'], ['-', 'zoom-out'], ['Home', 'reset'],
]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createDevelopmentStudyView() {
  return createStudyView(DEVELOPMENT_CATALOG, projectDevelopmentSchematic);
}

function createStudyView(catalog, project, layerModes = layersFor(catalog), released = false) {
  const records = new Map(catalog.map((record) => [record.id, record]));
  let state = DEFAULT_VIEW;

  function update(edit) {
    if (Object.keys(edit).some((key) => state[key] !== edit[key])) state = Object.freeze({ ...state, ...edit });
    return true;
  }

  function select(id) {
    if (reconcileSelectedId(catalog, id) === null) return false;
    const layer = layerModes.get(state.isolation);
    return update({ selectedId: id, isolation: layer && layer !== records.get(id).system ? 'all' : state.isolation });
  }

  function isolate(mode) {
    return (mode === 'all' || layerModes.has(mode) || (mode === 'selection' && state.selectedId !== null))
      && update({ isolation: mode });
  }

  function visibleStructures() {
    if (state.isolation === 'selection') return [records.get(state.selectedId)];
    if (state.isolation === 'all') return catalog;
    return searchStructures(catalog, '', { system: layerModes.get(state.isolation) });
  }

  function frame() {
    const schematic = project({ ...state, highlightedId: state.selectedId,
      visibleIds: new Set(visibleStructures().map(({ id }) => id)) });
    if (state.isolation !== 'selection') {
      const home = released && ['yaw', 'pitch', 'zoom'].every((key) => state[key] === DEFAULT_STUDY_ORBIT[key]);
      if (home) {
        const mark = schematic.items.find(({ marked }) => marked);
        if (mark?.faces.length && !studyRingFits(mark, schematic)) {
          // The home fit reserves padding around the actual faces, not around
          // a circle centered on the vertex mean of an asymmetric solid.
          mark.outline = studyFaceBounds(mark.faces).map((edge, i) => edge + (i < 2 ? -8 : 8));
        }
      }
      return schematic;
    }

    // Move the isolated mesh and outline together after projection. This keeps
    // the orbit and zoom settings and only scales down if the mesh would clip.
    const [mesh] = schematic.items;
    if (!mesh) return schematic; // Some catalog stations are text only.
    const center = [schematic.width / 2, schematic.height / 2];
    const scale = Math.min(1, (Math.min(...center) - 12) / mesh.radius);
    const faces = mesh.faces.map((face) => ({
      ...face, points: face.points.map(([x, y]) => [
        center[0] + (x - mesh.center[0]) * scale, center[1] + (y - mesh.center[1]) * scale,
      ]),
    }));
    return { ...schematic, items: [{ ...mesh, center, faces, radius: mesh.radius * scale }] };
  }

  function orbit(yawDelta, pitchDelta) {
    return Number.isFinite(yawDelta) && Number.isFinite(pitchDelta) && update({
      yaw: ((state.yaw + yawDelta % 360 + 540) % 360) - 180,
      pitch: clamp(state.pitch + pitchDelta, -80, 80),
    });
  }

  function zoom(delta) {
    return Number.isFinite(delta) && update({ zoom: clamp(state.zoom + delta, .5, 3) });
  }

  function navigate(action) {
    switch (action) {
      case 'orbit-left': return orbit(-15, 0);
      case 'orbit-right': return orbit(15, 0);
      case 'orbit-up': return orbit(0, 15);
      case 'orbit-down': return orbit(0, -15);
      case 'zoom-in': return zoom(.25);
      case 'zoom-out': return zoom(-.25);
      case 'reset': return update(DEFAULT_STUDY_ORBIT);
      default: return false;
    }
  }

  return Object.freeze({
    get state() { return state; },
    search: (query) => searchStructures(catalog, query),
    select, isolate, orbit, zoom, navigate, visibleStructures,
    handleKey: (key) => navigate(KEY_ACTIONS.get(key)),
    setOpacity: (value) => Number.isFinite(value) && update({ opacity: clamp(value, 0, 1) }),
    frame,
  });
}

export function studyElement(doc, tag, text = null, className = '') {
  const node = doc.createElement(tag);
  if (text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function studyButton(doc, text, onClick, className = '') {
  const node = studyElement(doc, 'button', text, className);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

// Read-only attribution from the admitted release. Addresses are copyable
// text, not fetches, embeds, or links that a browser might prefetch.
export function studyAttribution(doc, label, { license, sources }) {
  const details = studyElement(doc, 'details', null, 'dev-study__credits');
  const list = studyElement(doc, 'ul');
  const terms = ({ id, notice, termsUrl }) => `${id}. ${notice}${termsUrl ? ` Terms: ${termsUrl}` : ''}`;
  for (const source of sources) {
    const citation = `${source.title} — ${source.section}. Credit: ${source.credit}.`;
    list.append(studyElement(doc, 'li', `${citation}${source.url ? ` Source: ${source.url}` : ''}`
      + (source.license === license ? '' : ` Source license: ${terms(source.license)}`)));
  }
  details.append(studyElement(doc, 'summary', label), list, studyElement(doc, 'p', `Item license: ${terms(license)}`));
  return details;
}

const ns = 'http://www.w3.org/2000/svg';
function svgElement(doc, tag, attributes) {
  const node = doc.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

export function createStudyScene(doc, label) {
  try {
    const scene = svgElement(doc, 'svg', {
      class: 'dev-study__scene', role: 'img', 'aria-label': label,
      viewBox: `0 0 ${SCHEMATIC_SIZE.width} ${SCHEMATIC_SIZE.height}`,
    });
    const SVG = doc.defaultView?.SVGSVGElement;
    if (typeof doc.defaultView?.getComputedStyle === 'function'
      && (typeof SVG !== 'function' || !(scene instanceof SVG) || typeof scene.createSVGPoint !== 'function')) return null;
    return scene;
  } catch {
    return null;
  }
}

export function paintStudyScene(scene, { items, focusOverlay = false }) {
  try {
    drawStudyScene(scene, items, focusOverlay);
    return true;
  } catch { return false; }
}

function drawStudyScene(scene, items, focusOverlay) {
  const doc = scene.ownerDocument;
  const draw = (shape) => {
    if (shape.kind === 'link') {
      const [[x1, y1], [x2, y2]] = shape.points;
      return svgElement(doc, 'line', { class: 'dev-study__link', opacity: shape.opacity,
        x1: svgNumber(x1), y1: svgNumber(y1), x2: svgNumber(x2), y2: svgNumber(y2) });
    }
    const group = svgElement(doc, 'g', { opacity: shape.opacity });
    if (focusOverlay && shape.marked) group.setAttribute('class', 'dev-study__cue-target');
    for (const { points, fill } of shape.faces) {
      group.append(svgElement(doc, 'polygon', { class: 'dev-study__facet', fill,
        points: points.map((xy) => xy.map(svgNumber).join(',')).join(' ') }));
    }
    if (shape.outline) {
      const [left, top, right, bottom] = shape.outline;
      group.append(svgElement(doc, 'rect', { class: 'dev-study__mark', fill: 'none', rx: 3,
        x: svgNumber(left), y: svgNumber(top), width: svgNumber(right - left), height: svgNumber(bottom - top) }));
    } else if (shape.marked) {
      group.append(svgElement(doc, 'circle', { class: 'dev-study__mark', fill: 'none',
        cx: svgNumber(shape.center[0]), cy: svgNumber(shape.center[1]), r: svgNumber(shape.radius) }));
    }
    return group;
  };
  if (!focusOverlay) {
    scene.replaceChildren(...items.map(draw));
    return;
  }
  // Composite context once at a bounded opacity. Paint the actual target and
  // its ring in front, so depth-sorted distractors cannot bury either cue.
  const context = svgElement(doc, 'g', { opacity: .4 });
  const layers = [context];
  for (const shape of items) {
    if (shape.marked) layers.push(draw(shape));
    else context.append(draw(shape));
  }
  scene.replaceChildren(...layers);
}

const NAVIGATION = [
  ['orbit-left', 'Orbit left'], ['orbit-right', 'Orbit right'], ['orbit-up', 'Orbit up'], ['orbit-down', 'Orbit down'],
  ['zoom-in', 'Zoom in'], ['zoom-out', 'Zoom out'], ['reset', 'Reset view'],
];

function bindOrbit(scene, act, view) {
  scene.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (act(() => view.handleKey(event.key))) event.preventDefault();
  });
  let drag = null;
  scene.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    try { scene.setPointerCapture(event.pointerId); } catch { return; }
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  scene.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    act(() => view.orbit(dx * .45, -dy * .45));
  });
  const endDrag = (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    drag = null;
    if (scene.hasPointerCapture(event.pointerId)) scene.releasePointerCapture(event.pointerId);
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) scene.addEventListener(event, endDrag);
}

export function createStudyExplorer(doc, prefix, content = null) {
  const catalog = content?.catalog ?? DEVELOPMENT_CATALOG;
  const records = new Map(catalog.map((record) => [record.id, record]));
  const layerModes = layersFor(catalog);
  const view = createStudyView(catalog, content?.project ?? projectDevelopmentSchematic, layerModes, Boolean(content));
  const root = studyElement(doc, 'div', null, 'dev-study__atlas');
  const layout = studyElement(doc, 'div', null, 'dev-study__layout');
  const viewport = studyElement(doc, 'div', null, 'dev-study__viewport');
  let scene = createStudyScene(doc, content ? `Interactive 3D schematic: ${content.title}`
    : 'Interactive 3D schematic of the fictional branching model');
  const readout = studyElement(doc, 'p', null, 'dev-study__viewpoint dev-study__muted');
  if (scene) {
    const figure = studyElement(doc, 'figure', null, 'dev-study__figure');
    scene.setAttribute('class', 'dev-study__scene dev-study__orbit');
    scene.setAttribute('tabindex', '0');
    const controls = 'Drag to orbit or use the view buttons. With the scene focused: arrow keys orbit, + and − zoom, Home resets the viewpoint.';
    const help = studyElement(doc, 'figcaption', content ? `${controls} Select a structure for its credits. Route credits are in the text map.`
      : controls, 'dev-study__muted');
    help.id = `${prefix}-orbit-help`;
    scene.setAttribute('aria-describedby', help.id);
    figure.append(scene, help);

    const nav = studyElement(doc, 'fieldset', null, 'dev-study__nav');
    const directions = studyElement(doc, 'div', null, 'dev-study__buttons');
    nav.append(studyElement(doc, 'legend', 'View controls'), directions, readout);
    for (const [command, label] of NAVIGATION) {
      directions.append(studyButton(doc, label, () => act(() => view.navigate(command))));
    }
    viewport.append(figure, nav);
    bindOrbit(scene, act, view);
  } else {
    showTextFallback();
  }

  const explorer = studyElement(doc, 'section', null, 'dev-study__explorer');
  const explorerHeading = studyElement(doc, 'h3', 'Structure explorer');
  explorerHeading.id = `${prefix}-explorer`;
  explorer.setAttribute('aria-labelledby', explorerHeading.id);
  const searchLabel = studyElement(doc, 'label', 'Search structures', 'dev-study__field');
  const search = studyElement(doc, 'input');
  search.type = 'search';
  search.maxLength = 256;
  search.autocomplete = 'off';
  searchLabel.append(search);
  const matches = studyElement(doc, 'p', null, 'dev-study__muted');
  matches.setAttribute('role', 'status');
  const list = studyElement(doc, 'ul', null, 'dev-study__structures');
  list.setAttribute('role', 'list'); // Keep list semantics when list markers are suppressed.
  const choices = catalog.map(({ id, name }) => {
    const item = studyElement(doc, 'li');
    const option = studyButton(doc, name, () => act(() => view.select(id), true));
    item.append(option);
    list.append(item);
    return { id, item, option };
  });
  search.addEventListener('input', filterList);

  const isolationLabel = studyElement(doc, 'label', 'Isolate structure or layer', 'dev-study__field');
  const isolation = studyElement(doc, 'select');
  function addOption(value, label) {
    const node = studyElement(doc, 'option', label);
    node.value = value;
    isolation.append(node);
    return node;
  }
  addOption('all', 'All structures');
  const isolateSelected = addOption('selection', 'Selected structure');
  for (const [mode, layer] of layerModes) addOption(mode, layer);
  isolationLabel.append(isolation);
  isolation.addEventListener('change', () => act(() => view.isolate(isolation.value), true));

  const opacityLabel = studyElement(doc, 'label', 'Scene opacity', 'dev-study__field');
  const opacity = studyElement(doc, 'input');
  opacity.type = 'range';
  opacity.min = '0';
  opacity.max = '100';
  opacity.step = '5';
  opacityLabel.append(opacity);
  const visibility = studyElement(doc, 'p', null, 'dev-study__muted');
  visibility.setAttribute('role', 'status');
  opacity.addEventListener('input', () => act(() => view.setOpacity(Number(opacity.value) / 100), true));
  isolationLabel.hidden = opacityLabel.hidden = !scene;
  const detailName = studyElement(doc, 'h4', 'No structure selected');
  const detailDescription = studyElement(doc, 'p', 'Choose a structure to read about its shape and role in this model.');
  const detailRole = studyElement(doc, 'p');
  const detailNote = studyElement(doc, 'p');
  const descriptionCredit = studyElement(doc, 'div');
  const geometryCredit = studyElement(doc, 'div');
  detailNote.hidden = descriptionCredit.hidden = geometryCredit.hidden = true;
  let displayedRecord = null;
  const detail = studyElement(doc, 'div', null, 'dev-study__detail');
  detail.append(detailName, detailDescription, detailRole, detailNote, descriptionCredit, geometryCredit);
  explorer.append(explorerHeading, searchLabel, matches, list, isolationLabel, opacityLabel, visibility, detail);
  layout.append(viewport, explorer);

  const textMap = studyElement(doc, 'details', null, 'dev-study__text-map');
  const routeList = studyElement(doc, 'ul');
  for (const route of content?.routes ?? DEVELOPMENT_ROUTES) {
    const label = content ? route.label : route.id === 'fixture-west-route' ? 'West route' : 'East route';
    const path = route.pathIds.map((id) => records.get(id).name).join(' → ');
    const routeItem = studyElement(doc, 'li', `${label}: ${path}.${content ? ` ${route.limitation}` : ''}`);
    if (content) routeItem.append(studyAttribution(doc, 'Route sources and license', route.attribution));
    routeList.append(routeItem);
  }
  textMap.append(studyElement(doc, 'summary', 'Text map and routes'), studyElement(doc, 'p',
    content ? 'Routes are conceptual. Station order does not describe measured anatomy or an individual pathway.'
      : 'Both fictional routes share a centerline and split at the lower hub. West and east refer to left and right in the front view, not clinical directions.'), routeList);
  root.append(layout, textMap);

  function showTextFallback() {
    viewport.replaceChildren(studyElement(doc, 'p',
      '3D scene unavailable. This browser could not render it. Use structure search and the Text map and routes below.'),
      studyButton(doc, 'Go to structure search', () => search.focus()));
  }

  function filterList() {
    const found = new Set(view.search(search.value).map(({ id }) => id));
    for (const { id, item } of choices) item.hidden = !found.has(id);
    list.hidden = found.size === 0;
    matches.textContent = found.size === 0 ? 'No matching structures.' : `${found.size} structure${found.size === 1 ? '' : 's'} found.`;
  }

  function syncSelection() {
    const { selectedId, opacity: ratio, isolation: mode } = view.state;
    const record = records.get(selectedId) ?? null;
    for (const { id, option } of choices) option.setAttribute('aria-pressed', String(id === selectedId));
    const percent = `${Math.round(ratio * 100)}%`;
    opacity.value = String(Math.round(ratio * 100));
    opacity.setAttribute('aria-valuetext', percent);
    isolateSelected.disabled = !record;
    isolation.value = mode;
    const isolationText = mode === 'selection' ? record.name : layerModes.get(mode);
    const textOnly = content && record?.meshId === null ? ' This entry is text only; read its description below.' : '';
    const selection = record ? `Selected: ${record.name}.${textOnly}` : 'No structure selected.';
    const summary = scene
      ? `${selection} ${isolationText ? `Isolated: ${isolationText}.` : 'Showing all structures.'} Scene opacity ${percent}.`
      : selection;
    if (visibility.textContent !== summary) visibility.textContent = summary;
    if (displayedRecord !== record) {
      displayedRecord = record;
      detailName.textContent = record?.name ?? 'No structure selected';
      detailDescription.textContent = record ? `${record.region} · ${record.system}. ${record.description}` : '';
      detailRole.textContent = record?.function ?? '';
      if (content) {
        detailNote.textContent = record?.clinicalNote ? `Learning note: ${record.clinicalNote}` : '';
        detailNote.hidden = !detailNote.textContent;
        const credits = record && content.structureAttribution(record.id);
        descriptionCredit.replaceChildren(...(credits ? [studyAttribution(doc, 'Description sources and license', credits.description)] : []));
        geometryCredit.replaceChildren(...(credits?.geometry ? [studyAttribution(doc, 'Geometry sources and license', credits.geometry)] : []));
        descriptionCredit.hidden = !credits;
      }
    }
    geometryCredit.hidden = !content || !scene || !record?.meshId || ratio === 0 || !view.visibleStructures().includes(record);
  }

  function render() {
    if (!scene) return;
    if (!paintStudyScene(scene, view.frame())) {
      const refocus = viewport.contains(doc.activeElement);
      scene = null;
      isolationLabel.hidden = opacityLabel.hidden = true;
      showTextFallback();
      syncSelection();
      if (refocus) search.focus();
      return;
    }
    const { yaw, pitch, zoom } = view.state;
    readout.textContent = `Turn ${Math.round(yaw)}° · Tilt ${Math.round(pitch)}° · Zoom ${Math.round(zoom * 100)}%`;
  }

  function act(action, selectionChanged = false) {
    const before = view.state;
    if (!action()) return false;
    if (before !== view.state) {
      render();
      if (selectionChanged) syncSelection();
    }
    return true;
  }

  filterList();
  syncSelection();
  render();
  return root;
}

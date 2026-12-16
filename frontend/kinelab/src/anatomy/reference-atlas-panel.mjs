import { createReferenceAtlasScene, readReferenceRegion } from './reference-atlas-scene.mjs';

let nextId = 0;
const KEY_ACTIONS = new Map([['ArrowLeft', 'left'], ['ArrowRight', 'right'], ['ArrowUp', 'up'],
  ['ArrowDown', 'down'], ['+', 'zoom-in'], ['=', 'zoom-in'], ['-', 'zoom-out'], ['Home', 'reset']]);
const text = (doc, tag, value, className = '') => {
  const node = doc.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
};
const title = value => value[0].toUpperCase() + value.slice(1);
function safeLink(doc, label, value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Unsupported source address');
    const link = text(doc, 'a', label);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch { return text(doc, 'span', label); }
}

/** Mount only after Study owns its camera-free lease and the release is admitted. */
export function mountReferenceAtlasPanel({ host, release, signal, origin, fetch, createThree,
  createScene = createReferenceAtlasScene, initialSelection } = {}) {
  const doc = host?.ownerDocument;
  if (!doc?.createElement || !host?.append || signal?.aborted || !Array.isArray(release?.regions) ||
      !release.regions.length || release.regions.length > 16) return null;
  const regions = release.regions.map(readReferenceRegion);
  if (regions.includes(null) || new Set(regions.map(row => row.id)).size !== regions.length) return null;
  const win = doc.defaultView;
  const prefix = `kinelab-reference-${++nextId}`;
  const listeners = [];
  const structureListeners = [];
  const root = text(doc, 'section', null, 'reference-atlas');
  root.setAttribute('aria-labelledby', `${prefix}-title`);
  const heading = text(doc, 'h3', 'Explore the anatomy', 'reference-atlas__heading');
  heading.id = `${prefix}-title`;
  const notice = text(doc, 'p', release.source?.notice ||
    'Generic anatomical reference. This model does not show your internal anatomy or measure muscle activity.', 'reference-atlas__notice');
  const toolbar = text(doc, 'div', null, 'reference-atlas__toolbar');
  const jointSelect = selectField('Joint', 'joint', [...new Set(regions.map(row => row.jointId))].map(id => [id, title(id)]));
  const sideSelect = selectField('Side', 'side', ['left', 'right'].map(id => [id, title(id)]));
  toolbar.append(jointSelect.field, sideSelect.field);
  const viewport = text(doc, 'div', null, 'reference-atlas__viewport');
  const canvas = text(doc, 'canvas', null, 'reference-atlas__canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-describedby', `${prefix}-instructions ${prefix}-status`);
  const fallback = text(doc, 'p', 'The 3D view is unavailable. You can still read structure names, movement context and sources below.', 'reference-atlas__fallback');
  fallback.hidden = true;
  const statusNode = text(doc, 'p', 'Preparing anatomical reference…', 'reference-atlas__status');
  statusNode.id = `${prefix}-status`;
  statusNode.setAttribute('role', 'status');
  statusNode.setAttribute('aria-live', 'polite');
  viewport.append(canvas, fallback);
  const instructions = text(doc, 'p', 'Drag to rotate. On the model, use arrow keys to rotate, + or − to zoom, and Home to reset.', 'reference-atlas__instructions');
  instructions.id = `${prefix}-instructions`;
  const controls = text(doc, 'div', null, 'reference-atlas__controls');
  const controlButtons = [
    ['Rotate left', 'left'], ['Rotate right', 'right'], ['Tilt up', 'up'], ['Tilt down', 'down'],
    ['Zoom in', 'zoom-in'], ['Zoom out', 'zoom-out'], ['Reset view', 'reset'],
  ].map(([label, action]) => button(label, () => scene?.navigate(action)));
  controls.append(...controlButtons);
  const layers = text(doc, 'fieldset', null, 'reference-atlas__layers');
  layers.append(text(doc, 'legend', 'Show structures'));
  const bones = checkbox('Bones', true), muscles = checkbox('Muscles', false);
  layers.append(bones.label, muscles.label);
  const content = text(doc, 'div', null, 'reference-atlas__content');
  const structureList = text(doc, 'div', null, 'reference-atlas__structures');
  structureList.setAttribute('aria-label', 'Structures in this reference');
  const details = text(doc, 'div', null, 'reference-atlas__details');
  const selectedName = text(doc, 'h4', 'Select a structure');
  const selectedDescription = text(doc, 'p', 'Choose a name to read its reference description.');
  const selectedSource = text(doc, 'p', null, 'reference-atlas__structure-source');
  const isolate = button('Show only selected', () => {
    isolated = !isolated;
    scene?.isolateSelected(isolated);
    updateIsolation();
  });
  isolate.setAttribute('aria-pressed', 'false');
  details.append(selectedName, selectedDescription, selectedSource, isolate);
  content.append(structureList, details);
  const sources = text(doc, 'details', null, 'reference-atlas__sources');
  sources.append(text(doc, 'summary', 'Sources, licence and limitations'),
    text(doc, 'p', release.source?.attribution || 'Source attribution is listed in the admitted release.'),
    safeLink(doc, release.source?.title || 'Original anatomical dataset', release.source?.url),
    text(doc, 'span', ' · '), safeLink(doc, 'Reuse licence', release.source?.licenseUrl),
    text(doc, 'p', 'Source-derived educational reference. No patient-specific anatomical registration or clinical validation is claimed.'));
  root.append(heading, notice, toolbar, viewport, statusNode, instructions, controls, layers, content, sources);
  host.append(root);

  let stopped = false, sequence = 0, scene = null, loading = null, current = null, selectedId = null, isolated = false;
  let status = 'loading', pointer = null, resizeObserver = null;
  const options = { manifest: release.manifest, reviewedAssets: release.reviewedAssets,
    origin: origin ?? win?.location?.origin ?? globalThis.location?.origin,
    fetch: fetch ?? (typeof win?.fetch === 'function' ? win.fetch.bind(win) : globalThis.fetch?.bind(globalThis)),
    ...(createThree ? { createThree } : {}) };

  const initial = match(initialSelection) ?? regions[0];
  jointSelect.select.value = initial.jointId;
  sideSelect.select.value = initial.side;
  on(jointSelect.select, 'change', () => { void select({ region: jointSelect.select.value, side: sideSelect.select.value }); });
  on(sideSelect.select, 'change', () => { void select({ region: jointSelect.select.value, side: sideSelect.select.value }); });
  on(bones.input, 'change', changeLayers);
  on(muscles.input, 'change', changeLayers);
  on(canvas, 'keydown', event => {
    const action = KEY_ACTIONS.get(event.key);
    if (action && scene?.navigate(action)) event.preventDefault();
  });
  on(canvas, 'wheel', event => {
    if (doc.activeElement !== canvas || !scene || !Number.isFinite(event.deltaY) || event.deltaY === 0) return;
    if (scene.navigate(event.deltaY < 0 ? 'zoom-in' : 'zoom-out')) event.preventDefault();
  }, { passive: false });
  on(canvas, 'pointerdown', event => {
    if (!scene || pointer || (event.button != null && event.button !== 0)) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.focus();
    try { canvas.setPointerCapture?.(event.pointerId); } catch { pointer = null; }
  });
  on(canvas, 'pointermove', event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    if (Number.isFinite(dx) && Number.isFinite(dy)) scene?.orbit(Math.max(-120, Math.min(120, dx)) * .5, Math.max(-120, Math.min(120, dy)) * .5);
  });
  on(canvas, 'pointerup', releasePointer);
  on(canvas, 'pointercancel', releasePointer);
  on(canvas, 'lostpointercapture', () => { pointer = null; });
  on(signal, 'abort', dispose, { once: true });
  on(win, 'resize', resize);
  const Observer = win?.ResizeObserver ?? globalThis.ResizeObserver;
  if (typeof Observer === 'function') {
    resizeObserver = new Observer(resize);
    resizeObserver.observe(viewport);
  }

  const ready = select({ id: initial.id });
  return Object.freeze({ ready, select, resize, dispose, get status() { return stopped ? 'disposed' : status; } });

  function on(node, event, callback, options) {
    if (!node?.addEventListener) return;
    node.addEventListener(event, callback, options);
    listeners.push(() => node.removeEventListener(event, callback, options));
  }

  function button(label, callback) {
    const node = text(doc, 'button', label, 'reference-atlas__button');
    node.type = 'button';
    on(node, 'click', callback);
    return node;
  }

  function selectField(label, id, choices) {
    const field = text(doc, 'label', null, 'reference-atlas__field');
    const select = text(doc, 'select');
    const name = text(doc, 'span', label);
    select.id = `${prefix}-${id}`;
    name.id = `${select.id}-label`;
    field.setAttribute('for', select.id);
    select.setAttribute('aria-labelledby', name.id);
    field.append(name, select);
    for (const [value, name] of choices) {
      const option = text(doc, 'option', name);
      option.value = value; select.append(option);
    }
    return { field, select };
  }

  function checkbox(label, checked) {
    const node = text(doc, 'label');
    const input = text(doc, 'input');
    input.type = 'checkbox'; input.checked = checked;
    node.append(input, text(doc, 'span', label));
    return { label: node, input };
  }

  function match(selection) {
    if (!selection) return null;
    return regions.find(row => selection.id === row.id ||
      ((selection.region === row.id || selection.region === row.jointId) && (!selection.side || selection.side === row.side))) ?? null;
  }

  function setStatus(next) {
    if (stopped) return;
    status = next;
    const label = current?.label ?? 'Anatomical reference';
    statusNode.textContent = next === 'ready' ? `${label}. Generic reference, camera paused.`
      : next === 'loading' ? `Loading ${label.toLowerCase()}…`
      : next === 'context-lost' ? 'The 3D view paused after a graphics interruption. Text and controls remain available.'
      : 'The 3D view could not be loaded. Structure descriptions and sources remain available.';
    fallback.hidden = !['failed', 'context-lost'].includes(next);
    canvas.hidden = ['failed', 'context-lost'].includes(next);
    for (const node of controlButtons) node.disabled = next !== 'ready';
    isolate.disabled = next !== 'ready';
  }

  async function select(selection) {
    const region = match(selection);
    if (!region || stopped) return false;
    const turn = ++sequence;
    loading?.abort();
    scene?.dispose(); scene = null;
    releasePointer();
    current = region; selectedId = region.structures.find(row => row.kind === 'bone')?.id ?? region.structures[0].id;
    isolated = false;
    jointSelect.select.value = region.jointId; sideSelect.select.value = region.side;
    canvas.setAttribute('aria-label', `${region.label}, generic 3D anatomical reference`);
    bones.input.checked = true; muscles.input.checked = false;
    muscles.input.disabled = !region.structures.some(row => row.kind === 'muscle');
    renderStructures(); showStructure(selectedId); updateIsolation();
    setStatus('loading');
    loading = new AbortController();
    const pending = loading;
    let acquired;
    try {
      acquired = await createScene({ ...options, canvas, region, signal: pending.signal,
        onStatus(next) { if (!stopped && turn === sequence && next !== 'disposed') setStatus(next); } });
    } catch { acquired = null; }
    if (stopped || turn !== sequence || pending.signal.aborted) { acquired?.dispose(); return false; }
    loading = null;
    scene = acquired;
    if (!scene) { setStatus('failed'); return false; }
    scene.selectStructure(selectedId);
    scene.setLayers({ bones: true, muscles: false });
    setStatus('ready'); resize();
    return true;
  }

  function renderStructures() {
    for (const remove of structureListeners.splice(0)) remove();
    structureList.replaceChildren();
    const turn = sequence;
    for (const row of current.structures) {
      const node = text(doc, 'button', row.label, 'reference-atlas__button');
      node.type = 'button';
      const choose = () => {
        if (stopped || turn !== sequence || !current.structures.some(item => item.id === row.id)) return;
        selectedId = row.id;
        if (!isolated && !(row.kind === 'bone' ? bones.input.checked : muscles.input.checked)) {
          (row.kind === 'bone' ? bones.input : muscles.input).checked = true;
          scene?.setLayers({ bones: bones.input.checked, muscles: muscles.input.checked });
        }
        scene?.selectStructure(selectedId);
        showStructure(selectedId);
        if (status === 'ready') setStatus('ready');
      };
      node.addEventListener('click', choose);
      structureListeners.push(() => node.removeEventListener('click', choose));
      node.setAttribute('data-structure-id', row.id);
      node.setAttribute('aria-pressed', row.id === selectedId ? 'true' : 'false');
      structureList.append(node);
    }
  }

  function showStructure(id) {
    const row = current?.structures.find(item => item.id === id);
    if (!row) return;
    selectedName.textContent = row.label;
    selectedDescription.textContent = row.description || `${title(row.kind)} shown in the original anatomical dataset. Its position is a generic reference, not a measurement of your body.`;
    selectedSource.replaceChildren(safeLink(doc, 'Structure source', row.sourceUrl || release.source?.url));
    for (const node of structureList.children) node.setAttribute('aria-pressed', node.getAttribute('data-structure-id') === id ? 'true' : 'false');
    updateIsolation();
  }

  function updateIsolation() {
    isolate.textContent = isolated ? 'Show selected layers' : 'Show only selected';
    isolate.setAttribute('aria-pressed', String(isolated));
  }

  function changeLayers() {
    isolated = false; updateIsolation();
    scene?.setLayers({ bones: bones.input.checked, muscles: muscles.input.checked });
    if (status === 'ready') {
      if (!bones.input.checked && !muscles.input.checked) statusNode.textContent = 'Choose Bones or Muscles to show the reference.';
      else setStatus('ready');
    }
  }

  function resize() {
    if (stopped || !scene) return false;
    const rect = viewport.getBoundingClientRect?.();
    const width = Math.min(1600, rect?.width || viewport.clientWidth || 640);
    const height = Math.min(1200, rect?.height || viewport.clientHeight || 420);
    return scene.resize({ width, height, dpr: Math.min(1.5, win?.devicePixelRatio || 1) });
  }

  function releasePointer(event) {
    if (!pointer || (event && event.pointerId !== pointer.id)) return;
    try { canvas.releasePointerCapture?.(pointer.id); } catch { /* Capture may already have ended. */ }
    pointer = null;
  }

  function dispose() {
    if (stopped) return;
    stopped = true; sequence++;
    releasePointer();
    loading?.abort(); loading = null;
    scene?.dispose(); scene = null;
    resizeObserver?.disconnect(); resizeObserver = null;
    for (const remove of structureListeners.splice(0)) remove();
    for (const remove of listeners.splice(0)) remove();
    root.remove();
  }
}

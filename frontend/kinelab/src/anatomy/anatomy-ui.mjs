import { renderReferenceLabels } from './labels.mjs';

const MODES = [['motion', 'Motion'], ['anatomy', 'Anatomy'], ['study', 'Study']];
const LAYERS = [['skull', 'Skull'], ['jaw', 'Jaw'], ['brain', 'Brain'],
  ['facialMuscles', 'Facial muscles'], ['eyes', 'Eyes'], ['hands', 'Hands']];
const REVEAL = [['xray', 'X-ray'], ['solid', 'Solid'], ['split', 'Split']];
const LENS = [['off', 'Off'], ['manual', 'Manual'], ['fingertip', 'Fingertip']];
const RANGE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const STATUS = {
  idle: 'Anatomy reference is idle.',
  loading: 'Loading anatomy reference…',
  ready: 'Anatomy reference is ready.',
  'tracking-lost': 'Tracking lost.',
  unavailable: 'Anatomy reference is unavailable.',
  error: 'Could not load anatomy reference.',
};

const FALLBACK_STATUS = {
  split: 'Split is unavailable; showing Solid instead.',
  lens: 'Manual lens is unavailable; showing Solid instead.',
};

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (record, key) => isRecord(record) ? Object.getOwnPropertyDescriptor(record, key)?.value : undefined;
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const center = value => {
  const x = own(value, 'x');
  const y = own(value, 'y');
  return unit(x) && unit(y) ? { x, y } : null;
};
const flags = value => Object.fromEntries(LAYERS.map(([id]) => [id, own(value, id) === true]));
const choice = (choices, value) => choices.some(([id]) => id === value);
const retryable = status => status === 'unavailable' || status === 'error';
const labelsLost = status => retryable(status) || status === 'tracking-lost';
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

function normalize(view) {
  const opacity = own(view, 'opacity');
  const split = own(view, 'split');
  const status = own(view, 'status');
  const revealMode = own(view, 'revealMode');
  const lensMode = own(view, 'lensMode');
  const fallback = own(view, 'revealFallback');
  return {
    revealFallback: typeof fallback === 'string' && Object.hasOwn(FALLBACK_STATUS, fallback)
      ? FALLBACK_STATUS[fallback] : undefined,
    enabled: own(view, 'enabled') === true,
    mode: own(view, 'mode') === 'anatomy' ? 'anatomy' : 'motion',
    status: typeof status === 'string' && Object.hasOwn(STATUS, status) ? status : 'idle',
    layers: flags(own(view, 'layers')),
    availableLayers: flags(own(view, 'availableLayers')),
    opacity: unit(opacity) ? opacity : .5,
    split: unit(split) ? split : .5,
    revealMode: choice(REVEAL, revealMode) ? revealMode : 'xray',
    lensMode: choice(LENS, lensMode) ? lensMode : 'off',
    manualCenter: center(own(view, 'manualCenter')),
    appearanceAvailable: own(view, 'appearanceAvailable') !== false,
    opacityAvailable: own(view, 'opacityAvailable') !== false,
    revealAvailable: own(view, 'revealAvailable') !== false,
    splitAvailable: own(view, 'splitAvailable') !== false,
    manualAvailable: own(view, 'manualAvailable') !== false,
    statusDetail: typeof own(view, 'statusDetail') === 'string' ? own(view, 'statusDetail') : '',
    fitResetAvailable: own(view, 'fitResetAvailable') !== false,
    fingertipAvailable: own(view, 'fingertipAvailable') !== false,
  };
}

// Only a namespace counter, not a registry of hosts or UI state. Names also
// stay distinct when controls are built detached and inserted into one document.
let nextNamespace = 0;
function namespace(host, doc) {
  const tree = host.getRootNode();
  let prefix, selector;
  do {
    prefix = `anatomy-ui-${++nextNamespace}-`;
    selector = `[id^="${prefix}"], [name="${prefix}mode"]`;
  } while (doc.querySelector(selector) || (tree !== doc && tree.querySelector?.(selector)));
  return prefix;
}

/** Mount an opt-in, controlled surface. Actions request changes; only update accepts them. */
export function mountAnatomyControls(host, { onAction, compact = false, localOnly = false } = {}) {
  const doc = host.ownerDocument;
  const prefix = namespace(host, doc);
  let state;
  let destroyed = false;
  let awaitingLabels = false;
  const removeListeners = [];

  function element(tag, parent, text, part) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (part) node.className = `anatomy-ui__${part}`;
    if (parent) parent.append(node);
    return node;
  }

  function button(parent, name) {
    const node = element('button', parent, name);
    node.type = 'button';
    return node;
  }

  function group(parent, name) {
    const node = element('fieldset', parent);
    element('legend', node, name);
    return node;
  }

  function toggle(parent, type, name, value) {
    const row = element('div', parent, undefined, 'field');
    const label = element('label', row, undefined, 'choice');
    const input = element('input', label);
    input.type = type;
    input.value = value;
    if (type === 'radio') input.name = prefix + 'mode';
    element('span', label, name);
    return { row, input };
  }

  function describe(row, control, key, text) {
    const note = element('p', row, text, 'note');
    note.id = prefix + key + '-note';
    control.setAttribute('aria-describedby', note.id);
    return note;
  }

  function field(parent, tag, key, name) {
    const row = element('div', parent, undefined, 'field');
    const label = element('label', row, name);
    const input = element(tag, row);
    input.id = prefix + key;
    label.htmlFor = input.id;
    return { row, input };
  }

  function select(parent, key, name, choices) {
    const { row, input } = field(parent, 'select', key, name);
    for (const [value, label] of choices) element('option', input, label).value = value;
    return { row, input };
  }

  function range(parent, key, name) {
    const fieldNodes = field(parent, 'input', key, name);
    const { row, input } = fieldNodes;
    input.type = 'range';
    input.min = '0';
    input.max = '1';
    input.step = '.01';
    // The range exposes its value natively. The adjacent text is not a live region.
    return { ...fieldNodes, valueText: element('span', row, undefined, 'value') };
  }

  function showRange({ input, valueText }, number) {
    const requested = String(number);
    if (input.value !== requested) input.value = requested;
    setText(valueText, input.value);
  }

  const root = element('div');
  root.className = 'anatomy-ui';
  const enable = button(root, 'Enable anatomy controls');
  const enabled = element('div', root, undefined, 'stack');
  const display = group(enabled, 'Display mode');
  const modes = Object.fromEntries(MODES.map(([id, label]) => {
    const { row, input } = toggle(display, 'radio', label, id);
    if (id === 'study') {
      input.disabled = true;
      describe(row, input, id, 'Study is not available yet.');
    }
    return [id, input];
  }));
  const selected = element('p', enabled);
  element('p', enabled, `${localOnly ? 'Local only. ' : ''}Educational reference only. Not patient anatomy.`, 'note');
  const status = element('p', enabled);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const retry = button(enabled, 'Retry');
  const disable = button(enabled, 'Disable anatomy controls');

  const options = element('details', enabled);
  options.open = compact !== true;
  const summary = element('summary', options, 'Anatomy options');
  const body = element('div', options, undefined, 'options');
  const layerGroup = group(body, 'Layers');
  const layers = LAYERS.map(([id, label]) => {
    const { row, input } = toggle(layerGroup, 'checkbox', label, id);
    const reason = describe(row, input, id, `${label} is not available.`);
    return { id, input, reason };
  });
  const opacity = range(body, 'opacity', 'Opacity');
  const { row: revealRow, input: reveal } = select(body, 'reveal', 'Reveal mode', REVEAL);
  const splitOption = Array.from(reveal.children).find(option => option.value === 'split');
  const revealNote = localOnly && describe(revealRow, reveal, 'reveal', 'Reveal modes or Split are unavailable on this surface or while the lens is active.');
  const opacityNote = localOnly && describe(opacity.row, opacity.input, 'opacity', 'Opacity is not available on this surface or with the lens off.');
  const split = range(body, 'split', 'Split position');
  const splitNote = describe(split.row, split.input, 'split', 'Choose Split with the lens off to adjust the split position.');
  const { row: lensRow, input: lens } = select(body, 'lens', 'Lens mode', LENS);
  const fingertip = Array.from(lens.children).find(option => option.value === 'fingertip');
  const manualOption = Array.from(lens.children).find(option => option.value === 'manual');
  const fingertipNote = describe(lensRow, lens, 'fingertip', 'Fingertip tracking is unavailable. Use the manual lens when available.');
  const lensNote = localOnly && describe(lensRow, lens, 'lens', 'A qualified lens is not available on this surface.');
  const manual = group(body, 'Manual lens');
  const x = range(manual, 'manual-x', 'Manual lens horizontal');
  const y = range(manual, 'manual-y', 'Manual lens vertical');
  const manualNote = element('p', manual, undefined, 'note');
  const clear = button(manual, 'Clear manual lens');
  const reset = button(body, 'Reset visual fit');
  const resetNote = describe(body, reset, 'fit', 'Visual fit is not available.');
  const labels = element('div', enabled, undefined, 'labels');

  const anatomy = () => state.enabled && state.mode === 'anatomy';
  const canEditAppearance = () => anatomy() && state.appearanceAvailable;
  const canSetOpacity = () => canEditAppearance() && state.opacityAvailable;
  const canSetReveal = () => canEditAppearance() && state.revealAvailable;
  const canSetLens = () => canEditAppearance() && (state.manualAvailable || state.fingertipAvailable);
  const canSplit = () => canSetReveal() && state.splitAvailable && state.revealMode === 'split' && state.lensMode === 'off';
  const canEditCenter = () => canSetLens() && state.manualAvailable && state.lensMode !== 'off';
  const canRetry = () => state.enabled && retryable(state.status);

  function projectModes() {
    const mode = modeEdits.find(edit => edit.inFlight())?.mode ?? state.mode;
    for (const [id, input] of Object.entries(modes)) input.checked = id === mode;
  }

  function projectControls() {
    enable.hidden = state.enabled;
    enabled.hidden = !state.enabled;
    options.hidden = !anatomy();
    projectModes();
    setText(selected, state.mode === 'motion' ? 'Current display mode: Motion.' : 'Current display mode: Anatomy.');
    setText(status, (anatomy() && state.status === 'ready' && state.revealFallback) ||
      (state.enabled && state.statusDetail) || STATUS[state.enabled ? state.status : 'idle']);
    retry.hidden = !canRetry();
    for (const { id, input, reason, project } of layers) {
      input.disabled = !state.availableLayers[id];
      project();
      reason.hidden = !input.disabled;
      if (input.disabled) input.setAttribute('aria-describedby', reason.id);
      else input.removeAttribute('aria-describedby');
    }
    reveal.value = state.revealMode;
    lens.value = state.lensMode;
    opacity.input.disabled = !canSetOpacity();
    reveal.disabled = !canSetReveal();
    lens.disabled = !canSetLens();
    splitOption.disabled = !state.splitAvailable;
    manualOption.disabled = !state.manualAvailable;
    if (localOnly) {
      opacityNote.hidden = !opacity.input.disabled;
      revealNote.hidden = !reveal.disabled && !splitOption.disabled;
      lensNote.hidden = !lens.disabled;
      for (const [control, note] of [[reveal, revealNote], [opacity.input, opacityNote]]) {
        if (note.hidden) control.removeAttribute('aria-describedby');
        else control.setAttribute('aria-describedby', note.id);
      }
    }
    for (const [control, note, unavailable] of [[fingertip, fingertipNote, !state.fingertipAvailable],
      [reset, resetNote, !state.fitResetAvailable]]) {
      control.disabled = unavailable;
      note.hidden = !unavailable;
      const described = control === fingertip ? lens : reset;
      if (unavailable) described.setAttribute('aria-describedby', note.id);
      else described.removeAttribute('aria-describedby');
    }
    if (localOnly && lens.disabled) lens.setAttribute('aria-describedby', lensNote.id);
    const splitUsable = canSplit();
    split.input.disabled = !splitUsable;
    splitNote.hidden = splitUsable;
    if (splitUsable) split.input.removeAttribute('aria-describedby');
    else {
      if (localOnly) setText(splitNote, !state.splitAvailable ? 'Split is unavailable on this qualified surface.' :
        state.lensMode !== 'off' ? 'Turn the lens Off before choosing or adjusting Split.' :
          'Choose Split to adjust the split position.');
      split.input.setAttribute('aria-describedby', splitNote.id);
    }
    manual.hidden = !canEditCenter();
    clear.disabled = state.manualCenter === null;
    setText(manualNote, state.manualCenter ? 'Manual lens point is set.' : 'Manual lens point is not set.');
    for (const range of ranges) range.project();
  }

  function usable(control) {
    return control.isConnected && root.contains(control) && !control.matches(':disabled') &&
      !control.closest('[hidden], [inert]') && (options.open || !body.contains(control)) &&
      (control.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
  }

  function update(view) {
    if (destroyed) return;
    const tree = root.getRootNode();
    const previous = tree.activeElement;
    state = normalize(view);
    projectControls();
    if (state.enabled && labelsLost(state.status)) awaitingLabels = true;
    const showLabels = anatomy() && !labelsLost(state.status) && (!awaitingLabels || state.status === 'ready');
    const count = renderReferenceLabels(labels, showLabels ? own(view, 'labels') : undefined);
    if (count && state.status === 'ready') awaitingLabels = false;
    labels.hidden = count === 0;
    const current = tree.activeElement ?? doc.activeElement;
    const focusDisplaced = current === previous || !current || current === doc.body || current === doc.documentElement;
    if (previous && root.contains(previous) && focusDisplaced && !usable(previous)) {
      let recovery = !state.enabled ? enable : modes[state.mode];
      if (anatomy() && body.contains(previous)) {
        recovery = canRetry() && !state.appearanceAvailable ? retry : summary;
      }
      if (usable(recovery)) recovery.focus();
    }
  }

  function owned(node) {
    return !destroyed && root.parentNode === host && root.isConnected && root.contains(node);
  }

  function watch(node, type, receive, capture = false) {
    function current(event) { if (owned(node)) receive(event); }
    node.addEventListener(type, current, capture);
    removeListeners.push(() => node.removeEventListener(type, current, capture));
  }

  function listen(control, type, getAction, restore) {
    watch(control, type, event => {
      if (event.target !== control) return;
      const snapshot = state;
      try {
        const action = getAction(event.isTrusted && usable(control));
        if (action && typeof onAction === 'function') onAction(action);
      } finally {
        // Only this control (or its native radio group) was edited. Another
        // control may still be between native input/pre-activation and change.
        if (restore && snapshot === state && owned(control)) restore();
      }
    });
  }

  function restoreSyntheticInput(control, restore) {
    watch(control, 'input', event => {
      if (event.target === control && !event.isTrusted) restore();
    });
  }

  function trackToggle(control, committed, gate, actionFor, restore) {
    let origin, timer;
    const win = doc.defaultView;
    if (localOnly) removeListeners.push(() => win?.clearTimeout(timer));
    let rollbackQueued = false;
    const eligible = () => owned(control) && gate() && usable(control);
    function inFlight() {
      if (origin && (origin.click.defaultPrevented || !eligible() || committed() !== origin.before)) origin = undefined;
      return origin !== undefined;
    }
    function denyOrigin(event) {
      origin = undefined;
      event.preventDefault();
      if (rollbackQueued) return;
      rollbackQueued = true;
      // Native canceled activation may restore its pre-click DOM state after
      // dispatch. Reconcile then, but never rewrite a neighboring edit.
      queueMicrotask(() => {
        rollbackQueued = false;
        if (owned(control) && !inFlight()) restore();
      });
    }
    watch(control, 'click', event => {
      if (event.target !== control) return;
      if (!event.isTrusted) return denyOrigin(event);
      const before = committed();
      const next = control.checked;
      origin = eligible() && typeof next === 'boolean' && next !== before
        ? { click: event, before, next, inputSeen: false } : undefined;
      if (!origin) return;
      // Native input and change can follow a microtask checkpoint. Wait for
      // rendering, when an incomplete activation should no longer be projected.
      const pending = origin;
      const reconcile = () => {
        if (origin !== pending) return;
        origin = undefined;
        if (owned(control)) restore();
      };
      if (localOnly) {
        // Use a one-shot DOM task, not a rendering callback on this detached surface.
        win?.clearTimeout(timer);
        timer = win?.setTimeout(reconcile, 0);
      } else win?.requestAnimationFrame(reconcile);
    }, true);
    watch(control.parentElement, 'click', event => {
      if (event.target !== control && !event.isTrusted) denyOrigin(event);
    }, true);
    watch(control, 'input', event => {
      if (event.target !== control) return;
      if (event.isTrusted && inFlight() && !origin.inputSeen && control.checked === origin.next) {
        origin.inputSeen = true;
      } else {
        origin = undefined;
        restore();
      }
    });
    // A trusted input/change without this control's observed click can be a
    // script default action (e.g. the parent stopped the originating click).
    listen(control, 'change', allowed => {
      const confirmed = allowed && inFlight() && origin.inputSeen && control.checked === origin.next;
      origin = undefined;
      if (confirmed) return actionFor();
    }, restore);
    return inFlight;
  }

  function trackRange(range, committed, gate, actionFor) {
    const { input, valueText } = range;
    let pointer, key;
    const eligible = () => owned(input) && gate() && usable(input);
    function current() {
      for (const edit of [pointer, key]) {
        if (edit && !edit.blocked && (!eligible() || committed() !== edit.saved || edit.trigger?.defaultPrevented)) {
          edit.blocked = true;
        }
      }
      return key ?? pointer;
    }
    function project() {
      const edit = current();
      // At ancestor input capture the UA value can be newer than edit.preview;
      // pointerup also precedes the actual change. Don't write the pending thumb.
      if (edit && !edit.blocked) setText(valueText, input.value);
      else showRange(range, committed() ?? .5);
    }
    function restore() {
      const edit = current();
      const preview = edit && !edit.blocked ? edit.preview : undefined;
      showRange(range, preview ?? committed() ?? .5);
    }
    function cancel() {
      if (!pointer && !key) return;
      if (pointer) pointer.blocked = true;
      if (key) key.blocked = true;
      restore();
    }
    function native(type, receive) {
      watch(input, type, event => {
        if (event.target === input && event.isTrusted) receive(event);
      });
    }
    native('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || !eligible()) return;
      key = undefined;
      pointer = { id: event.pointerId, saved: committed(), blocked: false, released: false };
    });
    native('pointermove', event => {
      if (pointer && pointer.id === event.pointerId) key = undefined;
    });
    native('pointerup', event => {
      if (pointer && pointer.id === event.pointerId) {
        key = undefined;
        pointer.released = true;
      }
    });
    native('click', event => {
      if (pointer?.released && pointer.id === event.pointerId) {
        pointer = undefined;
        restore();
      }
    });
    native('pointercancel', event => { if (pointer && pointer.id === event.pointerId) cancel(); });
    native('lostpointercapture', event => { if (pointer && pointer.id === event.pointerId && !pointer.released) cancel(); });
    native('blur', cancel);
    native('keydown', event => {
      // A key owns only its own input/change. A canceled pointer stays canceled
      // even when a real key commits, or a no-op key produces neither event.
      if (RANGE_KEYS.has(event.key) && eligible()) key = { trigger: event, saved: committed(), blocked: false };
    });
    native('keyup', event => {
      if (key?.trigger.key === event.key) {
        key = undefined;
        restore();
      }
    });
    watch(input, 'input', event => {
      if (event.target !== input) return;
      const value = input.valueAsNumber;
      const edit = current();
      if (!event.isTrusted || !unit(value) || !eligible() || edit?.blocked) {
        restore();
        return;
      }
      if (edit) {
        if (key && pointer) pointer.blocked = true;
        edit.preview = value;
      }
      setText(valueText, input.value);
    });
    listen(input, 'change', allowed => {
      const value = input.valueAsNumber;
      const edit = current();
      if (!allowed || !gate() || !unit(value)) return;
      if (edit) {
        if (edit.blocked || edit.preview !== value) return;
        if (edit === key) key = undefined;
        else if (edit.released) pointer = undefined;
        else edit.blocked = true;
      }
      return actionFor(value);
    }, restore);
    return { project, cancel };
  }

  const modeEdits = Object.entries(modes).map(([mode, input]) => ({
    mode, inFlight: trackToggle(input, () => state.mode === mode, () => state.enabled && mode !== 'study',
      () => input.checked === true && input.value === mode && { type: 'mode', value: mode }, projectModes),
  }));
  for (const layer of layers) {
    const { id, input } = layer;
    const committed = () => state.layers[id];
    const restore = () => { input.checked = committed(); };
    const inFlight = trackToggle(input, committed, () => anatomy() && state.availableLayers[id],
      () => input.value === id && { type: 'layer', layer: id, enabled: input.checked }, restore);
    layer.project = () => { if (!inFlight()) restore(); };
  }
  for (const [node, choices, type, field] of [[reveal, REVEAL, 'reveal-mode', 'revealMode'], [lens, LENS, 'lens-mode', 'lensMode']]) {
    const restore = () => { node.value = state[field]; };
    restoreSyntheticInput(node, restore);
    listen(node, 'change', allowed => allowed && (node === reveal ? canSetReveal() : canSetLens()) &&
      choice(choices, node.value) && !Array.from(node.children).find(option => option.value === node.value)?.disabled &&
      { type, value: node.value }, restore);
  }
  const pointAction = (axis, number) => ({
    type: 'manual-center',
    // The native ranges snap to a .01 step. The untouched axis must not.
    value: { ...(state.manualCenter ?? { x: .5, y: .5 }), [axis]: number },
  });
  const ranges = [
    trackRange(opacity, () => state.opacity, canSetOpacity, value => ({ type: 'opacity', value })),
    trackRange(split, () => state.split, canSplit, value => ({ type: 'split', value })),
    trackRange(x, () => state.manualCenter?.x, canEditCenter, value => pointAction('x', value)),
    trackRange(y, () => state.manualCenter?.y, canEditCenter, value => pointAction('y', value)),
  ];
  watch(options, 'toggle', () => { if (!options.open) for (const range of ranges) range.cancel(); });
  listen(enable, 'click', allowed => allowed && !state.enabled && { type: 'enable' });
  listen(disable, 'click', allowed => allowed && state.enabled && { type: 'disable' });
  listen(retry, 'click', allowed => allowed && canRetry() && { type: 'retry' });
  listen(reset, 'click', allowed => allowed && anatomy() && state.fitResetAvailable && { type: 'reset-fit' });
  listen(clear, 'click', allowed => allowed && canEditCenter() && state.manualCenter !== null && { type: 'manual-center', value: null });

  update();
  host.append(root);

  return {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const remove of removeListeners.splice(0)) remove();
      root.remove();
    },
  };
}

const PACKS = [
  ['skull', 'skull'],
  ['jaw', 'jaw'],
  ['eyes', 'eyes'],
  ['brain', 'brain'],
  ['facialMuscles', 'facial_muscles'],
];
const HIDDEN = Object.freeze({ visible: false, matrix: null, layers: Object.freeze([]) });
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function ownData(record, key) {
  const field = Object.getOwnPropertyDescriptor(record, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function selectedLayers(anatomy) {
  if (!isRecord(anatomy)) return null;
  const prototype = Object.getPrototypeOf(anatomy);
  if (prototype !== Object.prototype && prototype !== null) return null;
  if (ownData(anatomy, 'enabled') !== true || ownData(anatomy, 'mode') !== 'motion') return null;
  const layers = ownData(anatomy, 'layers');
  return isRecord(layers) ? layers : null;
}

function headMatrix(head) {
  if (!isRecord(head) || ownData(head, 'visible') !== true) return null;
  const matrix = ownData(head, 'matrix');
  if (!Array.isArray(matrix) || Object.getPrototypeOf(matrix) !== Array.prototype ||
      matrix.length !== 16 || !Object.isFrozen(matrix)) return null;
  for (let i = 0; i < 16; i++) {
    const value = ownData(matrix, i);
    if (!Number.isFinite(value) || (i >= 12 && value !== (i === 15 ? 1 : 0))) return null;
  }
  return matrix;
}

/** Borrow five authored slots from a caller-owned loader. Frames are valid until the next layer change. */
export function createHeadLayers({ loader }) {
  const slots = PACKS.map(([key, id]) => ({ key, id, selected: false, attempt: null }));
  const releases = [];
  let disposed = false;
  let draining = false;

  async function load(slot, attempt) {
    try {
      const asset = await loader.loadPack(slot.id);
      if (slot.attempt === attempt) attempt.asset = asset;
    } catch {
      // Failure still consumes this selected interval.
    }
  }

  function drain() {
    if (draining) return;
    draining = true;
    try {
      for (;;) {
        // Release is keyed by ID. Drain all retirements before starting any replacement,
        // including demand added by a release hook for a later ID in this batch.
        if (releases.length) {
          const id = releases.shift();
          try { loader.release(id); } catch { /* Keep retiring siblings. */ }
          continue;
        }
        const slot = !disposed && slots.find(slot => slot.selected && slot.attempt === null);
        if (!slot) return;
        const attempt = { asset: null };
        slot.attempt = attempt;
        void load(slot, attempt);
      }
    } finally {
      draining = false;
    }
  }

  function select(layers) {
    // Apply the whole snapshot before calling a hook; reentrant syncs can retire
    // attempts immediately, but only the outer drain performs loader calls.
    for (const slot of slots) {
      slot.selected = layers !== null && ownData(layers, slot.key) === true;
      if (!slot.selected && slot.attempt !== null) {
        slot.attempt = null;
        releases.push(slot.id);
      }
    }
    drain();
  }

  function sync(anatomy) {
    if (!disposed) select(selectedLayers(anatomy));
  }

  function frame(head) {
    const matrix = disposed ? null : headMatrix(head);
    if (matrix === null) return HIDDEN;
    const layers = [];
    for (const { id, attempt } of slots) {
      if (attempt !== null && attempt.asset !== null) layers.push(Object.freeze({ id, asset: attempt.asset }));
    }
    return layers.length ? Object.freeze({ visible: true, matrix, layers: Object.freeze(layers) }) : HIDDEN;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    select(null);
  }

  return { sync, frame, dispose };
}

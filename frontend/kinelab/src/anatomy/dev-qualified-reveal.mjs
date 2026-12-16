import { createRevealMaterial } from './reveal-material.mjs';

const BORROWED = Symbol('decoded pack materials');
const MAX_NODES = 4096;
const MAX_MATERIALS = 64;
const VIEW_FIELDS = ['width', 'height', 'sourceWidth', 'sourceHeight', 'fit', 'mirrored'];

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function field(value, name) {
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (!descriptor) return undefined;
  if (!Object.hasOwn(descriptor, 'value')) throw new TypeError('Reveal accepts data properties only');
  return descriptor.value;
}

// The very same snapshot goes to the qualified renderer and the reveal projection.
export function snapshotRevealViewport(input) {
  try {
    if (!record(input)) return null;
    const { width, height, sourceWidth = width, sourceHeight = height, dpr = 1,
      fit = 'contain', mirrored = false } = input;
    return { width, height, sourceWidth, sourceHeight, dpr, fit, mirrored };
  } catch { return null; }
}

function requestData(input) {
  if (!record(input)) return null;
  const token = field(input, 'mode');
  const mode = token === undefined || ['solid', 'xray', 'whole', 'split', 'lens'].includes(token) ? token : null;
  const number = (object, key) => {
    const value = field(object, key);
    return value === undefined || typeof value === 'number' ? value : null;
  };
  const next = { mode, opacity: number(input, 'opacity') };
  if (mode !== 'split' && mode !== 'lens') return next;
  next.shaderProof = field(input, 'shaderProof');
  if (mode === 'split') next.split = number(input, 'split');
  else {
    const lens = field(input, 'lens');
    if (record(lens)) next.lens = { x: number(lens, 'x'), y: number(lens, 'y'), radius: number(lens, 'radius') };
  }
  return next;
}

function materialSlots(roots, three, material) {
  const stack = [...roots];
  const seen = new Set();
  const slots = [];
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node) || seen.size === MAX_NODES) return null;
    seen.add(node);
    if (!node.visible) continue;
    if (node.isLine || node.isPoints || node.isSprite) return null;
    if (typeof three.Mesh === 'function' && node instanceof three.Mesh) {
      // The shared mask vertex shader uses rigid, non-instanced positions.
      if (node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh || node.morphTargetInfluences?.length) return null;
      const descriptor = Object.getOwnPropertyDescriptor(node, 'material');
      const before = descriptor?.value;
      if (!descriptor?.writable || !before) return null;
      const count = Array.isArray(before) ? before.length : 0;
      if (Array.isArray(before) && (!count || count > MAX_MATERIALS)) return null;
      slots.push({ node, before, count, installed: count ? Array(count).fill(material) : material });
    }
    if (node.children.length > MAX_NODES - seen.size - stack.length) return null;
    for (const child of node.children) stack.push(child);
  }
  return slots;
}

function restore({ node, before, installed }) {
  try {
    if (node.material === installed) node.material = before;
  } catch { /* A setter may throw after completing restoration. Audit the graph afterward. */ }
}

function everyNode(roots, check, visibleOnly = false) {
  const stack = [...roots];
  const seen = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node) || seen.size === MAX_NODES) return false;
    seen.add(node);
    if (visibleOnly && !node.visible) continue;
    if (!check(node)) return false;
    const children = node.children;
    if (!Array.isArray(children) || children.length > MAX_NODES - seen.size - stack.length) return false;
    for (const child of children) stack.push(child);
  }
  return true;
}

// This fixture lane accepts canonical r160 rigid data, not arbitrary objects
// that happen to inherit from Mesh. The pinned constructors/runtime are trusted;
// this is not a sandbox for a decoder that can replace their prototypes.
const OBJECT_KEYS = ('isObject3D id uuid name type parent children up position rotation quaternion scale modelViewMatrix ' +
  'normalMatrix matrix matrixWorld matrixAutoUpdate matrixWorldAutoUpdate matrixWorldNeedsUpdate layers visible ' +
  'castShadow receiveShadow frustumCulled renderOrder animations userData _listeners isGroup isMesh geometry material').split(' ');
const GEOMETRY_KEYS = ('isBufferGeometry id uuid name type index attributes morphAttributes morphTargetsRelative ' +
  'groups boundingBox boundingSphere drawRange userData parameters _listeners').split(' ');
const ATTRIBUTE_KEYS = ('isBufferAttribute name array itemSize count normalized usage _updateRange updateRanges gpuType version').split(' ');
const SCENE_KEYS = [...OBJECT_KEYS, 'isScene', 'background', 'environment', 'fog', 'backgroundBlurriness',
  'backgroundIntensity', 'overrideMaterial'];
const MASK_UNIFORMS = ['uMask', 'uSplitXCss', 'uMirrorSign', 'uLensCenterCss', 'uLensRadiusCss', 'uTint', 'uAlpha'];
const ATTRIBUTES = ['BufferAttribute', 'Float32BufferAttribute', 'Uint16BufferAttribute', 'Uint32BufferAttribute'];

function ownShape(value, names) {
  return value != null && Reflect.ownKeys(value).every(key =>
    names.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

function layout(value, constructor, names) {
  return typeof constructor === 'function' && value != null && Object.getPrototypeOf(value) === constructor.prototype &&
    ownShape(value, names);
}

function arrayOf(value, max, test) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !Object.hasOwn(d, 'value') || !test(d.value)) return false;
  }
  return true;
}

const number = value => typeof value === 'number';
const xyz = ['x', 'y', 'z'];
const vector = (value, three) => layout(value, three.Vector3, xyz) && xyz.every(key => number(value[key]));
const matrix = (value, three, size) => layout(value, three[size === 16 ? 'Matrix4' : 'Matrix3'], ['elements']) &&
  value.elements.length === size && arrayOf(value.elements, size, number);

function staticLayers(layers, three) {
  // Interface doubles without Layers only exercise CPU plumbing. A real
  // r160 renderer supplies Layers, and no instance override is admitted.
  if (!three.Layers) return layers === undefined;
  return layout(layers, three.Layers, ['mask']) && Number.isSafeInteger(layers.mask);
}

function staticAttribute(value, three) {
  if (!ATTRIBUTES.some(name => layout(value, three[name], ATTRIBUTE_KEYS))) return false;
  const storage = value.array;
  return ArrayBuffer.isView(storage) && [Float32Array.prototype, Uint16Array.prototype, Uint32Array.prototype]
    .includes(Object.getPrototypeOf(storage)) && ['length', 'byteLength', 'byteOffset', 'buffer', 'BYTES_PER_ELEMENT']
    .every(key => !Object.hasOwn(storage, key)) &&
    [value.itemSize, value.count, value.usage, value.gpuType, value.version].every(Number.isSafeInteger) &&
    typeof value.normalized === 'boolean' && layout(value._updateRange, Object, ['offset', 'count']) &&
    value._updateRange.count === -1 && arrayOf(value.updateRanges, 0, number);
}

function staticGeometry(g, three) {
  if (![three.BufferGeometry, three.PlaneGeometry].some(type => layout(g, type, GEOMETRY_KEYS))) return false;
  const sphere = g.boundingSphere;
  return g.isBufferGeometry === true && Number.isSafeInteger(g.id) && layout(g.morphAttributes, Object, []) &&
    (sphere === null || layout(sphere, three.Sphere, ['isSphere', 'center', 'radius']) &&
      vector(sphere.center, three) && number(sphere.radius)) &&
    layout(g.drawRange, Object, ['start', 'count']) && [g.drawRange.start, g.drawRange.count].every(number) &&
    arrayOf(g.groups, MAX_MATERIALS, group => layout(group, Object, ['start', 'count', 'materialIndex']) &&
      [group.start, group.count, group.materialIndex].every(Number.isSafeInteger)) &&
    layout(g.attributes, Object, ['position', 'normal', 'uv']) && staticAttribute(g.attributes.position, three) &&
    Object.values(g.attributes).every(attr => staticAttribute(attr, three)) && (g.index === null || staticAttribute(g.index, three));
}

function staticObject(node, three, isScene = false) {
  const proto = Object.getPrototypeOf(node);
  const object = three.Object3D.prototype;
  if (!(isScene ? proto === three.Scene.prototype : [object, three.Group.prototype, three.Mesh?.prototype].includes(proto)) ||
      !ownShape(node, isScene ? SCENE_KEYS : OBJECT_KEYS) || !staticLayers(node.layers, three) ||
      !arrayOf(node.children, MAX_NODES, child => !!child)) return false;
  if (node.isLOD || node.isLight || node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh) return false;
  if (node.onBeforeRender !== object.onBeforeRender || node.onAfterRender !== object.onAfterRender ||
      node.updateMatrix !== object.updateMatrix || node.updateMatrixWorld !== object.updateMatrixWorld) return false;
  if (!three.Matrix4) return !node.isMesh;
  const q = node.quaternion;
  const qKeys = ['_x', '_y', '_z', '_w'];
  return Number.isSafeInteger(node.id) && (node.isMesh === true) === (proto === three.Mesh?.prototype) &&
    [node.visible, node.matrixAutoUpdate, node.matrixWorldAutoUpdate, node.matrixWorldNeedsUpdate, node.frustumCulled]
      .every(value => typeof value === 'boolean') && number(node.renderOrder) &&
    vector(node.position, three) && vector(node.scale, three) &&
    layout(q, three.Quaternion, ['isQuaternion', ...qKeys, '_onChangeCallback']) && qKeys.every(key => number(q[key])) &&
    [node.matrix, node.matrixWorld, node.modelViewMatrix].every(value => matrix(value, three, 16)) &&
    matrix(node.normalMatrix, three, 9) && (!node.isMesh || staticGeometry(node.geometry, three));
}

function staticUniforms(material, three) {
  const uniforms = material.uniforms;
  if (!layout(uniforms, Object, MASK_UNIFORMS)) return false;
  return MASK_UNIFORMS.every(key => {
    const parameter = uniforms[key];
    if (!layout(parameter, Object, ['value'])) return false;
    const value = parameter.value;
    if (key === 'uLensCenterCss') return Array.isArray(value) && value.length === 2 && arrayOf(value, 2, number);
    if (key === 'uTint') return layout(value, three.Color, ['isColor', 'r', 'g', 'b']) && [value.r, value.g, value.b].every(number);
    return number(value);
  });
}

// The read-only renderer does not export its GL context. Capture the objects
// at construction through a private opt-in namespace, not a second getContext
// or a change to the caller's Three namespace, canvas or renderer methods.
export function bindRevealShader(three) {
  let gl, renderer, scene, camera;
  const facade = Object.create(three);
  for (const [key, capture] of [
    ['WebGLRenderer', (value, [options]) => { renderer = value; gl = options.context; }],
    ['Scene', value => { scene = value; }],
    ['OrthographicCamera', value => { camera = value; }],
  ]) {
    const constructor = three[key];
    if (typeof constructor !== 'function') continue;
    Object.defineProperty(facade, key, { value: function (...args) {
      const value = Reflect.construct(constructor, args);
      capture(value, args);
      return value;
    } });
  }
  function linked(material) {
    try {
      const programs = renderer.properties.get(material)?.programs;
      if (!programs?.size) return false;
      for (const { program } of programs.values()) {
        if (!gl.isProgram(program) || gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return false;
      }
      return !gl.isContextLost();
    } catch { return false; }
  }
  function staticPass(leaseRoot, material, permitted) {
    try {
      // r160 can run admitted object/attribute callbacks before choosing a
      // program, including after an earlier mesh's draw. Only the static
      // Mesh/Group lane can rely on a compiled mask. Do not replace hooks.
      const defaults = three.Material?.prototype;
      if (!staticObject(scene, three, true) || !ownShape(material, Reflect.ownKeys(material)) ||
          !layout(material.defines ?? {}, Object, ['T19_EXACT_LENS']) ||
          (three.Material && (!staticUniforms(material, three) || material.onBuild !== defaults?.onBuild)) ||
          renderer.xr?.enabled || renderer.shadowMap?.enabled || renderer.getRenderTarget?.() ||
          renderer.localClippingEnabled || renderer.clippingPlanes?.length || scene.overrideMaterial ||
          scene.fog || scene.environment || scene.background || material.onBeforeRender !== defaults?.onBeforeRender ||
          material.customProgramCacheKey !== defaults?.customProgramCacheKey ||
          !staticLayers(camera.layers, three) ||
          !everyNode(scene.children, node => staticObject(node, three))) return null;
      // The renderer will make its placement group visible on submission.
      // Prove the entire live pass, not just the requested subtree: a second
      // visible material could run a hook before this mask selects its program.
      const [placement] = scene.children;
      if (scene.children.length !== 1 || placement.children.length !== 1 ||
          placement.children[0] !== leaseRoot || leaseRoot.parent !== placement ||
          (permitted && !sameVisibleMeshes([leaseRoot], permitted, three))) return null;
      return [renderer.outputColorSpace, renderer.toneMapping, material.version,
        material.vertexShader, material.fragmentShader, material.precision, material.glslVersion,
        material.onBuild, material.onBeforeCompile, ...Object.entries(material.defines ?? {}).flat()];
    } catch { return null; }
  }
  function compile(material, nodes) {
    try {
      // r160 compile reads object/geometry program attributes synchronously.
      // Local traversal views avoid borrowing any live slots during preflight
      // or compiling unrelated materials. Lights/scene settings are the real ones.
      renderer.compile({
        traverse(visit) {
          for (const node of nodes) visit(Object.create(node, { material: { value: material } }));
        },
        traverseVisible() {},
      }, camera, scene);
      return linked(material);
    } catch { return false; }
  }
  return {
    facade, compile, linked, staticPass,
    accepts(mode, context) {
      return (mode === 'split' || mode === 'lens') && context != null && context === gl &&
        renderer.getContext?.() === gl && (mode !== 'lens' || renderer.capabilities?.isWebGL2 === true);
    },
  };
}

function intact(slots, material) {
  return slots.every(({ node, installed, count }) => {
    if (node.material !== installed || count && installed.length !== count) return false;
    for (let i = 0; i < count; i++) if (installed[i] !== material) return false;
    return true;
  });
}

function sameVisibleMeshes(selectedRoots, permitted, three) {
  let visible = 0;
  return everyNode(selectedRoots, node => {
    if (!(node instanceof three.Mesh)) return true;
    visible++;
    return permitted.has(node);
  }, true) && visible === permitted.size;
}

/** One writer, private to an opted-in qualified scene. No material or pack identities escape. */
export function createQualifiedReveal(three, paintReady, shader, guardProof, guardLoan, leaseRoot, roots, hide) {
  let request = BORROWED;
  let turn = Symbol();
  let view = null;
  let owned = null;
  let presentation = null;
  let active = false;
  let closed = false;
  let quarantined = false;
  let retiring = 0;
  let lastLoan = [];
  const loanRefs = new WeakSet();
  const loanedNodes = new Set();
  let generation = Symbol();
  const proofs = new Map();

  function revoke() {
    generation = Symbol();
    proofs.clear();
  }

  function proveShader(mode, context) {
    const issuedIn = generation;
    const ready = () => generation === issuedIn && paintReady() && !closed && !quarantined && !retiring && generation === issuedIn;
    let sample, geometry, linked = false;
    try {
      if (!ready() || !shader.accepts(mode, context) || !ready()) return null;
      if (proofs.has(mode)) return proofs.get(mode);
      sample = createRevealMaterial({ three, mode, shaderSupported: true,
        view: { sourceWidth: 16, sourceHeight: 16, viewportWidth: 16, viewportHeight: 16 },
        lens: { x: 0.5, y: 0.5, radius: 0.25 } });
      if (sample?.mode !== mode || !ready()) return null;
      geometry = new three.BufferGeometry();
      linked = ready() && shader.compile(sample.material, [new three.Mesh(geometry, sample.material)]);
    } catch { return null; }
    finally {
      release(sample);
      try { geometry?.dispose(); } catch { /* Compile-only geometry never enters the pack. */ }
    }
    if (!linked || !ready()) return null;
    const receipt = Object.freeze({});
    proofs.set(mode, receipt);
    return receipt;
  }

  function release(candidate) {
    try { candidate?.material.dispose(); } catch { /* r160 disposal is synchronous; isolate listener faults. */ }
  }

  function quarantine() {
    if (quarantined) return;
    quarantined = true;
    request = presentation = null;
    revoke();
    hide();
  }

  function clean(permitted) {
    if (!loanedNodes.size) return true;
    try {
      function safe(node) {
        const material = node.material;
        if (permitted?.get(node) === material && permitted?.has(node)) return true;
        if (loanRefs.has(material)) return false;
        if (!Array.isArray(material)) return true;
        const length = material.length;
        if (!Number.isSafeInteger(length) || length < 0 || length > MAX_MATERIALS) return false;
        for (let i = 0; i < length; i++) if (loanRefs.has(material[i])) return false;
        return true;
      }
      // A callback can detach a loaned mesh or move it to an unrelated graph.
      // Audit all recorded slots independently of current graph reachability.
      for (const node of loanedNodes) if (!safe(node)) return false;
      return everyNode(roots, safe);
    } catch { return false; }
  }

  function rollback(journal) {
    // A later callback may reinstall a loan after an earlier slot was checked.
    // One bounded repair of exact identities only; a foreign wrapper stays intact.
    for (let pass = 0; pass < 2; pass++) {
      for (let index = journal.length - 1; index >= 0; index--) restore(journal[index]);
      if (clean()) return true;
    }
    quarantine();
    return false;
  }

  function retire() {
    const previous = owned;
    if (!previous) return clean();
    if (!clean()) {
      // A known remaining loan may still be in use outside this graph.
      // Keep the material and pack quarantined rather than dispose it live.
      quarantine();
      return false;
    }
    owned = null; // Before r160's disposal event can reenter.
    retiring++;
    try {
      release(previous);
      if (!clean()) {
        if (!closed) quarantine();
        if (!rollback(lastLoan)) return false;
      }
      lastLoan = [];
      return true;
    } finally { retiring--; }
  }

  function stage(next) {
    const revision = turn = Symbol();
    request = next;
    presentation = null;
    if (!active) retire();
    return revision;
  }

  const api = Object.freeze({
    get presentation() { return !closed && !quarantined && paintReady() ? presentation : null; },
    // Caller explicitly presents its borrowed context. Only a linked program
    // on this attachment and restore generation can issue an opaque receipt.
    proveShader: (mode, context) => guardProof(() => proveShader(mode, context)),
    // Changes are consumed by the next explicit draw, not by an event or RAF.
    update: input => guardLoan(() => {
      if (closed || quarantined || !paintReady()) return false;
      const revision = stage(null);
      let next;
      try { if (turn === revision) next = requestData(input); } catch { return false; }
      if (closed || quarantined || turn !== revision || !paintReady() || !next) return false;
      if (next.shaderProof !== proofs.get(next.mode)) delete next.shaderProof;
      request = next;
      return true;
    }),
    reset: () => guardLoan(() => {
      if (closed || quarantined || !paintReady()) return false;
      const revision = stage(BORROWED);
      return turn === revision && !closed && !quarantined && paintReady();
    }),
  });

  function setViewport(next) {
    if (next && view && VIEW_FIELDS.every(key => next[key] === view[key])) return;
    view = next;
    presentation = null;
    if (!active) retire();
  }

  function draw(selectedRoots, submit) {
    const revision = turn, viewport = view, options = request;
    const current = () => paintReady() && !closed && !quarantined && turn === revision && view === viewport;
    if (!options || retiring || !current()) return false;
    if (!clean()) { quarantine(); return false; }
    if (!current()) return false;
    active = true;
    let journal = [];
    let applied = false;
    try {
      if (options === BORROWED) {
        const painted = submit();
        if (!clean()) quarantine();
        return painted && current();
      }
      const { shaderProof, ...settings } = options;
      const materialOptions = { ...settings, three, view: viewport && {
        ...viewport, viewportWidth: viewport.width, viewportHeight: viewport.height,
      } };
      let shaderSupported = !!shaderProof && proofs.get(options.mode) === shaderProof;
      // At most one masked attempt and one solid fallback, both caller-ticked.
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!owned) {
          const result = createRevealMaterial({ ...materialOptions, shaderSupported });
          if (!result || !current()) { release(result); return false; }
          owned = result;
        }
        const { material, mask } = owned;
        const slots = materialSlots(selectedRoots, three, material);
        if (!slots?.length || !current()) return false;
        const pass = mask ? shader.staticPass(leaseRoot, material) : null;
        if (mask && !pass) {
          retire();
          if (!current()) return false;
          shaderSupported = false;
          continue;
        }
        if (slots.reduce((count, slot) => count + (loanedNodes.has(slot.node) ? 0 : 1), loanedNodes.size) > MAX_NODES) {
          quarantine();
          return false;
        }
        loanRefs.add(material);
        lastLoan = journal;
        // Preserve the material-array shape so groups keep the draw ranges.
        for (const slot of slots) {
          if (!current() || slot.node.material !== slot.before) return false;
          journal.push(slot); // Include setters that throw after changing identity.
          loanedNodes.add(slot.node);
          loanRefs.add(slot.installed);
          slot.node.material = slot.installed;
          if (slot.node.material !== slot.installed) return false;
        }
        const permitted = new Map(journal.map(slot => [slot.node, slot.installed]));
        if (!current() || !clean(permitted) || !intact(journal, material)) return false;
        // Preflight the actual slots after installation. Both setters and
        // compilation can change render inputs; fence either before submission.
        const stillStatic = () => {
          const next = shader.staticPass(leaseRoot, material, permitted);
          return next?.length === pass.length && pass.every((value, i) => value === next[i]);
        };
        const stillOwned = () => current() && clean(permitted) && intact(journal, material);
        if (mask && (!stillStatic() || !shader.compile(material, slots.map(slot => slot.node)) ||
            !stillOwned() || !stillStatic())) {
          const safe = rollback(journal);
          journal = [];
          retire();
          if (!safe || !current()) return false;
          shaderSupported = false;
          continue;
        }
        if (!mask && !stillOwned()) return false;
        applied = submit() && current() && intact(journal, material) && (!mask || shader.linked(material));
        break;
      }
    } catch { /* Fail closed; no previous reveal or partial slot set is rendered. */ }
    finally {
      const restored = rollback(journal);
      if (options !== BORROWED) {
        if (applied && restored && current()) {
          const { mode, opacity, alpha, fallback, mask, projection, metadata } = owned;
          presentation = Object.freeze({ mode, opacity, alpha, fallback, mask, projection, metadata });
        } else {
          // Never retry a failing candidate or remove a newer request.
          if (turn === revision && view === viewport) request = null;
          retire();
        }
      }
      active = false;
    }
    return applied && current();
  }

  return {
    api, setViewport, draw,
    clear() { presentation = null; },
    lose() { guardLoan(() => { if (!closed && !quarantined) { revoke(); stage(BORROWED); } }); },
    dispose() {
      if (!closed) {
        closed = true;
        revoke();
        view = request = presentation = null;
      }
      // The scene calls this only outside any active borrow or disposer. An
      // explicit later detach can finish after an external writer releases a
      // quarantined loan. No loop or later action is scheduled here.
      if ((!clean() && !rollback(lastLoan)) || !retire()) return false;
      roots.length = 0;
      lastLoan = [];
      loanedNodes.clear();
      return true;
    },
  };
}

import { createAssetLoader } from './asset-loader.mjs';
import { bindingCompletion, hasUnsafeThen } from './qualified-binding.mjs';
import { createAnatomyRenderer } from './renderer.mjs';
import { createQualifiedTransport, dataList, dataRecord, ignoreFailure, ownData } from './qualified-resources.mjs';

const MAX_SLOTS = 64;
const MAX_CATALOG_ENTRIES = 256; // The asset loader's v1 inventory bound.
const MAX_SCENE_BYTES = 64 * 1024 * 1024;
const PACK_CONCURRENCY = 2;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const THREE_API = ['WebGLRenderer', 'Scene', 'Group', 'OrthographicCamera', 'Object3D'];
const PACK_FIELDS = ['id', 'path', 'sha256', 'bytes', 'metersPerUnit', 'side', 'parent', 'lod', 'source', 'license'];

function planPacks(manifest, reviewedAssets, assetIds) {
  const catalog = dataRecord(manifest, ['version', 'assets']);
  if (catalog?.version !== 1 || catalog.assets === reviewedAssets) return null;

  // The loader accepts fetchAsset(path), not an entry. Give it the same row
  // snapshots we use for length limits. Preserve shared row/source/license
  // identities so the loader still rejects a catalog that vouches for itself.
  const rows = new WeakMap();
  const snapshot = inventory => dataList(inventory, MAX_CATALOG_ENTRIES, true)?.map(row => {
    if (row === null || typeof row !== 'object') return null;
    if (!rows.has(row)) rows.set(row, dataRecord(row, PACK_FIELDS));
    return rows.get(row);
  });
  const assets = snapshot(catalog.assets);
  const review = snapshot(reviewedAssets);
  if (!assets || !review || assets.includes(null) || review.includes(null)) return null;

  const byId = new Map(assets.map(entry => [entry.id, entry]));
  const limits = new Map();
  let total = 0;
  for (const id of assetIds) {
    const entry = byId.get(id);
    if (!entry || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > MAX_SCENE_BYTES - total) return null;
    total += entry.bytes;
    limits.set(entry.path, entry.bytes);
  }
  return { manifest: { version: 1, assets }, reviewedAssets: review, limits };
}

function readPlacements(placements, slots) {
  const rows = dataList(placements, slots.size);
  if (!rows?.length) return null;
  const byId = new Map();
  for (const row of rows) {
    const entry = dataRecord(row, ['id', 'matrix']);
    if (!entry || !slots.has(entry.id) || byId.has(entry.id)) return null;
    const matrix = dataList(entry.matrix, 16);
    if (matrix?.length !== 16 || !matrix.every((value, index) => Number.isFinite(value) &&
        Number.isFinite(Math.fround(value)) && (index < 12 || value === (index === 15 ? 1 : 0)))) return null;
    byId.set(entry.id, matrix);
  }
  return byId;
}

/**
 * Licensed, caller-ticked scene. The trusted caller supplies exact admitted IDs
 * and authored row-major placements in the rig's centered lease coordinates.
 * No inference-to-mesh mapping, video/DOM ownership, or decoder URL is inferred.
 * The authorized Three r160 binding decodes only the verified self-contained GLB
 * bytes and returns an exclusive { root: Object3D, dispose() } directly or in a
 * same-realm native Promise. createThree yields an ordinary stateless binding
 * { three, decodeGlb } or adds an own data method dispose() for local decoder state.
 * The binding can also arrive in a same-realm native Promise, not a custom thenable.
 * A binding lease is released once after in-flight decodes and pack disposers drain.
 * An own fixtureReveal: true enables the detached caller-ticked material borrow.
 * With reveal enabled, an own fixtureFingertipLens config grants the detached
 * caller-ticked lens exclusive staging authority and retains cancellation until retirement.
 * The caller must retire this scene before handing its canvas to a successor.
 */
export async function createQualifiedLiveScene(options) {
  let assetIds, createThree, canvas, cancellation, transport, plan, fixtureReveal, fingertipConfig;
  try {
    if (!options || ownData(options, 'enabled') !== true) return null;
    ({ assetIds, createThree, canvas, cancellation } = options);
    assetIds = dataList(assetIds, MAX_SLOTS);
    if (!assetIds?.length || new Set(assetIds).size !== assetIds.length ||
        assetIds.some(id => typeof id !== 'string' || id.trim() !== id || !ID.test(id)) ||
        typeof createThree !== 'function' ||
        ['getContext', 'addEventListener', 'removeEventListener'].some(key => typeof canvas?.[key] !== 'function') ||
        (cancellation != null && (cancellation.aborted !== false || typeof cancellation.onAbort !== 'function'))) return null;
    transport = createQualifiedTransport(options.origin, options.fetch);
    if (!transport) return null;
    plan = planPacks(options.manifest, options.reviewedAssets, assetIds);
    if (!plan) return null;
    fixtureReveal = ownData(options, 'fixtureReveal') === true;
    fingertipConfig = fixtureReveal && ownData(options, 'fixtureFingertipLens');
  } catch { return null; }

  const abort = new AbortController();
  const { signal } = abort;
  let withdraw;
  const withdrawn = new Promise(resolve => { withdraw = resolve; });
  const verified = new Map();
  const units = new Map();
  const assets = new Map();
  const slots = new Map();
  const revealRoots = fixtureReveal ? new Map() : null;
  let loader, renderer, detachAbort, binding, disposeBinding, revealModule, reveal;
  let fingertip, viewport, submitGate, contextTurn;
  let activeDecodes = 0;
  let closingPacks = 0;
  let packsRetired = false;
  let stopped = false;
  let leased = false;
  let handedOff = false;
  let drawing = false;
  let resizing = false;
  let loanDepth = 0;
  let finishing = false;
  let rendererRetired = false;
  let hasViewport = false;

  function unregister() {
    const detach = detachAbort;
    detachAbort = null;
    if (typeof detach === 'function') void ignoreFailure(detach);
  }

  function releaseBindingIfDrained() {
    if (!packsRetired || activeDecodes || closingPacks) return;
    const release = disposeBinding;
    disposeBinding = binding = null;
    // Let the renderer finish its synchronous retirement stack first.
    if (release) queueMicrotask(() => { void ignoreFailure(release); });
  }

  async function closePack(asset) {
    closingPacks++;
    await ignoreFailure(() => asset?.dispose?.());
    closingPacks--;
    releaseBindingIfDrained();
  }

  function retirePacks() {
    if (packsRetired) return;
    packsRetired = true;
    // Retire published packs now. Don't settle in-flight loader promises early:
    // their actual settlement tells us when late assets have been claimed.
    if (activeDecodes) for (const id of assets.keys()) loader.release(id);
    else loader?.dispose();
    assets.clear();
    releaseBindingIfDrained();
  }

  function dispose() {
    if (!stopped) {
      stopped = true;
      fingertip?.invalidate();
      unregister();
      abort.abort();
      withdraw(null);
      verified.clear();
    }
    retireScene();
  }

  function returnPacks() {
    // Called after the renderer has detached the root, or on an explicit
    // retry after quarantined material identities have been released.
    if (packsRetired || (reveal && !reveal.dispose())) return;
    slots.clear();
    revealRoots?.clear();
    retirePacks();
  }

  function retireScene() {
    if (finishing || (reveal && (drawing || resizing || loanDepth))) return;
    finishing = true;
    try {
      if (rendererRetired) { returnPacks(); return; }
      rendererRetired = true;
      if (reveal && handedOff) {
        try { renderer.clear(); } catch { /* Retirement must still release the renderer. */ }
      }
      renderer?.dispose();
      if (!leased) returnPacks();
    } finally { finishing = false; }
  }

  async function loadThree() {
    if (stopped) return null;
    const cancel = Object.freeze({ get aborted() { return stopped; } });
    let acquired = createThree(cancel);
    await bindingCompletion(acquired, value => { acquired = value; });
    const release = acquired == null ? undefined : Object.getOwnPropertyDescriptor(acquired, 'dispose');
    if (release) {
      if (!Object.hasOwn(release, 'value') || typeof release.value !== 'function') throw new Error('Invalid qualified Three binding disposer');
      const { value } = release;
      disposeBinding = () => Reflect.apply(value, acquired, []);
      releaseBindingIfDrained(); // Also handles acquisition after withdrawal.
    }
    if (stopped) return null;
    if (hasUnsafeThen(acquired)) throw new Error('Qualified Three binding cannot have an accessor or callable then');
    const { three, decodeGlb } = acquired ?? {};
    if (three?.REVISION !== '160' || THREE_API.some(key => typeof three[key] !== 'function') ||
        typeof decodeGlb !== 'function') throw new Error('Qualified Three decoder unavailable');
    return { three, decodeGlb: (bytes, entry) => Reflect.apply(decodeGlb, acquired, [bytes, entry]) };
  }

  async function loadPacks(decoding) {
    let next = 0;
    async function work() {
      while (!stopped && next < assetIds.length) {
        const id = assetIds[next++];
        if (decoding) activeDecodes++;
        try {
          const asset = await loader.loadPack(id);
          if (asset === null) { dispose(); return; }
          if (decoding) {
            if (stopped) loader.release(id);
            else assets.set(id, asset);
          }
        } finally {
          if (decoding && --activeDecodes === 0 && packsRetired) {
            loader.dispose();
            releaseBindingIfDrained();
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(PACK_CONCURRENCY, assetIds.length) }, work));
    return !stopped;
  }

  try {
    if (cancellation) detachAbort = cancellation.onAbort(dispose);
    if (stopped || cancellation?.aborted) return null;
    loader = createAssetLoader({
      manifest: plan.manifest, reviewedAssets: plan.reviewedAssets,
      fetchAsset(path) {
        if (stopped) return null;
        if (!binding) return transport.read(path, signal, plan.limits.get(path));
        const bytes = verified.get(path);
        verified.delete(path);
        return bytes;
      },
      decode(bytes, entry) {
        if (stopped) return null;
        if (binding) return binding.decodeGlb(bytes, entry); // Raw result: only the loader may inspect it.
        const unit = Math.fround(entry.metersPerUnit);
        if (!Number.isFinite(unit) || unit <= 0) throw new Error('Unrepresentable reviewed asset units');
        units.set(entry.id, entry.metersPerUnit);
        verified.set(entry.path, bytes);
        return Object.create(null); // A verification marker, not a decoded resource.
      },
      dispose: closePack,
    });
    // The requested IDs all exist in the snapshot. The loader admits that
    // catalog atomically, so even the first fetch implies all IDs were admitted.
    if (!await Promise.race([loadPacks(false), withdrawn]) || stopped) return null;
    for (const id of assetIds) loader.release(id);
    const qualified = await Promise.race([loadThree(), withdrawn]);
    if (!qualified || stopped) return null;
    binding = qualified;
    // Replay only the owned, verified buffers through the same loader. This
    // keeps its exact decoder/ownership contract without a second fetch.
    if (!await Promise.race([loadPacks(true), withdrawn]) || stopped) return null;
    const { three } = qualified;
    const root = new three.Group();
    for (const id of assetIds) {
      if (stopped) return null;
      const asset = assets.get(id);
      const mesh = asset.root;
      if (!(mesh instanceof three.Object3D) || mesh.parent !== null || typeof asset.dispose !== 'function') return null;
      const slot = new three.Group();
      const scale = new three.Group();
      slot.visible = false;
      slot.matrixAutoUpdate = false;
      scale.scale.setScalar(units.get(id));
      scale.add(mesh);
      slot.add(scale);
      root.add(slot);
      slots.set(id, slot);
      revealRoots?.set(id, mesh);
    }
    if (stopped) return null;
    if (fixtureReveal) {
      revealModule = await Promise.race([import('./dev-qualified-reveal.mjs'), withdrawn]);
      if (!revealModule || stopped) return null;
    }
    const fingertipModule = fingertipConfig && await Promise.race([import('./dev-qualified-fingertip-lens.mjs'), withdrawn]);
    if (stopped) return null;
    const shader = revealModule?.bindRevealShader(three);
    const acquired = createAnatomyRenderer({ canvas, three: shader?.facade ?? three,
      ...(fingertipModule ? { beforeQualifiedSubmit: () => submitGate?.() === true } : {}),
      ...(fixtureReveal ? { onStatus(status) {
        if (status === 'context-lost') {
          if (fingertip) { contextTurn = Symbol(); fingertip.invalidate(); }
          reveal?.lose();
        }
      } } : {}) });
    if (stopped) { acquired?.dispose(); return null; }
    renderer = acquired;
    // Only the loader owns decoded packs. The renderer owns its release, not
    // the individual meshes/materials, so even reentrant disposal is safe.
    if (!renderer) return null;
    if (revealModule) reveal = revealModule.createQualifiedReveal(three,
      () => !stopped && renderer.isPaintReady() && !stopped, shader, guardRevealProof, guardLoan, root,
      [...revealRoots.values()], () => { if (!stopped && !drawing) renderer.clear(); });
    if (fingertipModule) {
      fingertip = fingertipModule.createQualifiedFingertipLens(fingertipConfig, reveal.api,
        () => !stopped && renderer.isPaintReady() && !stopped);
      if (!fingertip || stopped) return null;
    }
    if (!renderer.setScene({ root, ownedResources: [{ dispose: returnPacks }] })) return null;
    leased = true;
    if (!fingertip) unregister();
    if (stopped || cancellation?.aborted) return null;
    handedOff = true;
    return Object.freeze({
      get status() { return stopped ? 'disposed' : renderer.status; },
      resize,
      clear: () => invoke(() => { fingertip?.invalidate(); return clearFrame(); }),
      draw, dispose,
      ...(fingertip ? {
        fingertipLens: Object.freeze({ observe: fingertip.observe }),
        // No second writer may stage a raw T19 request on this attachment.
        reveal: Object.freeze({ get presentation() { return reveal.api.presentation; }, proveShader: reveal.api.proveShader }),
      } : reveal ? { reveal: reveal.api } : {}),
    });
  } catch { return null; }
  finally {
    if (!handedOff) { dispose(); unregister(); }
  }

  function invoke(operation) {
    if (stopped || drawing || resizing) return false;
    try { return operation() && !stopped; } catch { dispose(); return false; }
  }

  function guardLoan(operation) {
    if (stopped) return false;
    loanDepth++;
    try { return operation(); }
    finally {
      loanDepth--;
      if (stopped) retireScene();
    }
  }

  function guardRevealProof(operation) {
    if (stopped || drawing || resizing) return null;
    drawing = true;
    try { return operation(); }
    finally {
      drawing = false;
      if (stopped) retireScene();
    }
  }

  function clearFrame() {
    reveal?.clear();
    return renderer.clear();
  }

  function resize(input) {
    return invoke(() => {
      resizing = !!reveal;
      try {
        const next = reveal ? revealModule.snapshotRevealViewport(input) : input;
        if (stopped) return false;
        hasViewport = renderer.resize(next);
        if (fingertip) viewport = hasViewport ? next : null;
        reveal?.setViewport(hasViewport ? next : null);
        if (!hasViewport && !stopped) { fingertip?.invalidate(); clearFrame(); }
        return hasViewport;
      } finally {
        resizing = false;
        if (reveal && stopped) retireScene();
      }
    });
  }

  function draw(placements, lensInput) {
    if (stopped || drawing || resizing || !hasViewport) return false;
    drawing = true;
    try {
      const started = fingertip?.startTick();
      const byId = readPlacements(placements, slots);
      if (stopped) return false;
      for (const [id, slot] of slots) {
        const matrix = byId?.get(id);
        slot.visible = matrix !== undefined;
        if (matrix) {
          slot.matrix.set(...matrix);
          slot.matrixWorldNeedsUpdate = true;
        }
      }
      if (stopped) return false;
      if (byId) {
        const roots = reveal && [...byId.keys()].map(id => revealRoots.get(id));
        const paint = (allow = () => true) => {
          const turn = contextTurn;
          return reveal.draw(roots, () => {
            submitGate = () => !stopped && contextTurn === turn && allow();
            const submit = renderer.draw;
            try { return submit(); }
            finally { submitGate = null; }
          });
        };
        const painted = fingertip ? fingertip.draw(lensInput, viewport, started, paint) :
          reveal ? reveal.draw(roots, renderer.draw) : renderer.draw();
        if (painted) return !stopped;
      } else fingertip?.invalidate();
      if (!stopped) clearFrame();
      return false;
    } catch { dispose(); return false; }
    finally {
      drawing = false;
      if (reveal && stopped) retireScene();
    }
  }
}

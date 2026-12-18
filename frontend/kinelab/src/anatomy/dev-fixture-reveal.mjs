import { hasUnsafeThen } from './qualified-binding.mjs';
import { fixtureSurfaceLease } from './dev-fixture-scene.mjs';
import { createRevealMaterial } from './reveal-material.mjs';

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function applyIdentity(node) {
  node.matrixAutoUpdate = false;
  node.visible = true;
  node.matrix?.set?.(...IDENTITY);
}

function retireResource(resource) {
  try { resource?.dispose?.(); } catch { /* Failed cleanup does not dispose the renderer. */ }
}

/**
 * Attach createRevealMaterial to a successful T11 fixture lease. Missing,
 * disposed, or not-ready surfaces return null without mutating Three.
 */
export function applyFixtureReveal(surface, options = {}) {
  const lease = fixtureSurfaceLease(surface);
  if (!lease || surface.status !== 'ready') return null;
  if (hasUnsafeThen(options?.three)) return null;

  let reveal;
  try { reveal = createRevealMaterial(options ?? {}); } catch { return null; }
  if (!reveal) return null;

  const { marker, three } = lease;
  const material = reveal.material;
  let geometry = null;
  let mesh = null;
  try {
    if (typeof three.Mesh === 'function') {
      if (typeof three.PlaneGeometry === 'function') geometry = new three.PlaneGeometry(1, 1);
      mesh = new three.Mesh(geometry, material);
      applyIdentity(mesh);
    }
  } catch {
    retireResource(material);
    retireResource(geometry);
    return null;
  }

  let handle;
  let retired = false;
  function retire() {
    if (retired) return;
    retired = true;
    if (lease.application === handle) lease.application = null;
    try {
      if (mesh) {
        if (mesh.parent === marker) marker.remove(mesh);
        mesh.material = null;
      } else if (marker.material === material) {
        marker.material = null;
      }
    } catch { /* Detach failure still retires the shade. */ }
    mesh = null;
    retireResource(material);
    retireResource(geometry);
    geometry = null;
  }

  handle = Object.freeze({
    mode: reveal.mode,
    opacity: reveal.opacity,
    alpha: reveal.alpha,
    fallback: reveal.fallback,
    material,
    mask: reveal.mask,
    projection: reveal.projection,
    metadata: reveal.metadata,
    ownedResources: reveal.ownedResources,
    dispose: retire,
  });

  const previous = lease.application;
  try {
    if (mesh) marker.add(mesh);
    else marker.material = material;
  } catch {
    retire();
    return null;
  }
  lease.application = handle;
  previous?.dispose();
  return handle;
}

// Loaded only after the reference scene has admitted the exact asset bytes.
// No camera, global renderer, network model URL, or persistent state is owned here.
export async function createReferenceThreeBinding(cancellation = {}) {
  if (cancellation.aborted) return null;
  const [three, { GLTFLoader }] = await Promise.all([
    import('./vendor/three-r160/three.module.mjs'),
    import('./vendor/three-r160/GLTFLoader.mjs'),
  ]);
  if (cancellation.aborted || three.REVISION !== '160') return null;

  // The shared orthographic renderer creates this scene once. Keep lighting in
  // scene space so rotating an anatomical reference changes its visible shading.
  class ReferenceScene extends three.Scene {
    constructor() {
      super();
      this.add(new three.AmbientLight(0xffffff, 0.78));
      const key = new three.DirectionalLight(0xfff6e7, 2.2);
      key.position.set(-300, 400, 700);
      const fill = new three.DirectionalLight(0xc8e7ff, 0.9);
      fill.position.set(350, -100, 400);
      const rim = new three.DirectionalLight(0xd9f3ff, 1.55);
      rim.position.set(250, 350, -500);
      this.add(key, fill, rim);
    }
  }

  const manager = new three.LoadingManager();
  // The admitted atlas has no URI resources or textures. Defense in depth: an
  // unexpected decoder request is rejected rather than fetching an external URL.
  manager.setURLModifier(() => { throw new Error('Reference atlas resources must be embedded geometry'); });
  const loader = new GLTFLoader(manager);
  let retired = false;
  const owned = new Set();

  function release(root) {
    if (!owned.delete(root)) return;
    const disposed = new Set();
    const dispose = resource => {
      if (!resource || disposed.has(resource) || typeof resource.dispose !== 'function') return;
      disposed.add(resource);
      resource.dispose();
    };
    root.traverse(node => {
      dispose(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!material) continue;
        for (const value of Object.values(material)) if (value?.isTexture) dispose(value);
        dispose(material);
      }
    });
    root.clear();
  }

  return {
    three: Object.freeze({ ...three, Scene: ReferenceScene }),
    async decodeGlb(bytes) {
      if (retired || cancellation.aborted) throw new Error('Reference decoder is closed');
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 20) throw new Error('Invalid reference GLB');
      const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const length = header.getUint32(12, true);
      if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
          header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a ||
          length > bytes.byteLength - 20) throw new Error('Invalid reference GLB header');
      const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + length)));
      if (json.images?.length || json.skins?.length || json.animations?.length) {
        throw new Error('Only reviewed static, untextured reference geometry is supported');
      }
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const gltf = await loader.parseAsync(data, '');
      const root = gltf.scene;
      if (!(root instanceof three.Object3D) || root.parent !== null) throw new Error('Reference scene missing');
      owned.add(root);
      if (retired || cancellation.aborted) { release(root); throw new Error('Reference decoder is closed'); }
      return { root, dispose: () => release(root) };
    },
    dispose() {
      retired = true;
      for (const root of [...owned]) release(root);
    },
  };
}

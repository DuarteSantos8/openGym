/**
 * Local development Study interlock. Motion owns the camera; Study can only
 * acquire a lease once pending permission has settled and live tracks are gone.
 * `stopLive` is Motion's synchronous track/source teardown, not session saving.
 */
export function createStudyInterlock({ cameraState, stopLive } = {}) {
  if (typeof cameraState !== 'function' || typeof stopLive !== 'function') {
    throw new TypeError('Study requires camera status and teardown');
  }
  let owner = null;
  return Object.freeze({
    get blocksCamera() { return owner !== null; },
    tryEnter() {
      if (owner !== null) return null;
      const state = cameraState();
      if (state !== 'idle' && state !== 'live') return null;
      const lease = Object.freeze({
        ready: () => owner === lease && cameraState() === 'idle',
        release() {
          if (owner !== lease) return false;
          owner = null;
          return true;
        },
      });
      owner = lease;
      let cleared = false;
      try {
        if (state === 'live') stopLive();
        cleared = lease.ready();
        return cleared ? lease : null;
      } finally {
        if (!cleared) lease.release();
      }
    },
  });
}

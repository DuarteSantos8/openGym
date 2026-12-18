import { assetBase } from './model-assets.mjs';
import { ANGLE_DEFINITIONS, observedChain, angleAt } from '../biomechanics/angle-calculations.mjs';
import { formatAngle } from '../biomechanics/angle-convention.mjs';

export const legChains = ANGLE_DEFINITIONS.filter(d => /Knee|Hip/.test(d.key));
export const alternate = model => model === 'heavy' ? 'full' : model === 'full' ? 'heavy' : null;

// Missing angles can mask later integrity checks in the stabilizer. Check
// simultaneous faults independently before permitting a visibility retry.
export function recoveryBlocks(guarded, validity, locks, risks = []) {
  return legChains.filter(d => {
    const key = d.key;
    if (validity?.swapped || validity?.subjectLost || risks.includes(key) || locks[key]?.inconsistent) return true;
    if (guarded.rejectedKeys.includes(key) &&
        !['missing-angle','landmark-unavailable'].includes(guarded.reasons?.[key])) return true;
    const side = key.startsWith('left') ? 'left' : 'right';
    if (validity?.limbChanges?.includes(side+'Thigh') ||
        (key.endsWith('Knee') && validity?.limbChanges?.includes(side+'Shank'))) return true;
    return [d.from,d.joint,d.to].some(i => {
      const state = validity?.landmarks?.[i];
      return validity?.jumps?.includes(i) || (state?.valid === false && state.reason !== 'occluded');
    });
  }).map(d => d.key);
}

export function candidate(d, points) {
  if (!legChains.includes(d) || observedChain(d, points)) return false;
  return [d.from, d.joint, d.to].every(i => {
    const p = points?.[i];
    return p && Number.isFinite(p.visibility) && p.visibility >= .3 && p.visibility <= 1 &&
      (p.presence === undefined || (Number.isFinite(p.presence) && p.presence >= .7)) &&
      p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && Number.isFinite(p.x) && Number.isFinite(p.y) &&
      !p.held && !p.isHeld && !p.predicted && !p.isPredicted && !p.isStale && !p.displayOnly &&
      !p.wasOutlier && p.observed !== false && p.isReliable !== false;
  });
}

// Compare the same side in the same image. The weaker chain only corroborates
// geometry. Only the alternate model supplies the displayed pixel angle.
export function recoverAngle(d, points, second, width, height, allowEndpointDrift = true) {
  if (!candidate(d, points) || !observedChain(d, second)) return null;
  const ids = [d.from, d.joint, d.to];
  const a = ids.map(i => points[i]), b = ids.map(i => second[i]);
  if (b.some(p => !Number.isFinite(p.visibility) || p.visibility < .75 || p.visibility > 1 || p.wasOutlier)) return null;
  const first = angleAt(...a, width, height, .3);
  const next = angleAt(...b, width, height, .7);
  if (first === null || next === null || Math.abs(first - next) > 10) return null;
  const dist = (p, q) => Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
  const shortest = Math.min(...[a,b].flatMap(([x,y,z]) => [dist(x,y), dist(y,z)]));
  if (shortest < .05 * Math.max(width,height)) return null;
  const offsets = a.map((p,i) => dist(p,b[i]) / shortest);
  // Only a hip's distal knee may use the narrower confidence band.
  if (b.some(p => p.visibility < .8) &&
      (!allowEndpointDrift || !d.key.endsWith('Hip') || b[0].visibility < .95 ||
       b[1].visibility < .95 || Math.max(...offsets) > .15 || Math.abs(first-next) > 3)) return null;
  // A displaced endpoint needs a stable hip pivot. Shoulder displacement
  // alone is common when the torso is foreshortened.
  if (d.key.endsWith('Hip') && offsets[1] > .1 &&
      (offsets[0] > .15 || (offsets[1] > .15 && offsets[2] > .15))) return null;
  // Allow a less certain endpoint only with tighter angular agreement and
  // an anchored chain. Never accept a translated subject.
  if (Math.max(...offsets) > .15 &&
      (!allowEndpointDrift || Math.min(...offsets) > .15 || Math.max(...offsets) > .25 || Math.abs(first-next) > 6)) return null;
  return next;
}

export function retryInterval(costMs) {
  if (!Number.isFinite(costMs) || costMs < 0) return 100;
  return Math.max(60, Math.min(200, Math.ceil(costMs * 1.5)));
}

// Invalidate both queued and visible angles when their source limb moves.
export function samePose(d, reference, current, width, height) {
  const ids = [d.from,d.joint,d.to];
  const distance = (a,b) => Math.hypot((a.x-b.x)*width,(a.y-b.y)*height);
  const [a,b,c] = ids.map(i=>reference[i]);
  const scale = Math.min(distance(a,b),distance(b,c));
  return scale > 0 && ids.every(i=>distance(reference[i],current[i]) <= .15*scale);
}

export function mountRecovery(runner, video, create = () =>
  new Worker(new URL('./recovery-worker.mjs', import.meta.url))) {
  const toggle = document.getElementById('leg-recovery');
  const output = document.getElementById('leg-reading');
  const timing = document.getElementById('leg-timing');
  let interval = 100, shown, cost, lastTiming = -Infinity;
  let displayed = [], worker, variant, ready, pending, last = -Infinity, timer, watchdog;
  function clear() {
    displayed = [];
    shown = null;
    clearTimeout(timer);
    output.textContent = '';
  }
  function reset() {
    clearTimeout(watchdog);
    clear();
    worker?.terminate();
    worker = variant = pending = null;
    ready = false;
    last = lastTiming = -Infinity;
    interval = 100;
    cost = undefined;
    timing.textContent = '';
  }
  function fail() {
    reset();
    toggle.checked = false;
    output.textContent = 'Second model unavailable. Standard tracking continues.';
  }
  function load(model) {
    variant = model;
    output.textContent = 'Loading second model…';
    try {
      const active = worker = create();
      active.onerror = () => { if (active === worker) fail(); };
      active.onmessage = ({data}) => {
        if (active !== worker) return;
        clearTimeout(watchdog);
        if (data.failed) return fail();
        if (data.ready) { ready = true; clear(); return; }
        const request = pending;
        pending = null;
        if (!request || !toggle.checked || alternate(runner.activeModel) !== variant) return;
        const {targets, points, width, height, time, sent, clock} = request;
        const elapsed = performance.now() - sent;
        cost = cost === undefined ? elapsed : .75*cost + .25*elapsed;
        interval = retryInterval(cost);
        const remaining = 250 - (performance.now() - time);
        if (remaining <= 0 || width !== video.videoWidth || height !== video.videoHeight) return;
        const values = [];
        clear();
        for (const d of targets) {
          const value = recoverAngle(d,points,data.points,width,height,variant === 'full');
          if (value !== null) {
            displayed.push(d);
            values.push(d.label + ' ' + formatAngle(d.key,value));
          }
        }
        if (values.length) {
          shown = request;
          if (time-lastTiming >= 500) {
            lastTiming = time;
            timing.textContent = 'Last recovery ' + Math.round(250-remaining) +
              ' ms from ' + clock + ' to result';
          }
          output.textContent = 'Recovered 2D · ' + values.join(' · ');
          timer = setTimeout(clear,remaining);
        }
      };
      watchdog = setTimeout(fail,45000);
      active.postMessage({init:model, base:assetBase()});
    } catch { fail(); }
  }
  toggle.addEventListener('change', reset);
  window.addEventListener('pagehide', reset);
  return {reset, get enabled() { return toggle.checked; }, update(points,time,blocked,clock='callback') {
    if (!toggle.checked) return;
    const model = alternate(runner.activeModel);
    if (variant !== model) reset();
    if (!model) { output.textContent = 'Choose Heavy or Full for recovery.'; return; }
    const targets = legChains.filter(d => !blocked.includes(d.key) && candidate(d,points));
    if (!variant) {
      if (targets.length) load(model);
      else output.textContent = '';
      return;
    }
    if (!ready) return;
    const matches = (d,r) => targets.includes(d) && r.width === video.videoWidth &&
      r.height === video.videoHeight && samePose(d,r.points,points,r.width,r.height);
    if (displayed.some(d => !matches(d,shown))) clear();
    // A loss or integrity block permanently invalidates that in-flight result.
    if (pending) {
      pending.targets = pending.targets.filter(d => matches(d,pending));
      return;
    }
    if (!targets.length || time-last < interval || performance.now()-time > 150) return;
    last = time;
    const active = worker;
    const request = pending = {targets,points,time,clock,sent:performance.now(),width:video.videoWidth,height:video.videoHeight};
    watchdog = setTimeout(fail,5000);
    try {
      createImageBitmap(video).then(frame => {
        if (active !== worker || pending !== request) { frame.close(); return; }
        if (!request.targets.length || performance.now()-time > 200) {
          frame.close(); pending = null; clearTimeout(watchdog); return;
        }
        try { active.postMessage({frame},[frame]); }
        catch { frame.close(); fail(); }
      }).catch(() => { if (active === worker) fail(); });
    } catch { fail(); }
  }};
}

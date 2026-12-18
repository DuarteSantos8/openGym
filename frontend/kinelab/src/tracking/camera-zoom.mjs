import { observedChain } from '../biomechanics/angle-calculations.mjs';

const groups = [
  ['head',0,0,0], ['shoulders',11,12,12], ['arms',13,14,14], ['hands',15,16,16],
  ['hips',23,24,24], ['knees',25,26,26], ['ankles',27,28,28], ['feet',31,32,32],
].map(([name,from,joint,to])=>({name,from,joint,to}));

export function bodyVisibility(points) {
  if (!points) return 'Waiting for a person';
  const missing = groups.filter(group=>!observedChain(group,points));
  if (!missing.length) return 'Full body in view';
  if (missing.length === groups.length) return 'Waiting for a person';
  return 'Check visibility of ' + missing.map(g=>g.name).join(', ');
}

// A shoulder position alone cannot define an elevation angle. Without a
// torso reference show a distinct screen-relative reading, never a ROM value.
export function upperArmTilt(points,i,width,height) {
  if (![11,12].includes(i) || ![width,height].every(v=>Number.isFinite(v) && v>0) ||
      !observedChain({from:i,joint:i,to:i+2},points) ||
      points[i].wasOutlier || points[i+2].wasOutlier ||
      observedChain({from:i,joint:i+2,to:i+12},points)) return null;
  const dx = (points[i+2].x-points[i].x)*width;
  const dy = (points[i+2].y-points[i].y)*height;
  return Math.hypot(dx,dy) >= .05*Math.max(width,height)
    ? Math.round(Math.atan2(Math.abs(dx),dy)*180/Math.PI) : null;
}

export function armReadout(points,angles,width,height,blocked=[]) {
  const values = [];
  for (const [side,i] of [['Left',11],['Right',12]]) {
    const key = i === 11 ? 'leftShoulder' : 'rightShoulder';
    if (!observedChain({from:i,joint:i,to:i+2},points)) continue;
    if (observedChain({from:i,joint:i+2,to:i+12},points)) {
      if (!blocked.includes(key) && Number.isFinite(angles?.[key]))
        values.push(side+' shoulder '+Math.round(angles[key])+'°');
      continue;
    }
    const tilt = upperArmTilt(points,i,width,height);
    if (tilt !== null) values.push(side+' arm tilt '+tilt+'°');
  }
  if (!values.length) return '';
  return values.join(' · ') + (values.some(v=>v.includes('tilt'))
    ? ' — Tilt uses screen vertical. Show hips for shoulder angles.' : '');
}

export function zoomTarget(range,value,action) {
  const {min,max,initial,step} = range ?? {min:1,max:3,initial:1,step:.1};
  if (action === 'auto') return initial;
  if (action === 'wide') return min;
  const increments = Math.max(1,Math.round(.25/step));
  const position = (value-min)/step;
  // Camera drivers may return 1.300071 after an exact 1.3 request.
  const grid = Math.abs(position-Math.round(position)) < .01 ? Math.round(position) : position;
  const next = action === 'out' ? Math.floor(grid+1e-7)-increments : Math.ceil(grid-1e-7)+increments;
  return Math.max(min,Math.min(max,Number((min+step*next).toFixed(6))));
}

export function zoomRange(track) {
  try {
    const {min,max,step} = track.getCapabilities().zoom;
    const initial = track.getSettings().zoom;
    if (typeof track.applyConstraints !== 'function' || ![min,max,initial].every(Number.isFinite)
        || min <= 0 || max <= min || initial < min || initial > max) return null;
    return {min,max,initial,step:Number.isFinite(step) && step > 0 ? step : .1};
  } catch { return null; }
}

export function zoomRequest(track,zoom) {
  const {advanced=[],zoom:old,...basic} = track.getConstraints?.() ?? {};
  const retained = advanced.map(({zoom:prior,...other})=>other).filter(c=>Object.keys(c).length);
  return {...basic,advanced:[...retained,{zoom}]};
}

export function mountZoom(layer, changed, exposure) {
  const panel = document.getElementById('camera-zoom');
  const controls = [...panel.querySelectorAll('button')];
  const label = panel.querySelector('output');
  const hint = panel.querySelector('small');
  const body = document.getElementById('camera-body-fit');
  const arms = document.getElementById('free-arm-readings');
  const wide = panel.querySelector('[data-zoom="wide"]');
  let session, expiry;
  function clearFit() {
    clearTimeout(expiry);
    body.textContent = '';
    arms.textContent = '';
  }
  function render(message) {
    const {range,value,auto,busy} = session;
    const min = range?.min ?? 1, max = range?.max ?? 3;
    wide.textContent = range && min < 1 ? 'Widest ' + Number(min.toFixed(3)) + '×' : 'Widest';
    layer.style.transform = range || value === 1 ? '' : 'scale('+value+')';
    label.textContent = (range ? 'Camera ' : 'Preview ') + Number(value.toFixed(3)) + '×';
    for (const button of controls) {
      const action = button.dataset.zoom;
      button.disabled = busy || (action === 'out' && !auto && value <= min) ||
        (action === 'in' && value >= max);
      if (action === 'auto') button.setAttribute('aria-pressed',String(auto));
    }
    hint.textContent = message || (auto ? 'Auto follows your movement. Choose Widest for tight spaces.' :
      value === min && min >= 1 ? 'Widest available here. For more height, hold the phone upright and keep it level.' :
      value === min ? 'Widest camera setting. Keep your head and feet inside the frame.' :
      range ? 'Camera zoom changes the captured view.' : 'Preview only. Tracking uses the full camera image.');
  }
  async function adjust(action) {
    const s = session;
    if (!s || s.busy) return;
    const {track,range,value} = s;
    const min = range?.min ?? 1, max = range?.max ?? 3;
    const requested = zoomTarget(range,value,action);
    s.auto = action === 'auto';
    if (!range || requested === value) {
      s.value = requested;
      render();
      return;
    }
    clearFit();
    s.busy = true;
    render('Adjusting camera…');
    let message;
    try {
      for (let i=0;exposure.busy && i<20;i++) await new Promise(resolve=>setTimeout(resolve,25));
      if (s !== session) return;
      if (exposure.busy) throw Error();
      await track.applyConstraints(zoomRequest(track,requested));
      if (s !== session) return;
      let actual = track.getSettings().zoom;
      // Some mobile camera drivers report the old zoom for several frames.
      for(let i=0; i<8 && (!Number.isFinite(actual) || Math.abs(actual-requested) > .001); i++) {
        await new Promise(resolve=>setTimeout(resolve,50));
        if (s !== session) return;
        actual = track.getSettings().zoom;
      }
      if (!Number.isFinite(actual) || actual < min || actual > max) throw Error();
      s.value = actual;
      if (actual !== value) {
        changed();
        if (Math.abs(actual-requested) > .001) message = 'Camera adjusted the requested zoom. Showing the reported setting.';
      }
      else throw Error();
    } catch {
      s.auto = false;
      message = 'Camera zoom unavailable. Auto framing is off. Try switching cameras.';
    } finally {
      s.busy = false;
      if (s === session) render(message);
    }
  }
  controls.forEach(button=>button.addEventListener('click',()=>adjust(button.dataset.zoom)));
  return {
    get manual() { return session && (!session.auto || session.busy); },
    get busy() { return !!session?.busy; },
    showArms(points,angles,width,height,blocked) {
      if (!session || session.busy) return;
      const value = armReadout(points,angles,width,height,blocked);
      if (arms.textContent !== value) arms.textContent = value;
    },
    observe(points) {
      if (!session || session.busy) return;
      const fit = bodyVisibility(points);
      if (body.textContent !== fit) body.textContent = fit;
      clearTimeout(expiry);
      expiry = setTimeout(clearFit,750);
    },
    restore() {
      clearFit();
      if (session && !session.auto) render();
      else layer.style.transform = '';
    },
    start(track) {
      const range = zoomRange(track);
      session = {track,range,value:range?.initial ?? 1,auto:true,busy:false};
      panel.hidden = false;
      render();
    },
    stop() { clearFit(); session = null; panel.hidden = true; layer.style.transform = ''; }
  };
}

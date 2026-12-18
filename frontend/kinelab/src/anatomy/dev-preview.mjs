import { createDevelopmentLiveBridge } from './dev-live-bridge.mjs';
import { createStudyInterlock } from './dev-study-interlock.mjs';

/** Mount only after an authorized entry marks the page (see preview-gate.mjs). No settings are persisted here. */
export function mountDevelopmentPreview({
  anchor, canvas, video, cameraState, stopLive, onStudyEntered, onError, onVisualFrame, allowVisualFrame,
  openTimingTaps,
  makeLiveBridge = createDevelopmentLiveBridge,
  loadStudy = () => import('./dev-study-panel.mjs'),
} = {}) {
  const doc = anchor.ownerDocument;
  const interlock = createStudyInterlock({ cameraState, stopLive });
  let disposed = false;
  let live = { active: false, sessionToken: 0 };
  let liveRevision = 0;
  let budgetTier = null;
  let timing = null;
  let timingRevision = 0;
  let study = null;
  let studyStyle;

  function add(tag, parent, text) {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  }
  function styleSheet(path) {
    const link = add('link');
    link.rel = 'stylesheet';
    link.href = new URL(path, import.meta.url).href;
    doc.head.append(link);
    return link;
  }
  function button(parent, label) {
    const b = add('button', parent, label);
    b.type = 'button';
    b.className = 'btn btn-ghost';
    return b;
  }
  function status(parent, text) {
    const node = add('p', parent, text);
    node.className = 'anatomy-development__status';
    node.setAttribute('role', 'status');
    node.setAttribute('aria-atomic', 'true');
    return node;
  }
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function labeled(group, tag, title) {
    const label = add('label', group);
    add('span', label, title);
    return add(tag, label);
  }

  const region = add('section');
  region.className = 'anatomy-development';
  const title = add('h3', region, 'Anatomy development preview');
  title.id = 'anatomy-development-heading';
  region.setAttribute('aria-labelledby', title.id);
  const note = add('p', region, 'Illustrative reference only, not patient anatomy. Licensed head and hand models are not available in this build.');
  note.className = 'anatomy-development__note';
  const controls = add('fieldset', region);
  add('legend', controls, 'Live reference');
  const body = labeled(controls, 'input', 'Show body reference');
  body.type = 'checkbox';
  body.id = 'anatomy-dev-body';
  body.checked = false;
   const style = labeled(controls, 'select', 'Live anatomy view');
  style.id = 'anatomy-live-style';
  for (const [value, label] of [['detail', 'Full body'], ['xray', 'X-ray illustration'], ['simple', 'Simple lines']]) {
    add('option', style, label).value = value;
  }
  style.value = 'detail';
  add('p', controls, 'X-ray is a simulated teaching view based on visible landmarks. It cannot see through skin or clothing.');
 const muscles = labeled(controls, 'input', 'Show illustrative muscle groups');
  muscles.type = 'checkbox';
  muscles.checked = false;
  const joints = labeled(controls, 'input', 'Show measured joint labels');
  joints.type = 'checkbox';
  joints.checked = false;
  const opacity = labeled(controls, 'input', 'Reference opacity');
  Object.assign(opacity, { type: 'range', min: '0', max: '1', step: '.05', value: '.5' });
  const quality = labeled(controls, 'select', 'Reference detail');
  for (const [value, label] of [['auto', 'Auto'], ['standard', 'Standard'], ['low', 'Low']]) {
    add('option', quality, label).value = value;
  }
  quality.value = 'auto';
  const liveStatus = status(region, 'Body reference is off.');
  const resumeReference = button(controls, 'Resume Body reference');
  resumeReference.hidden = true;
  let timingButton, timingOutput, timingStatus;
  if (typeof openTimingTaps === 'function') {
    const timingControls = add('fieldset', region);
    add('legend', timingControls, 'Development timing (no media recorded)');
    timingButton = button(timingControls, 'Start timing sample');
    timingButton.addEventListener('click', toggleTiming);
    timingOutput = labeled(timingControls, 'textarea', 'Local timing sample');
    timingOutput.readOnly = true;
    timingOutput.parentElement.hidden = true;
    timingStatus = status(timingControls, 'Optional. Results stay in this tab and do not qualify a device.');
  }
  const studyButton = button(region, 'Open Study');
  studyButton.setAttribute('aria-haspopup', 'dialog');
  const studyStatus = status(region, 'Study does not use the camera.');
  studyStatus.id = 'anatomy-development-study-status';
  studyButton.setAttribute('aria-describedby', studyStatus.id);

  const dialog = add('dialog', region);
  dialog.className = 'anatomy-development__dialog';
  dialog.id = 'anatomy-development-study';
  dialog.setAttribute('aria-label', 'Camera-free Anatomy Study');
  studyButton.setAttribute('aria-controls', dialog.id);
  const closeButton = button(dialog, 'Close Study');
  const loading = status(dialog, 'Opening Study…');
  const studyHost = add('div', dialog);
  const bridge = makeLiveBridge({
    canvas, video, onError: error => {
      setText(liveStatus, 'The body reference could not be shown. Turn it off and on to retry.');
      diagnose(error);
    }, onVisualFrame, allowVisualFrame,
    onWork(kind) { timing?.record?.(kind); },
    onBudgetTier(tier) {
      if (!workAllowed()) return;
      budgetTier = tier;
      if (tier === 'suspended') void updateLive(); // Withdraw immediately; only the operator can restore demand.
      else describeBudget();
    },
    readOptions() {
      return { body: body.checked === true, torso: true, style: style.value, muscles: muscles.checked === true, joints: joints.checked === true,
        quality: quality.value, mirrored: video.style.transform === 'scaleX(-1)' };
    },
  });
  const ownStyle = styleSheet('./dev-preview.css');
  anchor.before(region);

  function diagnose(error) {
    try { void Promise.resolve(onError?.(error)).catch(() => {}); } catch { /* Motion stays available. */ }
  }

  function stageAvailable() {
    return !interlock.blocksCamera && doc.visibilityState === 'visible';
  }

  function workAllowed() {
    return !disposed && live.active && stageAvailable() && body.checked === true &&
      Number(opacity.value) > 0 && budgetTier !== 'suspended';
  }

  function describeBudget() {
    setText(liveStatus, budgetTier === 'low' ? 'Body reference is using reduced detail to protect Motion.' :
      'The reference appears when body tracking is available.');
  }

  function updateTimingControl() {
    if (!timingButton) return;
    timingButton.disabled = disposed || !live.active || !stageAvailable() || timing?.loading === true;
    setText(timingButton, timing ? 'Finish timing sample' : 'Start timing sample');
  }

  function finishTiming(interrupted) {
    timingRevision++;
    const sample = timing;
    if (!sample) return;
    // Include changes since the last attempt; the sink still owns this window.
    if (!interrupted) sample.checkIdentity?.();
    timing = null;
    doc.defaultView.clearTimeout(sample.timer);
    sample.release?.();
    const result = sample.collector?.finish(interrupted);
    if (result) {
      timingOutput.value = JSON.stringify(result);
      timingOutput.parentElement.hidden = false;
      setText(timingStatus, result.issues.length ? 'Timing sample incomplete; do not use for comparison.' :
        'Timing sample stopped. Displayed FPS and camera teardown are not measured here.');
    }
    updateTimingControl();
  }

  async function toggleTiming() {
    if (timingButton.disabled) return;
    if (timing) { finishTiming(false); return; }
    const revision = ++timingRevision;
    timing = { loading: true };
    timingOutput.value = '';
    timingOutput.parentElement.hidden = true;
    updateTimingControl();
    try {
      const { createRuntimeTiming, RUNTIME_TIMING_MS } = await import('./dev-runtime-timing.mjs');
      if (revision !== timingRevision || disposed || !live.active || !stageAvailable()) return;
      const demand = workAllowed();
      const sink = openTimingTaps((kind, data) => timing?.record?.(kind, data));
      if (!sink) throw new Error('No active Motion timing source');
      timing.release = sink.release;
      const collector = createRuntimeTiming({ rawIdentity: sink.identity, optionalEnabled: demand });
      timing = { release: sink.release, checkIdentity: sink.checkIdentity, collector, record: collector.observe, demand,
        timer: doc.defaultView.setTimeout(() => finishTiming(false), RUNTIME_TIMING_MS - 100) };
      setText(timingStatus, 'Sampling local Motion timings only. No session or video is recorded by this control.');
    } catch (error) {
      if (revision === timingRevision) {
        finishTiming(true);
        setText(timingStatus, 'Timing sample could not start.');
        diagnose(error);
      }
    } finally { updateTimingControl(); }
  }

  async function updateLive() {
    if (disposed) return false;
    const revision = ++liveRevision;
    const enabled = body.checked === true;
    const enabledHere = stageAvailable();
    for (const input of [muscles, opacity, quality, style]) input.disabled = !enabled;
    const suspended = enabled && budgetTier === 'suspended';
    resumeReference.hidden = !suspended;
    resumeReference.disabled = !live.active || !enabledHere;
    const active = workAllowed();
    if (timing) {
      if (!live.active || !enabledHere) finishTiming(true);
      else if (!timing.loading && timing.demand !== active) {
        timing.demand = active;
        timing.record('options', { enabled: active });
      }
    }
    updateTimingControl();
    if (active && bridge.ready) describeBudget();
    else setText(liveStatus, !enabled ? 'Body reference is off.' : suspended ?
      'Body reference suspended to protect Motion. Resume it manually.' : !enabledHere ? 'Body reference is paused.' :
      !live.active ? 'Start the camera to see the reference.' : Number(opacity.value) === 0 ?
        'Body reference is transparent.' : 'Preparing the body reference…');
    try {
      const ready = await bridge.sync({ active, sessionToken: live.sessionToken,
        config: { enabled, mode: enabled ? 'anatomy' : 'motion', opacity: Number(opacity.value) } });
      if (disposed || revision !== liveRevision || !active || !enabled) return false;
      if (ready) describeBudget();
      else setText(liveStatus, 'The body reference could not be shown. Turn it off and on to retry.');
      return ready;
    } catch (error) {
      if (!disposed && revision === liveRevision) {
        setText(liveStatus, 'The body reference could not be shown.');
        diagnose(error);
      }
      return false;
    }
  }

  function restoreMotion(current, restoreFocus = true, message = 'Study closed. Start the camera manually to return to live Motion.') {
    if (!current || study !== current) return;
    study = null;
    try {
      void Promise.resolve(current.view?.dispose()).catch(diagnose);
    } catch (error) {
      diagnose(error);
    } finally {
      current.lease.release();
      if (dialog.open) dialog.close();
      studyHost.replaceChildren();
      setText(studyStatus, message);
      if (restoreFocus) studyButton.focus();
      void updateLive();
    }
  }

  async function openStudy() {
    if (disposed || study) return;
    if (typeof dialog.showModal !== 'function') {
      setText(studyStatus, 'This browser does not support the Study dialog. Open the preview in a recent browser.');
      return;
    }
    let current;
    try {
      const lease = interlock.tryEnter();
      if (!lease) {
        setText(studyStatus, 'Finish the camera permission request or stop the camera before opening Study.');
        return;
      }
      current = { lease, view: null };
      study = current;
      // Retire non-camera writers at entry, including when Motion was idle.
      onStudyEntered?.();
      loading.hidden = false;
      dialog.showModal();
      closeButton.focus();
      void updateLive();
      const { mountDevelopmentStudy } = await loadStudy();
      if (study !== current) return;
      const requireIdle = () => {
        if (!lease.ready()) throw new Error('Study requires a released camera');
      };
      requireIdle();
      studyStyle ??= styleSheet('./dev-study-panel.css');
      current.view = mountDevelopmentStudy({ host: studyHost, stopLive: requireIdle,
        onReturn: () => restoreMotion(current) });
      const ready = await current.view.open();
      if (study !== current) return;
      requireIdle();
      if (ready === false) {
        restoreMotion(current, true, current.view.failureMessage ?? 'Study did not open. Reload the preview to try again.');
        return;
      }
      loading.hidden = true;
    } catch (error) {
      if (current && study !== current) return;
      if (current) restoreMotion(current, true,
        'Study did not open. The Study view could not load. Reload the preview, then select Open Study to retry.');
      else setText(studyStatus, 'Study did not open. Motion could not stop safely. Return to Motion and stop it before trying again.');
      diagnose(error);
    }
  }

  const visibilityChanged = () => { void updateLive(); };
  const pageHidden = () => {
    live = { active: false, sessionToken: live.sessionToken };
    if (study) restoreMotion(study, false);
    else void updateLive();
  };
  for (const input of [opacity, quality, muscles, style]) input.addEventListener('change', visibilityChanged);
  joints.addEventListener('change', () => { if (!joints.checked) bridge.retireJointLabels?.(); });
  body.addEventListener('change', () => {
    if (!body.checked) budgetTier = null;
    void updateLive();
  });
  resumeReference.addEventListener('click', () => {
    if (resumeReference.disabled || budgetTier !== 'suspended' || !body.checked) return;
    budgetTier = null;
    void updateLive();
    body.focus();
  });
  studyButton.addEventListener('click', openStudy);
  closeButton.addEventListener('click', () => restoreMotion(study));
  dialog.addEventListener('cancel', event => { event.preventDefault(); restoreMotion(study); });
  dialog.addEventListener('close', () => { if (!dialog.open) restoreMotion(study); });
  doc.addEventListener('visibilitychange', visibilityChanged);
  doc.defaultView?.addEventListener('pagehide', pageHidden);
  void updateLive();
  return Object.freeze({
    get blocksCamera() { return interlock.blocksCamera; },
    get ready() { return workAllowed() && bridge.ready; },
    get wantsJointLabels() { return joints.checked === true && workAllowed() && bridge.ready; },
    sync(state) {
      if (disposed) return Promise.resolve(false);
      live = { active: state.active === true, sessionToken: state.sessionToken };
      return updateLive();
    },
    offerBody(frame) { if (workAllowed()) bridge.offerBody(frame); },
    retireJointLabels() { bridge.retireJointLabels?.(); },
    render(nowMs) { if (workAllowed()) bridge.render(nowMs); },
    dispose() {
      if (disposed) return;
      disposed = true;
      finishTiming(true);
      doc.removeEventListener('visibilitychange', visibilityChanged);
      doc.defaultView?.removeEventListener('pagehide', pageHidden);
      restoreMotion(study, false);
      bridge.dispose();
      ownStyle.remove();
      studyStyle?.remove();
      region.remove();
    },
  });
}

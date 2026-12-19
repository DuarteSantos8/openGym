import { requireProfile } from './ironvane-profile.mjs';
/**
 * KineLab Motion 2.0 — Motion Intelligence Studio
 * Main application orchestrator connecting tracking, filtering, biomechanics,
 * modular exercise recognition, real-time overlays, settings, and session analytics.
 */

import { mountZoom } from './tracking/camera-zoom.mjs';
import { subjectBounds, followTransform } from './tracking/auto-frame.mjs';
import { PoseContinuity } from './tracking/pose-continuity.mjs';
import { ExposureAdapter } from './tracking/exposure-adapter.mjs';
import { JointAngleStabilizer } from './precision/joint-angle-stabilizer.mjs';
import { restartObservedMovement } from './precision/exercise-observation.mjs';
import { GuidedRomController } from './ui/guided-rom.mjs';
import { ANGLE_DEFINITIONS, SKELETON_CONNECTIONS } from './pose-math.mjs';
import {
  getJointAngles,
  getJointAngles3D,
  trackingStatus,
  calculateTrunkAngle,
  calculateTrunkAngle3D,
  calculateShankAngle,
  calculateShankAngle3D,
  evaluateSquatBiomechanics,
  selectBilateralAngle,
  bilateralSide,
} from './biomechanics/angle-calculations.mjs';
import { ViewOrientationEstimator, blendAnglesByView } from './biomechanics/view-orientation.mjs';
import { computeFrameAngles, lungeProjectionRisks } from './biomechanics/frame-angles.mjs';
import { WorldPoseFilter } from './filters/world-pose-filter.mjs';
import { defaultFramingAssistant, FramingCoach } from './tracking/framing-assistant.mjs';
import { analyzeSymmetry } from './biomechanics/symmetry-analyzer.mjs';
import { PoseFilter } from './filters/pose-filter.mjs';
import { KinematicBoneFilter } from './filters/kinematic-filter.mjs';
import { PoseInterpolator } from './filters/pose-interpolator.mjs';
import { PerformanceMonitor } from './tracking/performance-monitor.mjs';
import { supportsVideoFrameCallback, selectFrameTime, missedFrames, FrameSampler } from './tracking/frame-clock.mjs';
import { isLikelyMobile, resolveModelChoice, modelPreferenceAfterFallback } from './tracking/device-profile.mjs';
import { DeviceLevel, correctImageRoll, correctWorldRoll } from './tracking/device-level.mjs';
import { setAngleConvention, getAngleConvention, formatAngle, angleLabel } from './biomechanics/angle-convention.mjs';
import { angleReliability } from './biomechanics/angle-reliability.mjs';
import { AdaptiveController } from './tracking/adaptive-controller.mjs';
import { MediaPipeRunner, SDK_VERSION } from './tracking/mediapipe-runner.mjs';
import { OverlayRenderer } from './overlays/overlay-renderer.mjs';
import { defaultExerciseRegistry } from './exercises/exercise-registry.mjs';
import { defaultSettingsManager } from './settings/settings-manager.mjs';
import { SessionRecorder } from './sessions/session-recorder.mjs';
import { defaultSessionStorage } from './sessions/session-storage.mjs';
import { TimelinePlayer } from './sessions/timeline-player.mjs';
import { ChartRenderer } from './sessions/chart-renderer.mjs';
import { exportToCSV, exportToJSON, exportRepsToCSV, downloadFile, downloadBlob } from './sessions/export-helpers.mjs';
import {
  buildBundle, bundleToBlob, bundleFilename, parseBundleFile, planImport,
  importBundle, describeImportSummary, CONTINUITY_NOTICE_KEY, MAX_SESSIONS,
} from './sessions/continuity-bundle.mjs';
import { STORAGE_KEY as SETTINGS_STORAGE_KEY } from './settings/settings-schema.mjs';
import { RepTracker, analyzeReps, summarizeSession, profileFor, countedReps } from './exercises/rep-analysis.mjs';
import { offlineSessionFrames } from './sessions/offline-analysis.mjs';
import { saveRecording } from './sessions/save-recording.mjs';
import { compareSessions } from './sessions/session-compare.mjs';
import { defaultAudioSynthesizer } from './integrations/audio-cues.mjs';
import { defaultVideoStore } from './sessions/video-store.mjs';
import { readAnatomySurfaceAuthorization } from './anatomy/preview-gate.mjs';
import { anatomyLockReason, isAnatomyCapabilityAvailable, resolveAnatomyCapabilities, ANATOMY_CAPABILITIES } from './anatomy/capability-gate.mjs';
import { PrecisionEngine } from './precision/precision-engine.mjs';
import { assessImageQuality, scheduleLighting, previewTone, previewBackground } from './precision/image-quality.mjs';
import { enhanceFrame } from './precision/image-enhance.mjs';
import { CalibrationCheck } from './precision/calibration-check.mjs';
import { measurementKind, frameAngleSource } from './precision/measurement-gate.mjs';
import { buildConstraintLadder, acquireCamera, tuneTrack, describeCapture, CadenceMeter } from './tracking/camera-acquisition.mjs';

import { mountRecovery, recoveryBlocks } from './tracking/leg-recovery.mjs';
import { mountPair } from './paired/panel.mjs';
import { PortablePanel, bindReview, showMovementReport } from './ui/portable-panel.mjs';
const el = id => document.getElementById(id);

// DOM Elements
const nodes = {
  // Stage & Video
  video: el('camera-video'),
  canvas: el('pose-canvas'),
  anatomyCanvas: el('anatomy-canvas'),
  stage: el('video-stage'),
  followLayer: el('follow-layer'),
  empty: el('stage-empty'),
  startBtn: el('start-button'),
  stopBtn: el('stop-button'),
  flipBtn: el('switch-button'),
  recordBtn: el('record-button'),
  includeVideo: el('include-video'),
  recIndicator: el('recording-indicator'),
  recTimer: el('rec-timer'),
  captureLabel: el('capture-label'),
  trackingPill: el('tracking-pill'),
  message: el('app-message'),

  // HUD
  hudState: el('hud-state'),
  hudAngleMode: el('hud-angle-mode'),
  inferenceFps: el('inference-fps'),
  modelName: el('model-name'),
  latencyDisplay: el('latency-display'),
  renderFps: el('render-fps'),
  droppedFrames: el('dropped-frames'),
  e2eLatency: el('e2e-latency'),

  // Quick Controls
  analysisMode: el('analysis-mode'),
  modelChoice: el('model-choice'),
  showAngles: el('show-angles'),
  showArcs: el('show-arcs'),

  // Telemetry & Insight
  angleDimToggle: el('angle-dim-toggle'),
  dimAuto: el('dim-auto'),
  dim3d: el('dim-3d'),
  dim2d: el('dim-2d'),
  telemetryNote: el('telemetry-note'),
  angleList: el('angle-list'),
  insightTitle: el('insight-title'),
  exerciseBadge: el('exercise-badge'),
  repCount: el('rep-count'),
  repUnitLabel: el('rep-unit-label'),
  dynamicTelemetry: el('dynamic-telemetry'),
  feedback: el('squat-feedback'),
  resetReps: el('reset-reps'),
  symmetryGrid: el('symmetry-grid'),
  overallSymBadge: el('overall-sym-badge'),

  // Settings Modal
  openSettingsBtn: el('open-settings'),
  closeSettingsBtn: el('close-settings'),
  settingsDialog: el('settings-dialog'),
  resetDefaultsBtn: el('reset-defaults-btn'),
  clearAllSessionsBtn: el('clear-all-sessions-btn'),
  storageEstimateLabel: el('storage-estimate-label'),

  // Settings Inputs
  cfgCameraFacing: el('cfg-camera-facing'),
  cfgCameraMirror: el('cfg-camera-mirror'),
  cfgCameraRes: el('cfg-camera-res'),
  cfgTrackModel: el('cfg-track-model'),
  cfgTrackAutoFallback: el('cfg-track-autofallback'),
  cfgTrackSmoothing: el('cfg-track-smoothing'),
  cfgTrackConfidence: el('cfg-track-confidence'),
  cfgTrackAngleDim: el('cfg-track-angledim'),
  cfgTrackLevel: el('cfg-track-level'),
  cfgTrackTiltFix: el('cfg-track-tiltfix'),
  cfgOverlaySkeleton: el('cfg-overlay-skeleton'),
  cfgOverlayJoints: el('cfg-overlay-joints'),
  cfgOverlayLabels: el('cfg-overlay-labels'),
  cfgOverlayArcs: el('cfg-overlay-arcs'),
  cfgOverlayTrails: el('cfg-overlay-trails'),
  cfgOverlayPredict: el('cfg-overlay-predict'),
  cfgOverlayConvention: el('cfg-overlay-convention'),
  cfgOverlayDirection: el('cfg-overlay-direction'),
  cfgOverlaySymHud: el('cfg-overlay-symhud'),
  cfgOverlayGhost: el('cfg-overlay-ghost'),
  cfgExerciseSensitivity: el('cfg-exercise-sensitivity'),
  cfgExerciseAudio: el('cfg-exercise-audio'),
  cfgExerciseVoice: el('cfg-exercise-voice'),

  // Segment Metrics
  valTrunkLean: el('val-trunk-lean'),
  valShankTilt: el('val-shank-tilt'),
  valSquatAlign: el('val-squat-align'),

  // Analytics & Replay Drawer
  openRecordingsBtn: el('open-recordings'),
  closeAnalyticsBtn: el('close-analytics'),
  analyticsDrawer: el('analytics-drawer'),
  sessionCountBadge: el('session-count-badge'),
  activeSessionTitle: el('active-session-title'),
  sessionSelectTop: el('session-select-top'),
  workoutResultsCard: el('workout-results-card'),
  resExerciseTag: el('res-exercise-tag'),
  resTimestamp: el('res-timestamp'),
  resRepCount: el('res-rep-count'),
  resDuration: el('res-duration'),
  resPeakAngle: el('res-peak-angle'),
  resSymmetry: el('res-symmetry'),
  replayVideo: el('replay-video'),
  replayCanvas: el('replay-canvas'),
  replayNoVideo: el('replay-no-video'),
  playPauseBtn: el('play-pause-btn'),
  stepBackBtn: el('step-back-btn'),
  stepFwdBtn: el('step-fwd-btn'),
  timelineTime: el('timeline-time'),
  timelineScrubber: el('timeline-scrubber'),
  chartCanvas: el('analytics-chart'),
  chartJointSelect: el('chart-joint'),
  savedSessionsList: el('saved-sessions-list'),
  exportJsonBtn: el('export-json-btn'),
  exportCsvBtn: el('export-csv-btn'),
  exportRepsBtn: el('export-reps-btn'),
  repLog: el('rep-log'),
  repLogLast: el('rep-log-last'),
  repLogSummary: el('rep-log-summary'),
  resAvgRom: el('res-avg-rom'),
  resTempo: el('res-tempo'),
  resTempoLabel: el('res-tempo-label'),
  resQuality: el('res-quality'),
  setGhostBtn: el('set-ghost-btn'),
  deleteSessionBtn: el('delete-session-btn'),
  moduleNavAnatomy: el('module-nav-anatomy'),
  continuityBanner: el('continuity-banner'),
  continuityBannerDismiss: el('continuity-banner-dismiss'),
  exportAllBtn: el('export-all-btn'),
  exportAllVideos: el('export-all-videos'),
  importBundleBtn: el('import-bundle-btn'),
  importBundleFile: el('import-bundle-file'),
  importBundleSettings: el('import-bundle-settings'),
  continuityStatus: el('continuity-status'),

  // Measurement quality & setup check
  precisionMode: el('precision-mode'),
  precisionModeNote: el('precision-mode-note'),
  qualityLevel: el('quality-level'),
  qualityLighting: el('quality-lighting'),
  qualityCamera: el('quality-camera'),
  qualityModel: el('quality-model'),
  qualityKind: el('quality-kind'),
  qualityFrames: el('quality-frames'),
  qualityNote: el('quality-note'),
  calibrationBtn: el('calibration-button'),
  calibrationDialog: el('calibration-dialog'),
  calibrationClose: el('calibration-close'),
  calibrationRetry: el('calibration-retry'),
  calibrationTitle: el('calibration-title'),
  calibrationCountdown: el('calibration-countdown'),
  calibrationStatus: el('calibration-status'),
  calibrationList: el('calibration-list'),
  anatomyLockNote: el('anatomy-lock-note'),
};

// Subsystem Instances
const settings = defaultSettingsManager;
const filter = new PoseFilter();
const worldFilter = new WorldPoseFilter();
const kinematicFilter = new KinematicBoneFilter();
// Separate bone-length state for the unfiltered angles recorded for offline re-analysis.
const rawKinematicFilter = new KinematicBoneFilter();
const viewEstimator = new ViewOrientationEstimator();
const repTracker = new RepTracker();
const interpolator = new PoseInterpolator({ lambda: 32.0 });
const perf = new PerformanceMonitor();
const adaptive = new AdaptiveController();
const runner = new MediaPipeRunner();
const deviceLevel = new DeviceLevel();
// Decides per frame whether the pose counts as a measurement (precision/precision-engine.mjs).
const precision = new PrecisionEngine(settings.get().tracking.precisionMode);
const cadence = new CadenceMeter();
const continuity = new PoseContinuity({ holdMs: 250 });
const angleGuard = new JointAngleStabilizer();
const exposure = new ExposureAdapter();
const guidedRom = new GuidedRomController({ document });
// A/B switch for the inference input: ?input=direct feeds the <video> straight to the GPU
// delegate (no 2D-canvas downscale); compare the E2E figure in the HUD against the default.
{
  const inputPreset = new URLSearchParams(globalThis.location?.search ?? '').get('input');
  if (inputPreset) runner.setInferencePreset(inputPreset);
}
const overlay = new OverlayRenderer(nodes.canvas);
const replayOverlay = new OverlayRenderer(nodes.replayCanvas);
const recorder = new SessionRecorder();
const storage = defaultSessionStorage;
const videoStore = defaultVideoStore;
const player = new TimelinePlayer();
const chart = new ChartRenderer(nodes.chartCanvas);
const audio = defaultAudioSynthesizer;
const framingCoach = new FramingCoach();

// Application State
const appState = {
  stream: null,
  active: false,
  starting: false,
  sessionToken: 0,
  raf: 0,
  lastVideoTime: -1,
  lastInferenceAt: -Infinity,
  FRAME_INTERVAL_MS: 28, // High-throughput ~35 FPS real-time motion tracking
  lastAngles: null,
  lastFraming: null,
  lastTilt: null, // { rollDeg, pitchDeg } from the gravity sensor, or null
  lastWorldLandmarks: null,
  lastSmoothedLandmarks: null,
  activeExerciseInstance: null,
  exerciseState: null,
  currentSessionViewing: null,
  recStartTime: 0,
  recTimerInterval: 0,
  stoppingRecording: null,
  videoRequested: false,
  fallbackSessionToken: null, // camera session whose faster-model fallback is loading
  lastUiAt: -Infinity, // DOM telemetry is throttled; pose math still runs every frame
  lastView: null,
  lastHasWorld: false, // world landmarks were available for the latest frame
  enhancementTesting: false, // an enhancement comparison was running on the previous frame
  useVideoFrameCallback: false, // inference runs per camera frame via requestVideoFrameCallback
  vfcHandle: 0,
  lastPresentedFrames: null,
  frameSampler: null, // FrameSampler: inference cap on camera cadence (set in startCamera)
  lastFrameTime: -Infinity, // MediaPipe VIDEO timestamps must strictly increase, across sessions too
  pendingOverlay: null, // { timeMs, clock } of the newest landmarks not yet drawn
  capture: null, // describeCapture(): what the camera actually delivers
  captureFellBack: false, // a later rung of the capture ladder was used (size refused, or camera busy)
  modelNote: '', // why the running model differs from the one asked for
  enhancerArm: 'none', // enhancement currently installed on the runner
  cameraTone: 'balanced',
  lastQualityAt: -Infinity,
  lastBounds: null,
  calibration: null, // { check, startedAt } while a setup check is running
  lastNoteAt: -Infinity,
  lastHeldAt: -Infinity,
};

/** Overlay extrapolation cap; prediction is reliable only over short horizons. */
const OVERLAY_PREDICTION_MS = 40;

const KNEE_EXERCISES = new Set(['squat', 'sit_to_stand', 'lunge']);
const SHOULDER_EXERCISES = new Set(['shoulder_abduction', 'shoulder_flexion']);
const normalizeExerciseId = id => String(id || '').replace(/-/g, '_');
appState.pair = mountPair(nodes.video);
const cameraZoom = mountZoom(nodes.followLayer, () => {
  precision.restartEnhancementTrial();
  appState.pair.reset();
  appState.recovery.reset();
  resetPoseSource(true);
}, exposure);
appState.recovery = mountRecovery(runner, nodes.video);
appState.portable = new PortablePanel(el('joint-locks'));
appState.cancelReview = bindReview(() => appState.currentSessionViewing, videoStore, () => appState.active || appState.starting);

const UI_INTERVAL_MS = 80; // ~12 Hz is plenty for numbers; avoids rebuilding DOM at inference rate

let lastSubjectAt = -Infinity;

const QUALITY_SAMPLE_MS = 200;
const QUALITY_SAMPLE_WIDTH = 320;
let qualityCanvas = null;
let qualityCtx = null;

/** Judges lighting on a small private copy of the frame. The copy is never shown, recorded or sent. */
function sampleImageQuality(video, bounds, timeMs) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const w = Math.min(QUALITY_SAMPLE_WIDTH, vw);
  const h = Math.max(8, Math.round(w * vh / vw));
  try {
    if (!qualityCanvas) {
      qualityCanvas = document.createElement('canvas');
      qualityCtx = qualityCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (qualityCanvas.width !== w || qualityCanvas.height !== h) {
      qualityCanvas.width = w;
      qualityCanvas.height = h;
    }
    qualityCtx.drawImage(video, 0, 0, w, h);
    const quality = assessImageQuality(qualityCtx.getImageData(0, 0, w, h).data, w, h, { subjectBox: bounds });
    appState.cameraTone = previewTone(quality, appState.cameraTone);
    precision.noteImageQuality(quality);
    // Compare image transforms under one camera exposure. A successful hardware
    // adjustment invalidates that comparison, even if the luma change is small.
    if (!cameraZoom.busy && precision.profile.responsiveLighting && precision.enhancementState !== 'testing') {
      const revision = exposure.revision, token = appState.sessionToken;
      void exposure.update(quality, timeMs).then(() => {
        if (token === appState.sessionToken && precision.profile.responsiveLighting && exposure.revision !== revision) {
          precision.restartEnhancementTrial();
        }
      });
    }
  } catch {
    // Lighting stays "not checked"; tracking does not depend on it.
  }
}

/** Installs an evaluated lighting transform on the dedicated inference copy only. */
function syncEnhancer() {
  const arm = precision.enhancementArm;
  if (arm === appState.enhancerArm) return;
  appState.enhancerArm = arm;
  runner.setEnhancer(arm === 'none' ? null : (image) => {
    const quality = precision.toneQuality ?? precision.imageQuality ?? {};
    enhanceFrame(image.data, image.width, image.height, arm, quality.meanLuma ?? 128, quality);
  });
}

/** The starting model depends on the mode, so a live session restarts once per mode change. */
function queueModeRestart() {
  if (!appState.active || appState.modeRestartQueued) return;
  appState.modeRestartQueued = true;
  queueMicrotask(() => {
    appState.modeRestartQueued = false;
    if (!appState.active) return;
    announce(`Measurement mode changed to ${precision.profile.label}. Restarting camera…`);
    stopCamera();
    void startCamera(); // reports its own failures
  });
}

/** Applies the saved measurement mode to the engine, the runner and the performance controller. */
function applyPrecisionMode() {
  const profile = precision.setMode(settings.get().tracking.precisionMode);
  precision.setExercise(normalizeExerciseId(settings.get().exercise.activeExercise), SHOULDER_EXERCISES);
  runner.setMinSubjectPx(profile.minSubjectPx);
  runner.setEnhancementMaxHeight(profile.responsiveLighting ? 720 : 480);
  angleGuard.reset();
  continuity.reset();
  adaptive.configure(profile.controller);
  appState.enhancerArm = 'none';
  runner.setEnhancer(null);
  if (nodes.precisionMode) nodes.precisionMode.value = precision.mode;
  const profileBadge = el('release-profile-badge');
  if (profileBadge) profileBadge.textContent = profile.label;
  if (nodes.precisionModeNote) nodes.precisionModeNote.textContent = `${profile.label}: ${profile.description} Changing the mode restarts the camera.`;
}

const setText = (node, text) => {
  if (node && node.textContent !== text) node.textContent = text;
};
const LIGHTING_TEXT = { good: 'Good', fair: 'Usable', poor: 'Poor', unknown: 'Not checked' };
const ENHANCEMENT_TEXT = {
  off: '', waiting: '', testing: ' · testing enhancement',
  on: ' · enhancement on (model confidence improved)', 'not-helpful': ' · enhancement tested, no gain, off',
};

/** What kind of quantity the displayed angles are: planar, estimated 3D, or a blend of both. */
function angleKindLabel(mode, view) {
  // Only knee and hip angles are ever taken from the image plane in auto mode; shoulder and
  // elbow angles always come from estimated depth (biomechanics/view-orientation.mjs).
  const planarCapable = ['Knee', 'Hip'].includes(repTracker.profile?.joint ?? 'Knee');
  // Without world landmarks every angle falls back to the image plane, whatever the mode.
  const source = frameAngleSource({ mode, sagittal2DWeight: view?.sagittal2DWeight, planarCapable, hasWorld: appState.lastHasWorld });
  return measurementKind(source)?.label ?? '—';
}

/** Panel and setup-check rendering must never stop the camera: a failure here is not an inference failure. */
function safeUi(fn) {
  try { fn(); } catch (error) { console.warn('Quality UI update failed:', error); }
}

/** Compact live panel: categories and reasons in words. Nothing here is an accuracy figure. */
function renderQualityPanel(mode = settings.get().tracking.angleDimension, view = appState.lastView) {
  if (!nodes.qualityLevel) return;
  if (!appState.active) {
    nodes.qualityLevel.dataset.level = 'waiting';
    setText(nodes.qualityLevel, 'Camera off');
    setText(nodes.qualityLighting, 'Not checked');
    setText(nodes.qualityCamera, 'Not started');
    setText(nodes.qualityModel, 'Not loaded');
    setText(nodes.qualityKind, '—');
    setText(nodes.qualityFrames, '—');
    setText(nodes.qualityNote, '');
    appState.lastNoteAt = -Infinity;
    nodes.angleList.classList.remove('not-measuring');
    return;
  }
  const s = precision.status();
  nodes.qualityLevel.dataset.level = s.level;
  setText(nodes.qualityLevel, s.levelText);
  setText(nodes.qualityLighting, LIGHTING_TEXT[s.lighting] + ENHANCEMENT_TEXT[s.enhancement]);
  const fps = cadence.fps ?? appState.capture?.reportedFrameRate;
  setText(nodes.qualityCamera, `${appState.capture?.note ?? 'Camera size unknown'}${fps ? ` · ${Math.round(fps)} fps` : ''}` +
    (appState.captureFellBack ? ' · using fallback capture settings' : ''));
  setText(nodes.qualityModel, `${(runner.activeModel ?? '—').toUpperCase()}${appState.modelNote ? ` · ${appState.modelNote}` : ''}`);
  setText(nodes.qualityKind, s.level === 'waiting' ? '—' : angleKindLabel(mode, view));
  const used = s.framesMeasured === null ? null : Math.round(s.framesMeasured * s.frames);
  setText(nodes.qualityFrames, used === null ? '—' : `${used.toLocaleString()} of ${s.frames.toLocaleString()}`);
  const note = s.level === 'good' && !s.reason
    ? (s.lighting === 'good' ? '' : s.lightingGuidance ?? '')
    : [s.reason ? `Not a measurement right now: ${s.reason.toLowerCase()}.` : '', s.lightingGuidance ?? ''].filter(Boolean).join(' ');
  // A reason can flip frame to frame; hold each one long enough to read and to be announced once.
  const nowMs = performance.now();
  if (note !== nodes.qualityNote.textContent && nowMs - appState.lastNoteAt >= NOTE_HOLD_MS) {
    appState.lastNoteAt = nowMs;
    setText(nodes.qualityNote, note);
  }
}
const NOTE_HOLD_MS = 2000;

const CALIBRATION_LEAD_MS = 5000;
const CALIBRATION_SAMPLE_MS = 3000;
const CALIBRATION_STATE_TEXT = { pass: 'OK', adjust: 'Adjust', unknown: 'Not checked' };

function startCalibration() {
  if (!nodes.calibrationDialog) return;
  if (!appState.active) { announce('Start the camera to check your setup.'); return; }
  appState.calibration = {
    startedAt: performance.now(),
    check: new CalibrationCheck({
      recommendedView: appState.activeExerciseInstance?.recommendedCamera ?? 'any',
      minSubjectPx: precision.profile.minSubjectPx,
      threshold: settings.get().tracking.confidenceThreshold,
      // Shoulder movements accept waist-up framing: do not ask for knees and ankles.
      upperBody: SHOULDER_EXERCISES.has(normalizeExerciseId(settings.get().exercise.activeExercise)),
    }),
  };
  // The camera view stays visible while the person walks into position: the countdown is drawn
  // over the video and the results dialog opens only once the check has finished.
  if (nodes.calibrationDialog.open) nodes.calibrationDialog.close();
  announce(`Setup check: get into your starting position and stand still. Checking in ${CALIBRATION_LEAD_MS / 1000} seconds.`);
}

function showCalibrationCountdown(text) {
  if (!nodes.calibrationCountdown) return;
  nodes.calibrationCountdown.hidden = !text;
  setText(nodes.calibrationCountdown, text);
}

function renderCalibration(result) {
  nodes.calibrationList.replaceChildren(...result.items.map((item) => {
    const li = document.createElement('li');
    li.dataset.status = item.status;
    const state = document.createElement('span');
    state.className = 'cal-state';
    state.textContent = CALIBRATION_STATE_TEXT[item.status] ?? item.status;
    const body = document.createElement('span');
    const label = document.createElement('strong');
    label.textContent = item.label;
    body.append(label, item.guidance);
    li.append(state, body);
    return li;
  }));
  const adjust = result.items.filter(i => i.status === 'adjust').map(i => i.label);
  setText(nodes.calibrationStatus, result.ready
    ? 'No setup problems found. Items marked "Not checked" could not be assessed on this device.'
    : `Change the items marked "Adjust" (${adjust.join(', ')}), then check again.`);
  showCalibrationCountdown('');
  nodes.calibrationDialog.showModal();
  nodes.calibrationTitle?.focus();
}

/** Advances a running setup check with this frame; a no-op otherwise. */
function feedCalibration(sample, callNow) {
  const cal = appState.calibration;
  if (!cal) return;
  const elapsed = callNow - cal.startedAt;
  if (elapsed < CALIBRATION_LEAD_MS) {
    showCalibrationCountdown(String(Math.ceil((CALIBRATION_LEAD_MS - elapsed) / 1000)));
  } else if (elapsed < CALIBRATION_LEAD_MS + CALIBRATION_SAMPLE_MS) {
    if (!cal.sampling) { cal.sampling = true; announce('Checking. Hold still.'); }
    showCalibrationCountdown('Hold still');
    cal.check.add(sample);
  } else {
    appState.calibration = null;
    renderCalibration(cal.check.result());
  }
}

function updateAutoFrame(bounds, now, video) {
  const mirrored = video.style.transform === 'scaleX(-1)';
  const aspect = nodes.stage.clientWidth / nodes.stage.clientHeight;
  const transform = followTransform(bounds, video.videoWidth / video.videoHeight, aspect, mirrored);
  if (transform) {
    lastSubjectAt = now;
    const zoom = Number(/scale\(([^)]+)\)/.exec(transform)?.[1]) || 1;
    const previous = Number(/scale\(([^)]+)\)/.exec(nodes.followLayer.style.transform)?.[1]) || 1;
    nodes.followLayer.style.transitionDuration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? '0ms' : zoom < previous ? '120ms' : '600ms';
    nodes.followLayer.style.transform = transform;
  } else if (now - lastSubjectAt > 150) {
    nodes.followLayer.style.transitionDuration = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? '0ms' : '120ms';
    nodes.followLayer.style.transform = '';
  }
}

// UI Angle Row Cache
const angleRows = new Map();
const angleRowLabels = new Map();
for (const def of ANGLE_DEFINITIONS) {
  const row = document.createElement('div');
  row.className = 'angle-row';
  const label = document.createElement('span');
  label.className = 'angle-label';
  label.textContent = def.label;
  const value = document.createElement('span');
  value.className = 'angle-value unavailable';
  value.textContent = '—';
  row.append(label, value);
  nodes.angleList.append(row);
  angleRows.set(def.key, value);
  angleRowLabels.set(def.key, label);
}

/**
 * Applies the angle display convention: row labels and the open results card's peak are
 * reformatted now. A paused replay re-emits its current frame (without seeking, so the
 * video position is kept), so the replay canvas and telemetry redraw together from the
 * selected recording; live values and a running replay follow on their next frame.
 */
function applyAngleConvention(convention) {
  setAngleConvention(convention);
  for (const def of ANGLE_DEFINITIONS) angleRowLabels.get(def.key).textContent = angleLabel(def);
  const peak = appState.resultsPeak;
  if (peak && nodes.resPeakAngle) nodes.resPeakAngle.textContent = peak.deg !== null ? formatAngle(peak.joint, peak.deg) : '—';
  if (player.session && !player.isPlaying) player.notify();
}

/** Recorded [x, y, z, conf] landmarks → objects the reliability checks read. */
function recordedLandmarks(landmarks) {
  if (!Array.isArray(landmarks)) return null;
  return landmarks.map(p => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2], visibility: p[3] ?? 1 } : p));
}

/** Replay telemetry: recorded confidence feeds the reliability flags; no live view estimate. */
function renderReplayTelemetry(frame) {
  renderTelemetry(frame.angles, null, null, true, 640, 480, {
    reliabilityLandmarks: recordedLandmarks(frame.landmarks),
    view: null,
  });
  renderSymmetry(frame.angles);
}

let anatomyBridge = null;
let anatomyFactory; // undefined before import; null while pending, failed, or consumed.
let anatomyDevPreview = null;
let anatomyDevPendingPermissions = 0;
let anatomyTimingTap = null;
let anatomyTimingOverlay = null;
let unwatchCamera = null;
let anatomyStageEpoch = 0;
let replayStageEpoch = 0;
// Only an authorized entry can mark the page: the opt-in loopback server, or
// the dedicated HTTPS cloud preview build on its allowlisted hosts. Neither
// persisted settings nor query strings/fragments can load this surface.
const anatomyDevPage = readAnatomySurfaceAuthorization();

// A source stamp may be slightly ahead of the readback clock. Do not turn
// an unobserved interval into a zero or discard the underlying Motion attempt.
const observedStageMs = value => Number.isFinite(value) && value >= 0 ? value : null;

function openDevelopmentTimingTaps(emit) {
  if (!anatomyDevPage || !appState.active || anatomyTimingTap || typeof emit !== 'function') return null;
  const video = nodes.video;
  const [track] = appState.stream?.getVideoTracks() ?? [];
  if (track?.readyState !== 'live' || !video.videoWidth || !video.videoHeight || !runner.activeModel) return null;
  const identity = { width: video.videoWidth, height: video.videoHeight, cameraHz: readCameraHz(),
    model: runner.activeModel, delegate: runner.activeDelegate, sdkVersion: SDK_VERSION };
  function readCameraHz() {
    // Track settings are an observed format, not a measurement of frame cadence.
    try {
      const hz = track.getSettings?.()?.frameRate;
      return Number.isFinite(hz) && hz > 0 ? hz : null;
    } catch { return null; }
  }
  const tap = {
    identity, attemptId: 0, changed: false,
    record(kind, data) {
      if (anatomyTimingTap !== tap) return;
      try { emit(kind, data); } catch { release(); } // A diagnostics sink must never stop Motion.
    },
    checkIdentity() {
      if (anatomyTimingTap !== tap || tap.changed) return;
      if (video.videoWidth !== identity.width || video.videoHeight !== identity.height ||
          runner.activeModel !== identity.model || runner.activeDelegate !== identity.delegate ||
          readCameraHz() !== identity.cameraHz) invalidate();
    },
    invalidate,
  };
  function invalidate() {
    if (tap.changed) return;
    tap.changed = true;
    tap.record('identity-changed');
  }
  function release() {
    if (anatomyTimingTap !== tap) return;
    anatomyTimingTap = null;
    anatomyTimingOverlay = null;
  }
  anatomyTimingTap = tap;
  return { identity, checkIdentity: tap.checkIdentity, release };
}

function mayPresentReplay(epoch) {
  return !anatomyDevPage || (epoch === anatomyStageEpoch && !anatomyDevPreview?.blocksCamera);
}

function reportAnatomyError(error) {
  try { console.warn('Anatomy preview unavailable:', error); } catch { /* Diagnostics only. */ }
}

function disableAnatomyBridge(error) {
  const bridge = anatomyBridge;
  anatomyBridge = null;
  if (anatomyDevPreview === bridge) anatomyDevPreview = null;
  try { bridge?.dispose(); } catch (cleanupError) { reportAnatomyError(cleanupError); }
  if (nodes.anatomyCanvas) nodes.anatomyCanvas.hidden = true;
  reportAnatomyError(error);
}

function syncAnatomy() {
  try {
    const { active, sessionToken } = appState;
    if (anatomyDevPage) {
      void anatomyDevPreview?.sync({ active, sessionToken });
      return;
    }
    const config = settings.get().anatomy;
    if (!anatomyBridge) {
      if (active !== true || config?.enabled !== true || config.mode !== 'anatomy' ||
          !nodes.anatomyCanvas || !nodes.video) return;
      if (anatomyFactory === undefined) {
        anatomyFactory = null;
        void import('./anatomy/app-bridge.mjs').then(({ createAnatomyAppBridge }) => {
          if (typeof createAnatomyAppBridge !== 'function') throw new TypeError('Missing Anatomy app bridge');
          anatomyFactory = createAnatomyAppBridge;
          syncAnatomy(); // The camera generation or opt-in may have changed while loading.
        }).catch(reportAnatomyError);
      }
      if (!anatomyFactory) return;
      const createBridge = anatomyFactory;
      anatomyFactory = null;
      // Deliberately no renderer factory in this candidate.
      anatomyBridge = createBridge({ canvas: nodes.anatomyCanvas, video: nodes.video, onError: reportAnatomyError });
    }
    void anatomyBridge.sync({ active, sessionToken, config });
  } catch (error) {
    disableAnatomyBridge(error);
  }
}

applyAngleConvention(settings.get().overlays.angleConvention);
settings.subscribe(cfg => {
  anatomyTimingTap?.invalidate();
  if (cfg?.overlays?.angleConvention && cfg.overlays.angleConvention !== getAngleConvention()) {
    applyAngleConvention(cfg.overlays.angleConvention);
    anatomyDevPreview?.retireJointLabels();
  }
  syncAnatomy();
});

function announce(message, isError = false) {
  nodes.message.textContent = message;
  nodes.message.classList.toggle('is-error', isError);
}

function updateTrackingHUD(status, framing = null, bodyLock = 'lost') {
  let text = status === 'good' ? 'Body visible · Tracking stable'
    : status === 'partial' ? 'Partial body · Angles may be missing'
    : status === 'lost' ? 'Move into frame · Full body needed'
    : 'Waiting for camera';

  let hudText = status === 'good' ? 'TRACKING' : status === 'partial' ? 'PARTIAL' : status === 'lost' ? 'NO POSE' : 'STANDBY';

  if (framing && framing.status && framing.status !== 'optimal') {
    text = framing.guidance;
    if (status === 'good') {
      hudText = 'ADJUST';
    }
  }

  if (bodyLock === 'visible' && framing?.missingSegments?.includes('lowerBody')) {
    hudText = 'UPPER BODY';
    text = 'Upper body tracked · Clear the view from hips to feet';
  } else if (status === 'lost' && bodyLock !== 'lost') {
    hudText = bodyLock === 'visible' ? 'PARTIAL' : 'REACQUIRING';
    if (!framing || framing.status === 'optimal') text = 'Keep the moving joint in view';
  }
  nodes.trackingPill.lastChild.textContent = text;
  nodes.trackingPill.classList.toggle('is-good', status === 'good' && (!framing || framing.status === 'optimal'));
  nodes.trackingPill.classList.toggle('is-warning', status === 'partial' || status === 'lost' || Boolean(framing && framing.status !== 'optimal'));
  nodes.hudState.textContent = hudText;
}

const ANGLE_MODES = ['auto', '3d', '2d'];

function updateAngleDimUI(dimension = 'auto', view = null) {
  const mode = ANGLE_MODES.includes(dimension) ? dimension : 'auto';
  if (nodes.hudAngleMode) {
    nodes.hudAngleMode.textContent = mode === 'auto' ? 'AUTO VIEW' : mode === '3d' ? '3D METRIC' : '2D ANGLES';
  }
  nodes.dimAuto?.classList.toggle('active', mode === 'auto');
  nodes.dim3d?.classList.toggle('active', mode === '3d');
  nodes.dim2d?.classList.toggle('active', mode === '2d');
  if (nodes.telemetryNote) {
    if (mode === 'auto') {
      const yaw = view?.yawDeg;
      const source = !Number.isFinite(yaw) ? '' : view.sagittal2DWeight >= 0.5
        ? ` · body ~${Math.round(yaw)}° from side-on → knee/hip from precise 2D image`
        : ` · body ~${Math.round(yaw)}° from side-on → knee/hip from 3D world`;
      nodes.telemetryNote.textContent = `Auto: 2D image angles in side views, 3D world angles when turned oblique${source}.`;
    } else {
      nodes.telemetryNote.textContent = mode === '3d'
        ? '3D world angles from pelvis-centred coordinates. No foreshortening, but monocular depth is noisy.'
        : 'Projected 2D angles on the camera plane. Most precise side-on; foreshortened when oblique.';
    }
  }
  if (nodes.cfgTrackAngleDim) {
    nodes.cfgTrackAngleDim.value = mode;
  }
}

function renderTelemetry(angles, smoothedLandmarks = null, worldLandmarks = null, use3DSegments = true, width = 640, height = 480, {
  reliabilityLandmarks = smoothedLandmarks,
  view = appState.lastView,
} = {}) {
  const reliability = angleReliability(angles, reliabilityLandmarks, view);
  for (const def of ANGLE_DEFINITIONS) {
    const valueEl = angleRows.get(def.key);
    const measured = angles?.[def.key];
    valueEl.textContent = formatAngle(def.key, measured);
    valueEl.classList.toggle('unavailable', !Number.isFinite(measured));
    const rel = reliability[def.key];
    valueEl.parentElement.classList.toggle('is-uncertain', Boolean(rel?.low));
    valueEl.parentElement.title = rel?.reason ?? '';
  }

  // Segment angles (Trunk & Shank) and Squat Alignment Evaluation. Phone roll adds 1:1 to
  // angles measured against the image vertical; optionally undo it (beta).
  const cfg = settings.get();
  const roll = cfg.tracking.tiltCorrection ? appState.lastTilt?.rollDeg : null;
  if (Number.isFinite(roll)) {
    smoothedLandmarks = correctImageRoll(smoothedLandmarks, roll, width, height, cfg.camera.facingMode);
    worldLandmarks = correctWorldRoll(worldLandmarks, roll, cfg.camera.facingMode);
  }
  const trunk = use3DSegments && worldLandmarks
    ? calculateTrunkAngle3D(worldLandmarks)
    : calculateTrunkAngle(smoothedLandmarks, width, height);
  // Measure the shank on the more visible side; the occluded leg is unreliable side-on.
  const shankSide = bilateralSide(angles, smoothedLandmarks, 'Knee') === 'right' ? 'right' : 'left';
  const shank = use3DSegments && worldLandmarks
    ? calculateShankAngle3D(worldLandmarks, shankSide)
    : calculateShankAngle(smoothedLandmarks, width, height, shankSide);

  if (nodes.valTrunkLean) {
    nodes.valTrunkLean.textContent = Number.isFinite(trunk) ? `${Math.round(trunk)}°` : '—';
  }
  if (nodes.valShankTilt) {
    nodes.valShankTilt.textContent = Number.isFinite(shank) ? `${Math.round(shank)}°` : '—';
  }
  if (nodes.valSquatAlign) {
    const knee = selectBilateralAngle(angles, smoothedLandmarks, 'Knee');
    const evalResult = evaluateSquatBiomechanics({ kneeAngle: knee, trunkAngle: trunk, shankAngle: shank });
    nodes.valSquatAlign.textContent = evalResult.alignmentScore;
    nodes.valSquatAlign.classList.toggle('warn', evalResult.alignmentScore === 'TORSO LEAN');
  }
  const baselineEl = document.getElementById('baseline-deviation');
  if (baselineEl) {
    const baseline = settings.get().exercise.baseline;
    const knee = [angles?.leftKnee, angles?.rightKnee].filter(Number.isFinite);
    const hip = [angles?.leftHip, angles?.rightHip].filter(Number.isFinite);
    if (baseline && knee.length && hip.length) {
      // Flexion runs opposite to the interior angle, so its deltas flip sign.
      const k = getAngleConvention() === 'clinical' ? -1 : 1;
      const dKnee = Math.round(k * (knee.reduce((s, v) => s + v, 0) / knee.length - baseline.standingKneeDeg) * 10) / 10;
      const dHip = Math.round(k * (hip.reduce((s, v) => s + v, 0) / hip.length - baseline.standingHipDeg) * 10) / 10;
      baselineEl.textContent = `Baseline Δ knee ${dKnee > 0 ? '+' : ''}${dKnee}° · hip ${dHip > 0 ? '+' : ''}${dHip}°`;
    } else {
      baselineEl.textContent = baseline ? 'Baseline Δ — (angles unavailable)' : '';
    }
  }
}

function renderSymmetry(angles) {
  const cfg = settings.get();
  if (!cfg.overlays.showSymmetryHUD) return;

  const report = analyzeSymmetry(angles);
  nodes.symmetryGrid.innerHTML = '';

  for (const [id, data] of Object.entries(report.pairs)) {
    const row = document.createElement('div');
    row.className = 'sym-row';
    const label = document.createElement('span');
    label.className = 'sym-label';
    label.textContent = data.label;

    const valGroup = document.createElement('span');
    valGroup.className = 'sym-vals';

    const lText = formatAngle(id, data.left);
    const rText = formatAngle(id, data.right);
    valGroup.textContent = `L: ${lText} / R: ${rText}`;

    if (Number.isFinite(data.diffDeg)) {
      const diffSpan = document.createElement('span');
      diffSpan.className = `sym-diff ${data.isSymmetric ? '' : 'asym'}`;
      diffSpan.textContent = `Δ${data.diffDeg}°`;
      valGroup.appendChild(diffSpan);
    }

    row.append(label, valGroup);
    nodes.symmetryGrid.append(row);
  }

  if (report.overallAsymmetryDeg !== null) {
    const isGood = report.overallAsymmetryDeg <= 10.0;
    nodes.overallSymBadge.textContent = isGood ? 'BALANCED' : `ASYM ±${report.overallAsymmetryDeg}°`;
    nodes.overallSymBadge.classList.toggle('is-asym', !isGood);
  } else {
    nodes.overallSymBadge.textContent = 'NO DATA';
    nodes.overallSymBadge.classList.remove('is-asym');
  }
}

function renderDynamicTelemetry(items) {
  nodes.dynamicTelemetry.innerHTML = '';
  for (const item of items) {
    const div = document.createElement('div');
    div.className = 'dyn-item';
    const lbl = document.createElement('span');
    lbl.className = 'dyn-label';
    lbl.textContent = item.label;
    const val = document.createElement('span');
    val.className = 'dyn-val';
    val.textContent = item.value;
    div.append(lbl, val);
    nodes.dynamicTelemetry.append(div);
  }
}

const fmtSec = ms => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : '--');

function resetRepLog(exerciseId) {
  repTracker.reset(exerciseId);
  if (nodes.repLog) {
    nodes.repLog.hidden = true;
    nodes.repLogLast.textContent = '';
    nodes.repLogSummary.textContent = '';
  }
}

/** Live per-rep line: ROM, tempo and confidence of the rep that just finished. */
function renderRepLog(rep) {
  const profile = repTracker.profile;
  if (!nodes.repLog || !profile || !rep) return;
  const [p1, p2] = profile.phases;
  nodes.repLogLast.replaceChildren();
  nodes.repLogLast.append(`Rep ${rep.index} · ROM ${Math.round(rep.romDeg)}° · ${p1} ${fmtSec(rep.phase1Ms)} / ${p2} ${fmtSec(rep.phase2Ms)} `);
  const flag = document.createElement('span');
  flag.className = rep.quality === 'ok' ? 'rep-ok' : 'rep-flag';
  flag.textContent = rep.quality === 'ok' ? '✓' : '⚠ low confidence';
  nodes.repLogLast.append(flag);
  const s = repTracker.summary();
  nodes.repLogSummary.textContent = s.reliable
    ? `Avg ROM ${Math.round(s.avgRomDeg)}°${s.romCvPct !== null ? ` (±${Math.round(s.romCvPct)}%)` : ''} · ${p1} ${fmtSec(s.avgPhase1Ms)} / ${p2} ${fmtSec(s.avgPhase2Ms)}${s.repsPerMin !== null ? ` · ${Math.round(s.repsPerMin)}/min` : ''} · ${s.reliable}/${s.total} reliable`
    : `${s.lowConfidence} low-confidence rep${s.lowConfidence === 1 ? '' : 's'} excluded · improve lighting or framing`;
  nodes.repLog.hidden = false;
}

function switchExercise(exerciseId) {
  appState.portable?.reset();
  framingCoach.reset();
  angleGuard.reset();
  continuity.reset();
  guidedRom.reset({ exerciseId, live: appState.active, starting: appState.starting });
  const cfg = settings.update({ exercise: { activeExercise: exerciseId } });
  resetRepLog(exerciseId);
  precision.setExercise(normalizeExerciseId(exerciseId), SHOULDER_EXERCISES);
  if (nodes.analysisMode.value !== exerciseId) nodes.analysisMode.value = exerciseId;

  if (exerciseId === 'free') {
    appState.activeExerciseInstance = null;
    appState.exerciseState = null;
    nodes.insightTitle.textContent = 'Free Tracking';
    nodes.exerciseBadge.textContent = 'EXPLORATION';
    nodes.repCount.textContent = '—';
    nodes.repUnitLabel.textContent = 'FREE MODE';
    nodes.feedback.textContent = 'Free tracking active. Joint angles and skeleton stream live.';
    nodes.dynamicTelemetry.innerHTML = '';
    return;
  }

  const ex = defaultExerciseRegistry.get(exerciseId);
  if (ex) {
    ex.setSensitivity(cfg.exercise.sensitivity);
    appState.activeExerciseInstance = ex;
    appState.exerciseState = ex.createState();
    nodes.insightTitle.textContent = `${ex.name} Monitor`;
    nodes.exerciseBadge.textContent = ex.type.toUpperCase();
    nodes.repCount.textContent = '00';
    nodes.repUnitLabel.textContent = ex.type === 'hold' ? 'SECONDS' : 'REPETITIONS';
    nodes.feedback.textContent = ex.getFeedback(appState.exerciseState);
    renderDynamicTelemetry(ex.getTelemetry(appState.exerciseState));
  }
}

function handleExerciseFrame(landmarks, angles, width, height, timestampMs, trackingQuality, held = false, rejected = false, kneeEstimates = null, summaryAngles = angles, rejectedAngles = []) {
  if (!appState.activeExerciseInstance) return;

  const prevState = appState.exerciseState;
  if (held) {
    if (prevState?.kneeEstimates) appState.exerciseState = { ...prevState, kneeEstimates: null };
    // Not a measurement (precision gate): the movement in progress is neither advanced nor
    // ended by this frame, and the frame is marked so rep depth, ROM and tempo leave it out.
    const settled = repTracker.update({
      angles, landmarks, timestampMs, reps: prevState?.reps ?? 0, status: prevState?.status,
      repSide: prevState?.completedSide, repStartMs: prevState?.completedStartMs, rejected: true,
    });
    if (settled) renderRepLog(settled);
    return;
  }
  const observedState = precision.mode === 'maximum' && rejected && trackingQuality === 'lost'
    ? restartObservedMovement(appState.activeExerciseInstance, prevState) : prevState;
  const nextState = appState.activeExerciseInstance.update(observedState, {
    landmarks,
    angles,
    width,
    height,
    timestampMs,
    trackingQuality,
    kneeEstimates: rejected ? null : kneeEstimates,
  });
  appState.exerciseState = nextState;

  const finishedRep = repTracker.update({
    angles: summaryAngles, landmarks, timestampMs, reps: nextState.reps, status: nextState.status, repSide: nextState.completedSide,
    repStartMs: nextState.completedStartMs, rejected, rejectedAngles,
  });
  if (finishedRep) renderRepLog(finishedRep);

  // Sound cues on rep completion, depth target, or milestone
  if (settings.get().exercise.audioCues) {
    if (nextState.reps > (prevState?.reps ?? 0)) {
      audio.playRepCount();
      audio.speakRep(nextState.reps);
    } else if (nextState.justHitDepth) {
      audio.playDepthTarget();
    } else if (nextState.phase === 'holding' && Math.floor(nextState.currentHoldSec) > Math.floor(prevState?.currentHoldSec ?? 0)) {
      audio.playHoldTick();
    }
  }

  // Update Telemetry Display (throttled, but always on a rep change)
  const repChanged = nextState.reps !== prevState?.reps;
  if (!appState.uiDue && !repChanged) return;
  if (appState.activeExerciseInstance.type === 'hold') {
    nodes.repCount.textContent = String(Math.floor(nextState.currentHoldSec)).padStart(2, '0');
  } else {
    nodes.repCount.textContent = String(nextState.reps ?? 0).padStart(2, '0');
  }

  nodes.feedback.textContent = appState.activeExerciseInstance.getFeedback(nextState);
  renderDynamicTelemetry(appState.activeExerciseInstance.getTelemetry(nextState));
}

// Display loop (requestAnimationFrame): draws the overlay at the display rate. Inference
// runs once per camera frame in onVideoFrame(), or here by polling when the browser
// lacks requestVideoFrameCallback.
function frameLoop(callbackTime) {
  if (!appState.active) return;
  appState.raf = window.requestAnimationFrame(frameLoop);
  perf.recordRenderFrame();
  if (typeof callbackTime === 'number') anatomyTimingTap?.record('render-callback');

  const video = nodes.video;
  let now = performance.now();
  // Poll before drawing so newly measured joints reach this paint on browsers
  // without video frame callbacks. Keep rendering between camera frames.
  if (!appState.useVideoFrameCallback && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.currentTime !== appState.lastVideoTime && now - appState.lastInferenceAt >= appState.FRAME_INTERVAL_MS) {
    appState.lastVideoTime = video.currentTime;
    processFrame(video, now, null);
    if (!appState.active) return;
    now = performance.now();
  }
  const cfg = settings.get();

  // Decoupled 60/120 FPS High-Fluidity Overlay Rendering
  interpolator.setPrediction(cfg.overlays.predictiveOverlay ? OVERLAY_PREDICTION_MS : 0);
  const continuityFrame = precision.mode === 'maximum'
    ? continuity.sample(now, interpolator.step(now))
    : { landmarks: interpolator.step(now), hasStale: false };
  const renderedLandmarks = continuityFrame.landmarks;
  const background = previewBackground(cfg.overlays.background, appState.cameraTone,
    renderedLandmarks && appState.lastAngles && (cfg.overlays.showSkeleton || cfg.overlays.showJointMarkers));
  if (nodes.followLayer.dataset.background !== background) nodes.followLayer.dataset.background = background;
  if (!renderedLandmarks) {
    // No pose in view: clear the last skeleton instead of leaving it frozen on screen.
    overlay.render({ landmarks: null }, {
      showGhost: cfg.overlays.showGhost,
      mirrored: cfg.camera.mirroring === 'on' || (cfg.camera.mirroring === 'auto' && cfg.camera.facingMode === 'user'),
    });
  } else if (appState.lastAngles) {
    const isMirrored = cfg.camera.mirroring === 'on' ||
      (cfg.camera.mirroring === 'auto' && cfg.camera.facingMode === 'user');

    overlay.render({
      landmarks: renderedLandmarks,
      angles: appState.lastAngles,
      timestampMs: now,
      framing: appState.lastFraming,
    }, {
      armObservation: appState.armObservation,
      freeTracking: cfg.exercise.activeExercise === 'free' && !precision.validity?.subjectLost &&
        !precision.validity?.swapped && !precision.validity?.jumps?.length && !precision.validity?.limbChanges?.length,
      angleSize: sizeControl?.value,
      highContrast: contrastControl?.checked,
      showSkeleton: cfg.overlays.showSkeleton,
      showJointMarkers: cfg.overlays.showJointMarkers,
      showDegreeLabels: cfg.overlays.showDegreeLabels && nodes.showAngles.checked,
      showAngleArcs: cfg.overlays.showAngleArcs && nodes.showArcs.checked,
      showMotionTrails: !continuityFrame.hasStale && cfg.overlays.showMotionTrails,
      showDirection: !continuityFrame.hasStale && cfg.overlays.showDirection,
      showGhost: cfg.overlays.showGhost,
      mirrored: isMirrored,
      minVisibility: cfg.tracking.confidenceThreshold,
    });
  }
  if (renderedLandmarks && appState.pendingOverlay) {
    // Capture → overlay drawn (the canvas is composited with this display frame).
    const latency = performance.now() - appState.pendingOverlay.timeMs;
    const clock = appState.pendingOverlay.clock;
    perf.recordPipelineLatency('overlay', latency, clock);
    if (anatomyTimingOverlay) {
      anatomyTimingTap?.record('overlay', { attemptId: anatomyTimingOverlay, clock, ms: observedStageMs(latency) });
      anatomyTimingOverlay = null;
    }
    appState.pendingOverlay = null;
  }
  if (anatomyBridge) {
    try {
      if (anatomyBridge.ready) anatomyBridge.render(now);
    } catch (error) {
      disableAnatomyBridge(error);
    }
  }
}

/** requestVideoFrameCallback handler: runs once per new camera frame. */
function onVideoFrame(token, metadata) {
  // The token stops a callback chain from an earlier camera session.
  if (!appState.active || !appState.useVideoFrameCallback || token !== appState.sessionToken) return;
  const video = nodes.video;
  appState.vfcHandle = video.requestVideoFrameCallback((_, m) => onVideoFrame(token, m));
  perf.recordDroppedFrame(missedFrames(appState.lastPresentedFrames, metadata?.presentedFrames));
  appState.lastPresentedFrames = metadata?.presentedFrames ?? null;
  const now = performance.now();
  cadence.sample(metadata?.presentedFrames, now);
  // Cap on the camera's own cadence (60 fps cameras: every other frame), not callback spacing.
  if (!appState.frameSampler.due(metadata, selectFrameTime(now, metadata).timeMs)) return;
  processFrame(video, now, metadata);
}

/**
 * Runs pose inference and analysis on the current video frame.
 * @param {HTMLVideoElement} video
 * @param {number} callNow performance.now() when processing started (UI throttling)
 * @param {Object|null} metadata VideoFrameCallbackMetadata, or null when polling
 */
function sizeCameraOverlay(width, height) {
  nodes.stage.style.aspectRatio = `${width} / ${height}`;
  nodes.canvas.width = width;
  nodes.canvas.height = height;
}

function resetPoseSource(geometryChanged) {
  appState.portable?.reset();
  filter.reset();
  worldFilter.reset();
  kinematicFilter.reset();
  rawKinematicFilter.reset();
  viewEstimator.reset();
  precision.validator.reset();
  precision.validity = null;
  angleGuard.reset();
  continuity.reset();
  interpolator.reset();
  appState.pendingOverlay = null;
  appState.armObservation = null;
  appState.lastAngles = null;
  if (appState.activeExerciseInstance && (geometryChanged || precision.mode === 'maximum')) {
    appState.exerciseState = restartObservedMovement(appState.activeExerciseInstance, appState.exerciseState);
    repTracker.update({ angles: {}, landmarks: null, timestampMs: appState.lastFrameTime,
      reps: appState.exerciseState.reps ?? 0, status: 'tracking-lost', rejected: true });
  }
  guidedRom.update({ usable: false, rejected: true, angles: {} });
}

function processFrame(video, callNow, metadata) {
  // A phone may change its intrinsic stream dimensions without replacing the track.
  if (!video.videoWidth || !video.videoHeight) return;
  if (nodes.canvas.width !== video.videoWidth || nodes.canvas.height !== video.videoHeight) {
    sizeCameraOverlay(video.videoWidth, video.videoHeight);
    resetPoseSource(true);
    overlay.clear();
    overlay.prevLandmarks = null;
    overlay.prevTimestampMs = null;
    cameraZoom.restore();
  }
  const sessionToken = appState.sessionToken;
  const cfg = settings.get();
  appState.lastInferenceAt = callNow;
  // Pipeline time is the frame's capture time when the browser reports it, so filter dt,
  // rep timing and latency all refer to when the movement happened.
  const frame = selectFrameTime(callNow, metadata, appState.lastFrameTime);
  appState.lastFrameTime = frame.timeMs;
  const now = frame.timeMs;

  const tap = anatomyTimingTap;
  let attempt;
  if (tap) {
    tap.checkIdentity();
    attempt = { attemptId: ++tap.attemptId, clock: frame.clock, detectMs: null, landmarksMs: null,
      poseDetected: false, coreFrame: false, usableCore: false, tracking: null };
  }
  if (callNow - appState.lastQualityAt >= QUALITY_SAMPLE_MS) {
    appState.lastQualityAt = callNow;
    scheduleLighting(appState, () => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !document.hidden) {
        sampleImageQuality(video, appState.lastBounds, performance.now());
      }
    }, window.requestIdleCallback?.bind(window) ?? (fn => window.setTimeout(fn, 0)));
  }
  syncEnhancer();
  const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1;
  const tStart = perf.startInference();
  let smoothedLandmarks, constrainedWorldLandmarks, quality;
  try {
    const rawResult = runner.detectForVideo(video, now);
    perf.endInference(tStart);
    // Integrity checks run on the raw model output; smoothing would hide swaps and jumps.
    precision.validate(rawResult.landmarks, now, cfg.tracking.confidenceThreshold, aspect, perf.lastLatencyMs);
    const landmarksMs = performance.now() - now;
    perf.recordPipelineLatency('landmarks', landmarksMs, frame.clock);
    if (attempt) {
      attempt.detectMs = observedStageMs(perf.lastLatencyMs);
      attempt.landmarksMs = observedStageMs(landmarksMs);
      attempt.poseDetected = !!rawResult.landmarks;
    }

    appState.uiDue = callNow - appState.lastUiAt >= UI_INTERVAL_MS;
    const metrics = perf.getMetrics(appState.uiDue);
    if (appState.uiDue) {
      cameraZoom.observe(precision.validity?.swapped ? null : rawResult.landmarks);
      appState.lastUiAt = callNow;
      nodes.inferenceFps.textContent = perf.displayFps;
      nodes.latencyDisplay.textContent = `${Math.round(metrics.lastLatencyMs)}ms`;
      if (nodes.e2eLatency && metrics.captureToOverlayP50 !== null) {
        nodes.e2eLatency.textContent = `${Math.round(metrics.captureToOverlayP50)}ms`;
        nodes.e2eLatency.title = `Camera → overlay p50 ${metrics.captureToOverlayP50} ms, p95 ${metrics.captureToOverlayP95} ms; ` +
          `camera → landmarks p50 ${metrics.captureToLandmarksP50} ms (clock: ${metrics.latencyClock}). ` +
          'Excludes sensor exposure and display scan-out.';
      }
      if (nodes.renderFps) nodes.renderFps.textContent = String(metrics.renderFps);
      if (nodes.droppedFrames) nodes.droppedFrames.textContent = String(metrics.droppedFrames);
    }

    // Adaptive Performance Check
    adaptive.autoFallbackEnabled = cfg.tracking.autoFallback;
    // Don't let evaluate() consume its one-shot fallback while this session's switch is loading.
    // While enhancement arms are being compared their CPU cost is part of the measured latency;
    // that must not be read as the model being too slow for the device.
    const enhancementTesting = precision.enhancementState === 'testing';
    const comparisonEnded = appState.enhancementTesting && !enhancementTesting;
    appState.enhancementTesting = enhancementTesting;
    if (comparisonEnded) {
      // The latency window and the controller's counters still hold frames taken with the
      // arms being compared. Start both over, so the decision is made on the settled pipeline.
      perf.resetInferenceStats();
      adaptive.configure();
    } else if (appState.fallbackSessionToken !== appState.sessionToken && !enhancementTesting) {
      const adaptEval = adaptive.evaluate(metrics, callNow);
      if (adaptEval.shouldFallback) {
        switchToFallbackModel(adaptEval.reason, adaptEval.nextModel);
      } else if (adaptEval.shouldUpgrade) {
        switchToFallbackModel(adaptEval.reason, adaptEval.nextModel, 'up');
      }
    }

    // 1 Euro and Outlier Filtering on 2D image coordinates
    filter.setVisibilityThreshold(cfg.tracking.confidenceThreshold);
    smoothedLandmarks = filter.filter(rawResult.landmarks, now);

    const bounds = subjectBounds(smoothedLandmarks, cfg.tracking.confidenceThreshold);
    runner.setSubjectExtent(bounds ? bounds.bottom - bounds.top : null);
    appState.lastBounds = bounds;
    if (!cameraZoom.manual) updateAutoFrame(rawResult.landmarks ? bounds : null, now, video);

    // 3D world landmarks: temporal smoothing (depth is the noisiest axis), then
    // the bone-length constraint.
    worldFilter.setVisibilityThreshold(cfg.tracking.confidenceThreshold);
    constrainedWorldLandmarks = rawResult.worldLandmarks;
    if (rawResult.worldLandmarks) {
      constrainedWorldLandmarks = kinematicFilter.filter(worldFilter.filter(rawResult.worldLandmarks, now), now);
    } else {
      worldFilter.reset();
    }
    const view = viewEstimator.update(constrainedWorldLandmarks, now, cfg.exercise.activeExercise);
    appState.lastView = view;
    appState.lastHasWorld = Boolean(constrainedWorldLandmarks);

    const activeExerciseId = cfg.exercise.activeExercise || 'squat';
    quality = trackingStatus(smoothedLandmarks, cfg.tracking.confidenceThreshold, activeExerciseId);
    if (attempt) attempt.tracking = quality !== 'lost';
    const tilt = deviceLevel.tilt();
    appState.lastTilt = tilt;
    const framing = defaultFramingAssistant.evaluate(smoothedLandmarks, activeExerciseId, {
      joint: el('guided-joint')?.value,
      side: el('guided-side')?.value,
      yawDeg: view.yawDeg,
      recommendedView: appState.activeExerciseInstance?.recommendedCamera,
      tilt: cfg.tracking.levelGuidance ? tilt : null,
      setupGuidance: cfg.tracking.levelGuidance,
      aspect,
    });
    appState.lastFraming = framing;
    if (cfg.exercise.voiceCoach && cfg.exercise.audioCues && !document.hidden) {
      const prompt = framingCoach.update(framing, callNow);
      if (prompt) audio.speak(prompt);
    } else {
      framingCoach.reset();
    }

    // Angles: 'auto' blends precise 2D image angles (side views) with 3D world angles
    // (oblique views) per joint; '3d' and '2d' force one source. Selection (and the
    // per-joint source behind each angle) lives in biomechanics/frame-angles.mjs.
    const mode = cfg.tracking.angleDimension;
    const angleFrame = computeFrameAngles({
      landmarks: smoothedLandmarks,
      worldLandmarks: constrainedWorldLandmarks,
      width: video.videoWidth,
      height: video.videoHeight,
      threshold: cfg.tracking.confidenceThreshold,
      mode,
      view,
      exerciseId: activeExerciseId,
      includeSources: precision.mode === 'maximum', // source transitions reset the per-joint guard
    });
    const guarded = precision.mode === 'maximum' ? angleGuard.update({
      angles: angleFrame.angles, landmarks: rawResult.landmarks, validity: precision.validity,
      timeMs: now, threshold: cfg.tracking.confidenceThreshold, sources: angleFrame.sources,
    }) : { angles: angleFrame.angles, rejectedKeys: [] };
    const locks = appState.portable.locks.update({
      timeMs: now, landmarks: rawResult.landmarks, world: rawResult.worldLandmarks,
      angles: guarded.angles, lighting: precision.imageQuality?.level,
      validity: precision.validity, blocked: guarded.rejectedKeys,
    });
    if (precision.mode === 'maximum') {
      for (const [key, lock] of Object.entries(locks)) {
        if (lock.inconsistent) {
          guarded.angles[key] = null;
          guarded.rejectedKeys.push(key);
        }
      }
    }
    const angles = guarded.angles;
    if (activeExerciseId === 'lunge') {
      view.projectionRisks = lungeProjectionRisks(smoothedLandmarks, video.videoWidth, video.videoHeight, angles);
    }
    const use3DSegments = mode === '3d' || (mode === 'auto' && view.sagittal2DWeight < 0.5);

    // Is this frame a measurement? A brief failure is held out of counting; a sustained one
    // (or no person) ends the movement in progress, exactly like tracking loss.
    const primary = repTracker.profile?.joint;
    // Brief failures are skipped (held). A failure that outlasts the hold goes to the exercise
    // exactly as it did before this gate existed, so the exercise's own partial-tracking rules
    // decide; the frame is still marked rejected. A missing person is reported as tracking
    // loss, and so is a sustained failure during a timed balance hold: rejected frames must
    // not add hold time (PrecisionEngine.dispatch).
    const timed = normalizeExerciseId(cfg.exercise.activeExercise) === 'single_leg_balance';
    const verdict = precision.judge({
      timeMs: now,
      measurementAvailable: primary
        ? Number.isFinite(angles[`left${primary}`]) || Number.isFinite(angles[`right${primary}`])
        : Object.values(angles).some(Number.isFinite),
    });
    safeUi(() => feedCalibration({
      landmarks: rawResult.landmarks, timeMs: now, width: video.videoWidth, height: video.videoHeight,
      yawDeg: view.yawDeg, tilt, imageQuality: precision.imageQuality,
    }, callNow));

    // Supply target pose to 60/120 FPS interpolator (null clears it when the person leaves frame)
    continuity.setVisibilityThreshold(cfg.tracking.confidenceThreshold);
    continuity.observe(smoothedLandmarks, now);
    interpolator.setTarget(smoothedLandmarks, now);
    appState.pendingOverlay = smoothedLandmarks ? { timeMs: now, clock: frame.clock } : null;
    if (tap) anatomyTimingOverlay = appState.pendingOverlay ? attempt.attemptId : null;

    // Keep the counter continuous, but exclude unresolved foreshortening
    // from both live ROM endpoints and the recorded replay.
    const rejectedAngles = [...guarded.rejectedKeys, ...(view.projectionRisks ?? [])];
    if (appState.recovery.enabled) {
      safeUi(() => appState.recovery.update(rawResult.landmarks, now,
        recoveryBlocks(guarded, precision.validity, locks, view.projectionRisks ?? []), frame.clock));
    }
    safeUi(() => appState.pair.observe(precision.validity?.swapped ? null : rawResult.landmarks, now, guarded.rejectedKeys));
    const summaryAngles = view.projectionRisks?.length ? { ...angles } : angles;
    for (const key of view.projectionRisks ?? []) summaryAngles[key] = null;
    appState.armObservation = rawResult.landmarks;
    appState.lastAngles = summaryAngles;
    if (appState.uiDue) {
      const freeArms = activeExerciseId === 'free' && !precision.validity?.swapped &&
        !precision.validity?.subjectLost && !precision.validity?.jumps?.length && !precision.validity?.limbChanges?.length;
      cameraZoom.showArms(freeArms ? rawResult.landmarks : null, angles, video.videoWidth, video.videoHeight, rejectedAngles);
      renderTelemetry(angles, smoothedLandmarks, constrainedWorldLandmarks, use3DSegments, video.videoWidth, video.videoHeight);
      renderSymmetry(angles);
      safeUi(() => appState.portable.render(locks, activeExerciseId, precision.imageQuality));
      updateTrackingHUD(quality, framing, continuity.bodyLock(now));
      if (mode === 'auto') updateAngleDimUI('auto', view);
      safeUi(() => renderQualityPanel(mode, view));
      // Dim at once when a frame is held out; undim only after a steady second, so it cannot flicker.
      if (!verdict.usable) appState.lastHeldAt = callNow;
      nodes.angleList.classList.toggle('not-measuring', callNow - appState.lastHeldAt < 1000);
    }
    const dispatch = precision.dispatch(verdict, { timed });
    handleExerciseFrame(smoothedLandmarks, angles, video.videoWidth, video.videoHeight, now,
      dispatch.lost ? 'lost' : quality, dispatch.held, dispatch.rejected, angleFrame.kneeEstimates, summaryAngles, rejectedAngles);
    if (appState.uiDue) safeUi(() => guidedRom.update({
      live: true, starting: false, recording: recorder.isRecording, exerciseId: activeExerciseId,
      angles, landmarks: rawResult.landmarks, view, usable: verdict.usable,
      held: dispatch.held, rejected: dispatch.rejected, framing, bodyLock: continuity.bodyLock(now),
      repCount: appState.exerciseState?.reps ?? 0,
      holdSeconds: appState.exerciseState?.currentHoldSec ?? 0,
      bestHoldSeconds: appState.exerciseState?.bestHoldSec ?? 0,
      feedback: nodes.feedback.textContent,
    }));
    if (attempt) {
      attempt.coreFrame = true;
      // This development diagnostic is not the T01 same-side coverage gate.
      attempt.usableCore = attempt.tracking && Object.values(angles).some(Number.isFinite);
    }

    // Record telemetry frame if recording is active
    if (recorder.isRecording) {
      recorder.recordFrame({
        landmarks: smoothedLandmarks,
        angles,
        rawAngles: rawJointAngles(rawResult, video, cfg, view, now),
        rejectedAngles,
        timestampMs: now,
        phase: appState.exerciseState?.phase ?? 'tracking',
        status: appState.exerciseState?.status ?? 'active',
        repSide: appState.exerciseState?.completedSide,
        repStartMs: appState.exerciseState?.completedStartMs,
        reps: appState.exerciseState?.reps ?? 0,
        rejected: !verdict.usable,
      });
    }
  } catch (error) {
    if (attempt) tap.record('attempt', attempt);
    console.error('Pose inference failed:', error);
    stopCamera();
    announce('Inference stopped due to an error. Select Full model and restart.', true);
    return;
  }

  if (attempt) tap.record('attempt', attempt);
  if (!anatomyBridge || !appState.active || sessionToken !== appState.sessionToken) return;
  try {
    if (anatomyBridge.ready) {
      const packet = {
        sessionToken, timeMs: frame.timeMs, width: video.videoWidth, height: video.videoHeight,
        image: smoothedLandmarks, world: constrainedWorldLandmarks, quality,
      };
      if (quality !== 'lost' && anatomyDevPreview?.wantsJointLabels) {
        packet.measuredLabels = Object.freeze(Object.fromEntries(
          ANGLE_DEFINITIONS.map(({ key }) => [key, formatAngle(key, appState.lastAngles[key])])));
      }
      anatomyBridge.offerBody(packet);
    }
  } catch (error) {
    disableAnatomyBridge(error);
  }
}

/** Live model switch: 'down' to a faster model, or 'up' back to the one this session stepped down from. */
function switchToFallbackModel(reason, nextModel = 'full', direction = 'down') {
  const token = appState.sessionToken;
  if (appState.fallbackSessionToken === token) return;
  appState.fallbackSessionToken = token;
  const label = nextModel.charAt(0).toUpperCase() + nextModel.slice(1);
  const from = runner.activeModel;
  announce(direction === 'up'
    ? `Performance notice: ${reason} Returning to ${label} model for accuracy.`
    : `Performance notice: ${reason} Switching to ${label} model for responsiveness.`);
  // The current landmarker keeps running until the faster model is ready, then is replaced.
  runner.initialize(nextModel, () => {})
    .then(result => {
      // The runner discards a stale load itself; also ignore results from an older camera session.
      if (result?.stale || token !== appState.sessionToken) return;
      // Only now is the new model answering: a comparison restarted any earlier would finish
      // on the old one.
      precision.restartEnhancementTrial();
      if (runner.activeModel !== from) {
        if (recorder.isRecording) appState.captureModel = 'mixed';
        resetPoseSource(false);
      }
      adaptive.noteSwitch(runner.activeModel, performance.now());
      perf.resetInferenceStats(); // measure the new model on its own samples
      nodes.modelName.textContent = runner.activeModel.toUpperCase();
      if (direction === 'up' && runner.activeModel === from) {
        adaptive.pin(); // the heavier model did not load; do not keep trying this session
        return;
      }
      if (direction === 'up') {
        // The saved preference is left alone: this is a per-session recovery, not a new choice.
        appState.modelNote = `returned from ${String(from).toUpperCase()} (device has headroom)`;
        announce(`Returned to ${runner.activeModel.toUpperCase()} model for accuracy.`);
        return;
      }
      // An Auto preference stays Auto; the HUD shows the model actually running.
      const saved = modelPreferenceAfterFallback(settings.get().tracking.model, runner.activeModel);
      settings.update({ tracking: { model: saved } });
      nodes.modelChoice.value = saved;
      appState.modelNote = `stepped down from ${String(from).toUpperCase()} (device too slow for it)`;
      announce(`Switched to ${runner.activeModel.toUpperCase()} model for responsiveness.`);
    })
    .catch(error => {
      console.warn('Fallback model initialization failed:', error);
    })
    .finally(() => {
      if (appState.fallbackSessionToken === token) appState.fallbackSessionToken = null;
    });
}

// Camera Lifecycle
function setLiveUI(isLive) {
  guidedRom.update({ live: isLive, starting: appState.starting, recording: recorder.isRecording, exerciseId: settings.get().exercise.activeExercise });
  nodes.startBtn.disabled = isLive || appState.starting;
  nodes.stopBtn.disabled = !isLive && !appState.starting;
  nodes.flipBtn.disabled = !isLive;
  nodes.recordBtn.disabled = !isLive;
  nodes.modelChoice.disabled = isLive || appState.starting;
  nodes.calibrationBtn?.setAttribute('aria-disabled', String(!isLive));
  nodes.captureLabel.classList.toggle('is-live', isLive);
  nodes.captureLabel.lastElementChild.textContent = isLive ? 'LIVE' : (appState.starting ? 'STARTING' : 'OFFLINE');
  nodes.empty.hidden = isLive;
}

function clearMetricsUI() {
  for (const value of angleRows.values()) {
    value.textContent = '—';
    value.classList.add('unavailable');
  }
  nodes.inferenceFps.textContent = '--';
  nodes.latencyDisplay.textContent = '--ms';
  updateTrackingHUD('waiting');
}

// Every page observes device loss (unplugged camera, revoked permission) and runs the same
// teardown as the Stop button, so the live view does not keep running; capture is never restarted.
// An already-retired track cannot stop a later camera.
function watchCamera(stream, token) {
  const tracks = stream.getVideoTracks();
  function ended() {
    if (appState.stream !== stream || appState.sessionToken !== token) return;
    stopCamera();
    if (anatomyDevPage) retireDevelopmentStage();
    announce('Camera disconnected. Start it manually to resume live Motion.', true);
  }
  unwatchCamera = () => {
    for (const track of tracks) track.removeEventListener('ended', ended);
  };
  for (const track of tracks) track.addEventListener('ended', ended);
  // Reports only a camera that ended during setup; the generation fences stay in startCamera.
  if (tracks.length > 0 && tracks.every(track => track.readyState !== 'ended')) return true;
  ended();
  return false;
}

function retireDevelopmentStage() {
  anatomyStageEpoch++;
  overlay.clear();
  clearMetricsUI();
  renderSymmetry({});
}

function stopCamera() {
  appState.portable?.reset();
  cameraZoom.stop();
  appState.pair?.reset();
  appState.recovery?.reset();
  // Report a rep that was still settling when the camera stopped.
  const pendingRep = repTracker.flush();
  if (pendingRep) renderRepLog(pendingRep);
  appState.sessionToken++;
  appState.active = false;
  appState.starting = false;
  if (anatomyBridge) syncAnatomy();
  window.cancelAnimationFrame(appState.raf);
  appState.raf = 0;
  if (appState.vfcHandle && typeof nodes.video.cancelVideoFrameCallback === 'function') {
    nodes.video.cancelVideoFrameCallback(appState.vfcHandle);
  }
  appState.vfcHandle = 0;
  appState.useVideoFrameCallback = false;
  appState.lastPresentedFrames = null;
  appState.pendingOverlay = null;

  if (recorder.isRecording) {
    stopRecording();
  }

  unwatchCamera?.();
  unwatchCamera = null;
  for (const track of appState.stream?.getTracks() ?? []) {
    track.stop();
  }
  appState.stream = null;
  appState.cameraTone = 'balanced';
  delete nodes.followLayer.dataset.background;

  nodes.followLayer.style.transform = '';
  lastSubjectAt = -Infinity;
  nodes.video.pause();
  nodes.video.srcObject = null;
  runner.close();
  overlay.clear();
  filter.reset();
  kinematicFilter.reset();
  worldFilter.reset();
  viewEstimator.reset();
  runner.setSubjectExtent(null);
  interpolator.reset();
  continuity.reset();
  angleGuard.reset();
  exposure.reset();
  guidedRom.reset({ exerciseId: settings.get().exercise.activeExercise, live: false, starting: false });
  perf.reset();
  adaptive.reset();
  appState.armObservation = null;
  appState.lastAngles = null;
  appState.lastFraming = null;
  framingCoach.reset();
  appState.lastTilt = null;
  deviceLevel.stop();
  appState.lastVideoTime = -1;
  appState.lastInferenceAt = -Infinity;
  appState.fallbackSessionToken = null;
  precision.reset();
  cadence.reset();
  runner.setEnhancer(null);
  appState.enhancerArm = 'none';
  appState.capture = null;
  appState.captureFellBack = false;
  appState.modelNote = '';
  appState.lastQualityAt = -Infinity;
  appState.lastBounds = null;
  if (appState.calibration) {
    appState.calibration = null;
    setText(nodes.calibrationStatus, 'Camera stopped before the check finished.');
  }
  showCalibrationCountdown('');
  if (nodes.calibrationDialog?.open) nodes.calibrationDialog.close();
  if (qualityCanvas) qualityCanvas.width = 0; // drop the last sampled frame

  clearMetricsUI();
  setLiveUI(false);
  renderQualityPanel();
}

async function startCamera() {
  appState.cancelReview?.();
  if (appState.starting || appState.active || anatomyDevPreview?.blocksCamera) return;
  if (anatomyDevPendingPermissions > 0) {
    announce('Finish the active camera permission request first.');
    return;
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    announce('Camera access requires HTTPS or localhost and a supported browser.', true);
    return;
  }

  // Create/resume the AudioContext inside the click gesture; browsers (notably iOS
  // Safari) keep contexts created later from the render loop suspended.
  if (settings.get().exercise.audioCues) audio.ensureContext();
  // iOS only grants motion sensors from a user gesture, so ask before the first await.
  if (settings.get().tracking.levelGuidance || settings.get().tracking.tiltCorrection) deviceLevel.start();

  appState.starting = true;
  const currentToken = ++appState.sessionToken;
  setLiveUI(false);
  announce('Requesting camera permission…');

  const cfg = settings.get();
  if (precision.mode !== cfg.tracking.precisionMode) applyPrecisionMode();
  // Most to least demanding; a later rung is used only if the camera rejects the request outright.
  const ladder = buildConstraintLadder({
    facingMode: cfg.camera.facingMode, resolution: cfg.camera.resolution,
  });

  try {
    let acquired;
    if (anatomyDevPage) anatomyDevPendingPermissions++;
    try {
      acquired = await acquireCamera(navigator.mediaDevices, ladder);
    } finally {
      if (anatomyDevPage) anatomyDevPendingPermissions--;
    }
    const stream = acquired.stream;
    if (appState.sessionToken !== currentToken) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }

    appState.stream = stream;
    if (!watchCamera(stream, currentToken)) return;
    // Continuous focus/exposure/white balance where the camera offers them; never required.
    // Not awaited: startup keeps the same suspension points as before, and tuning a track
    // that has since been stopped is harmless (tuneTrack never rejects).
    const track = stream.getVideoTracks()[0];
    const tuning = tuneTrack(track, precision.mode).then(() => {
      if (appState.sessionToken === currentToken && appState.stream === stream && precision.profile.responsiveLighting) exposure.attach(track);
    });
    void tuning.then(() => {
      if (appState.sessionToken === currentToken && appState.stream === stream) cameraZoom.start(track);
    });
    nodes.video.srcObject = stream;

    const isMirrored = cfg.camera.mirroring === 'on' ||
      (cfg.camera.mirroring === 'auto' && cfg.camera.facingMode === 'user');
    nodes.video.style.transform = isMirrored ? 'scaleX(-1)' : 'none';

    await nodes.video.play();
    if (appState.sessionToken !== currentToken) return;

    sizeCameraOverlay(nodes.video.videoWidth || 1280, nodes.video.videoHeight || 720);

    filter.setPreset(cfg.tracking.smoothing);
    filter.setVisibilityThreshold(cfg.tracking.confidenceThreshold);
    const requested = acquired.constraints.video;
    appState.capture = describeCapture(track,
      requested.width ? { width: requested.width.ideal, height: requested.height.ideal } : null, nodes.video);
    appState.captureFellBack = acquired.fellBack;

    // An explicit model choice is always honored; with Auto, Precision mode asks for Heavy
    // and the performance controller steps down if the device cannot sustain it.
    const wantedModel = cfg.tracking.model === 'auto' && precision.profile.preferredModel
      ? precision.profile.preferredModel
      : resolveModelChoice(cfg.tracking.model, { mobile: isLikelyMobile() });
    await runner.initialize(wantedModel, statusStr => announce(statusStr));
    if (appState.sessionToken !== currentToken) return;
    // initialize() may itself fall back from Heavy to Full if Heavy fails to load.
    adaptive.setCurrentModel(runner.activeModel);
    adaptive.autoFallbackEnabled = cfg.tracking.autoFallback;
    appState.modelNote = runner.activeModel === wantedModel ? '' : `${wantedModel.toUpperCase()} could not be loaded`;

    nodes.modelName.textContent = runner.activeModel.toUpperCase();
    appState.starting = false;
    appState.active = true;
    setLiveUI(true);
    nodes.stage?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

    switchExercise(cfg.exercise.activeExercise);
    appState.useVideoFrameCallback = supportsVideoFrameCallback(nodes.video);
    if (appState.useVideoFrameCallback) {
      const token = appState.sessionToken;
      appState.frameSampler = new FrameSampler(appState.FRAME_INTERVAL_MS);
      appState.vfcHandle = nodes.video.requestVideoFrameCallback((_, m) => onVideoFrame(token, m));
    }
    syncAnatomy();
    frameLoop();
  } catch (error) {
    if (currentToken !== appState.sessionToken) return;
    console.error('Camera startup failed:', error);
    stopCamera();
    const name = error?.name;
    announce(
      name === 'NotAllowedError' || name === 'PermissionDeniedError'
        ? 'Camera permission denied. Enable camera access in browser settings and retry.'
        : name === 'NotFoundError'
          ? 'No camera found on this device.'
          : 'Unable to start. Verify camera connection, network access for model, then retry.',
      true
    );
  }
}

// Recording & Sessions
/** Recorded frames re-smoothed offline for results and exports (cached per session). */
const analysisCache = new WeakMap();
function analysisFrames(session) {
  if (!session?.frames) return [];
  if (!analysisCache.has(session)) analysisCache.set(session, offlineSessionFrames(session.frames).frames);
  return analysisCache.get(session);
}

/**
 * Joint angles from unfiltered landmarks (same 2D/3D/view blend as the live angles,
 * no temporal smoothing), recorded so the session can be re-analysed with a
 * zero-phase filter that has no lag.
 */
function rawJointAngles(rawResult, video, cfg, view, now) {
  if (!rawResult?.landmarks) return null;
  const thr = cfg.tracking.confidenceThreshold;
  const mode = cfg.tracking.angleDimension;
  const a2 = getJointAngles(rawResult.landmarks, video.videoWidth, video.videoHeight, thr,
    mode === 'auto' && rawResult.worldLandmarks ? view : null);
  if (mode === '2d' || !rawResult.worldLandmarks) return a2;
  const a3 = getJointAngles3D(rawKinematicFilter.filter(rawResult.worldLandmarks, now), thr);
  if (mode === 'auto') return blendAnglesByView(a2, a3, view, cfg.exercise.activeExercise);
  const out = { ...a2 };
  for (const [k, v] of Object.entries(a3)) if (Number.isFinite(v)) out[k] = v;
  return out;
}

function startRecording() {
  rawKinematicFilter.reset();
  // Wait for the previous recording to finish saving; otherwise its pending stop
  // would swallow the stop request for the new recording.
  if (!appState.active || appState.stoppingRecording || recorder.isRecording) return;
  const cfg = settings.get();
  // An opt-in applies to one recording only. The preview itself never records.
  const withVideo = nodes.includeVideo.checked;
  appState.videoRequested = withVideo;
  nodes.includeVideo.checked = false;
  nodes.includeVideo.disabled = true;
  recorder.start({ exerciseId: cfg.exercise.activeExercise, mediaStream: withVideo ? appState.stream : null });
  appState.captureModel = runner.activeModel;
  nodes.recordBtn.classList.add('is-recording');
  nodes.recordBtn.querySelector('span:last-child').textContent = 'Stop REC';
  nodes.recIndicator.hidden = false;

  appState.recStartTime = performance.now();
  nodes.recTimer.textContent = '00:00';
  nodes.recIndicator.dataset.frameCount = '0';
  appState.recTimerInterval = setInterval(() => {
    const elapsedSec = Math.floor((performance.now() - appState.recStartTime) / 1000);
    const m = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
    const s = String(elapsedSec % 60).padStart(2, '0');
    nodes.recTimer.textContent = `${m}:${s}`;
    nodes.recIndicator.dataset.frameCount = String(recorder.frames.length);
  }, 500);

  announce(recorder.isRecordingVideo
    ? 'Recording movement and video locally.'
    : withVideo ? 'Video unavailable. Recording movement data only.' : 'Recording movement data only.');
}

function stopRecording() {
  if (appState.stoppingRecording) return appState.stoppingRecording;
  nodes.recordBtn.disabled = true;
  appState.stoppingRecording = finishRecording(anatomyStageEpoch).catch(() => {
    announce('Could not finish saving. Check the session list before leaving.', true);
    return false;
  }).finally(() => {
    appState.stoppingRecording = null;
    nodes.recordBtn.disabled = !appState.active;
    nodes.includeVideo.disabled = false;
  });
  return appState.stoppingRecording;
}

async function finishRecording(stageEpoch) {
  clearInterval(appState.recTimerInterval);
  nodes.recIndicator.hidden = true;
  nodes.recordBtn.classList.remove('is-recording');
  nodes.recordBtn.querySelector('span:last-child').textContent = 'Record session';

  const sessionData = await recorder.stop();
  if (!sessionData || sessionData.frameCount === 0) {
    announce('Recording stopped. No frames were captured, so nothing was saved.');
    return;
  }

  sessionData.captureModel = appState.captureModel;
  const result = await saveRecording(sessionData, { storage, videoStore }, appState.videoRequested);
  if (result !== 'saved' && result !== 'motion-only') {
    announce(result === 'capacity'
      ? 'All 20 session slots are in use. Export and remove an older session before recording again.'
      : 'Could not save this session. Check browser storage or record a shorter clip.', true);
    return;
  }
  updateSessionsList();
  announce(result === 'motion-only'
    ? 'Saved movement data only. The browser could not store the video.'
    : 'Saved ' + sessionData.frameCount + ' frames and ' + sessionData.finalReps + ' reps in this browser.');
  // Saving is independent of presenting replay. Late saves cannot reclaim
  // the stage after Study entry or involuntary source loss.
  if (mayPresentReplay(stageEpoch)) await loadSessionForPlayback(sessionData.id);
  return result === 'saved';
}

function fillSelect(select, items, placeholder = null) {
  select.replaceChildren();
  if (placeholder !== null) select.append(new Option(placeholder, ''));
  for (const [value, label] of items) select.append(new Option(label, value));
}

function updateSessionsList() {
  const index = storage.getIndex();
  nodes.sessionCountBadge.textContent = String(index.length);
  nodes.savedSessionsList.innerHTML = '';

  if (nodes.sessionSelectTop) {
    const curId = appState.currentSessionViewing?.id || '';
    fillSelect(nodes.sessionSelectTop, index.map(item => [
      item.id,
      `${String(item.exerciseId).toUpperCase()} · ${item.recordedAt ? new Date(item.recordedAt).toLocaleTimeString() : item.id} (${item.finalReps} reps)`,
    ]), '-- Choose a session --');
    if (curId && index.some(item => item.id === curId)) {
      nodes.sessionSelectTop.value = curId;
    }
  }

  for (const selId of ['compare-a', 'compare-b']) {
    const sel = document.getElementById(selId);
    if (sel) {
      const prev = sel.value;
      fillSelect(sel, index.map(item => [
        item.id,
        `${String(item.exerciseId).toUpperCase()} · ${item.recordedAt ? new Date(item.recordedAt).toLocaleString() : item.id}`,
      ]));
      if (index.some(item => item.id === prev)) sel.value = prev;
    }
  }

  if (index.length === 0) {
    nodes.savedSessionsList.innerHTML = '<div style="color: #6d7d93; font-size: 11px; padding: 10px;">No saved sessions yet. Click "Record" during a movement to save a session.</div>';
    return;
  }

  for (const item of index) {
    const div = document.createElement('div');
    div.className = `session-item ${appState.currentSessionViewing?.id === item.id ? 'active' : ''}`;
    const info = document.createElement('div');
    info.className = 'session-info';

    const title = document.createElement('span');
    title.className = 'session-title';
    title.textContent = `${String(item.exerciseId).toUpperCase()} (${item.finalReps} reps)`;

    const meta = document.createElement('span');
    meta.className = 'session-meta';
    const durSec = (item.durationMs / 1000).toFixed(1);
    meta.textContent = `${durSec}s · ${item.frameCount} frames ${item.hasVideo ? '📹 Video' : ''}`;

    info.append(title, meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = 'Load & Inspect';
    btn.addEventListener('click', () => loadSessionForPlayback(item.id));

    div.append(info, btn);
    nodes.savedSessionsList.append(div);
  }
}

function releaseReplayVideo() {
  const src = nodes.replayVideo.getAttribute('src');
  if (src && src.startsWith('blob:')) URL.revokeObjectURL(src);
  // Assigning '' would resolve to the page URL and make the video element fetch it.
  nodes.replayVideo.removeAttribute('src');
  nodes.replayVideo.load();
}

function resetReplayView(title) {
  appState.currentSessionViewing = null;
  appState.cancelReview();
  showMovementReport(null);
  player.stop();
  player.detachVideoElement();
  player.loadSession(null);
  releaseReplayVideo();
  nodes.replayVideo.hidden = true;
  nodes.replayNoVideo.hidden = false;
  replayOverlay.clear();
  nodes.activeSessionTitle.textContent = title;
  if (nodes.workoutResultsCard) {
    nodes.resRepCount.textContent = '--';
    nodes.resDuration.textContent = '--:--';
    nodes.resPeakAngle.textContent = '--°';
    appState.resultsPeak = null;
    nodes.resSymmetry.textContent = '--';
    nodes.resTimestamp.textContent = 'No session selected';
    if (nodes.resAvgRom) {
      nodes.resAvgRom.textContent = '--';
      nodes.resTempo.textContent = '--';
      nodes.resQuality.textContent = '--';
    }
  }
  chart.render({ frames: [] });
  updateSessionsList();
}

function renderRepResults(reps, profile) {
  if (!nodes.resAvgRom) return;
  const s = summarizeSession(reps);
  const [p1, p2] = profile?.phases ?? ['phase 1', 'phase 2'];
  nodes.resTempoLabel.textContent = `TEMPO (${p1.toUpperCase()} / ${p2.toUpperCase()})`;
  if (!s.total) {
    nodes.resAvgRom.textContent = '—';
    nodes.resTempo.textContent = '—';
    nodes.resQuality.textContent = profile ? '0 reps' : 'n/a';
    return;
  }
  nodes.resAvgRom.textContent = s.avgRomDeg !== null
    ? `${Math.round(s.avgRomDeg)}°${s.romCvPct !== null ? ` ±${Math.round(s.romCvPct)}%` : ''}`
    : '—';
  nodes.resTempo.textContent = s.avgPhase1Ms !== null
    ? `${fmtSec(s.avgPhase1Ms)} / ${fmtSec(s.avgPhase2Ms)}${s.repsPerMin !== null ? ` · ${Math.round(s.repsPerMin)}/min` : ''}`
    : '—';
  nodes.resQuality.textContent = `${s.reliable}/${s.total}`;
}

async function loadSessionForPlayback(sessionId) {
  const stageEpoch = anatomyStageEpoch;
  if (!mayPresentReplay(stageEpoch)) return;
  const fullSession = storage.getSession(sessionId);
  if (!fullSession) return;

  replayStageEpoch = stageEpoch;
  appState.currentSessionViewing = fullSession;
  appState.cancelReview();
  safeUi(() => showMovementReport(fullSession));
  player.loadSession(fullSession);
  nodes.activeSessionTitle.textContent = `${fullSession.exerciseId.toUpperCase()} · ${fullSession.frameCount} frames`;
  nodes.timelineScrubber.max = String(Math.max(0, fullSession.frameCount - 1));
  nodes.timelineScrubber.value = '0';

  if (nodes.sessionSelectTop) {
    nodes.sessionSelectTop.value = sessionId;
  }

  // Populate Workout Results Summary Card
  if (nodes.workoutResultsCard) {
    nodes.resExerciseTag.textContent = `${fullSession.exerciseId.toUpperCase()} SESSION RESULTS`;
    nodes.resTimestamp.textContent = fullSession.recordedAt ? new Date(fullSession.recordedAt).toLocaleString() : 'Recorded session';
    nodes.resRepCount.textContent = String(fullSession.finalReps ?? 0).padStart(2, '0');
    const durSec = (fullSession.durationMs / 1000).toFixed(1);
    const m = Math.floor(fullSession.durationMs / 60000);
    const s = Math.floor((fullSession.durationMs % 60000) / 1000);
    nodes.resDuration.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} (${durSec}s)`;

    // Calculate peak depth / angle from frames
    let peakDeg = null;
    let symSum = 0;
    let symCount = 0;
    for (const f of analysisFrames(fullSession)) {
      const a = f.angles || {};
      const knee = [a.leftKnee, a.rightKnee].filter(Number.isFinite);
      const shoulder = [a.leftShoulder, a.rightShoulder].filter(Number.isFinite);
      const exerciseKey = normalizeExerciseId(fullSession.exerciseId);
      if (KNEE_EXERCISES.has(exerciseKey)) {
        if (knee.length) {
          const minKnee = Math.min(...knee);
          if (peakDeg === null || minKnee < peakDeg) peakDeg = minKnee;
        }
      } else if (SHOULDER_EXERCISES.has(exerciseKey) && shoulder.length) {
        const maxArm = Math.max(...shoulder);
        if (peakDeg === null || maxArm > peakDeg) peakDeg = maxArm;
      }
      if (Number.isFinite(a.leftKnee) && Number.isFinite(a.rightKnee)) {
        symSum += Math.abs(a.leftKnee - a.rightKnee);
        symCount++;
      }
    }
    // Per-rep analysis, recomputed from recorded frames with zero-phase smoothing
    // (no causal lag), so older sessions get it too.
    const reps = analyzeReps(analysisFrames(fullSession), fullSession.exerciseId);
    const repProfile = profileFor(fullSession.exerciseId);
    const reliableReps = reps.filter(r => r.quality === 'ok');
    // Peak from reliable reps where the rep extreme is the "peak" (squat/lunge depth,
    // shoulder elevation); per-frame minima can come from an occluded limb.
    if (repProfile && normalizeExerciseId(fullSession.exerciseId) !== 'sit_to_stand') {
      // No reliable rep means no trustworthy peak: show "—" rather than an ungated
      // frame minimum that may come from an occluded limb.
      const extremes = reliableReps.map(r => r.extremeAngle);
      peakDeg = extremes.length ? (repProfile.direction === 'min' ? Math.min(...extremes) : Math.max(...extremes)) : null;
    }
    const peakJoint = repProfile?.joint ?? (/shoulder/.test(normalizeExerciseId(fullSession.exerciseId)) ? 'Shoulder' : 'Knee');
    appState.resultsPeak = { joint: peakJoint, deg: peakDeg };
    nodes.resPeakAngle.textContent = peakDeg !== null ? formatAngle(peakJoint, peakDeg) : '—';
    // A counter reset mid-recording starts a new set; show reps across all sets.
    if (repProfile) nodes.resRepCount.textContent = String(countedReps(fullSession.frames)).padStart(2, '0');
    renderRepResults(reps, repProfile);
    if (symCount > 0) {
      const avgSym = Math.round((symSum / symCount) * 10) / 10;
      nodes.resSymmetry.textContent = avgSym <= 10 ? `Balanced (±${avgSym}°)` : `Asymmetric (±${avgSym}°)`;
    } else {
      nodes.resSymmetry.textContent = 'Stable';
    }
  }

  // Load video if present in videoStore
  const videoBlob = fullSession.hasVideo ? await videoStore.getVideo(sessionId) : null;
  if (appState.currentSessionViewing?.id !== sessionId) return; // a newer load started meanwhile
  releaseReplayVideo();
  if (videoBlob) {
    nodes.replayVideo.src = URL.createObjectURL(videoBlob);
    nodes.replayVideo.hidden = false;
    nodes.replayNoVideo.hidden = true;
    nodes.replayVideo.onloadedmetadata = () => {
      nodes.replayCanvas.width = nodes.replayVideo.videoWidth || 640;
      nodes.replayCanvas.height = nodes.replayVideo.videoHeight || 480;
    };
    player.attachVideoElement(nodes.replayVideo);
  } else {
    // Telemetry-only session: the player must drive playback from its own clock.
    player.detachVideoElement();
    nodes.replayVideo.hidden = true;
    nodes.replayNoVideo.hidden = false;
  }

  chart.render({
    frames: fullSession.frames,
    jointKey: nodes.chartJointSelect.value,
    currentFrameIdx: 0,
  });

  updateSessionsList();
  if (!mayPresentReplay(stageEpoch)) return;
  nodes.analyticsDrawer.hidden = false;
  nodes.analyticsDrawer.scrollIntoView({ behavior: 'smooth' });
}

// Timeline Player subscription
player.subscribe((frame, isPlaying) => {
  nodes.playPauseBtn.textContent = isPlaying ? '⏸ Pause' : '▶ Play';
  if (!frame) return;

  nodes.timelineScrubber.value = String(frame.index);
  const curSec = (frame.timeMs / 1000).toFixed(1);
  const totSec = (appState.currentSessionViewing?.durationMs / 1000 || 0).toFixed(1);
  nodes.timelineTime.textContent = `${curSec}s / ${totSec}s [f:${frame.index}]`;

  const cfg = settings.get();

  // Render on replay canvas overlay
  replayOverlay.render({
    landmarks: frame.landmarks,
    angles: frame.angles,
    timestampMs: frame.timeMs,
  }, {
    freeTracking: appState.currentSessionViewing?.exerciseId === 'free' && !nodes.replayVideo.hidden &&
      nodes.replayVideo.videoWidth > 0 && !appState.currentSessionViewing.frames[frame.index]?.rejected,
    showSkeleton: cfg.overlays.showSkeleton,
    showJointMarkers: cfg.overlays.showJointMarkers,
    showDegreeLabels: cfg.overlays.showDegreeLabels,
    showAngleArcs: cfg.overlays.showAngleArcs,
    mirrored: false,
  });

  // A retired replay selection still renders on its own canvas. Only a new
  // session load can claim the idle Motion stage again.
  if (!appState.active && mayPresentReplay(replayStageEpoch)) {
    overlay.render({
      landmarks: frame.landmarks,
      angles: frame.angles,
      timestampMs: frame.timeMs,
    }, {
      showSkeleton: cfg.overlays.showSkeleton,
      showJointMarkers: cfg.overlays.showJointMarkers,
      showDegreeLabels: cfg.overlays.showDegreeLabels,
      showAngleArcs: cfg.overlays.showAngleArcs,
      showGhost: cfg.overlays.showGhost,
      mirrored: false,
    });
    renderReplayTelemetry(frame);
  }

  // Update chart scrubber line
  if (appState.currentSessionViewing) {
    chart.render({
      frames: appState.currentSessionViewing.frames,
      jointKey: nodes.chartJointSelect.value,
      currentFrameIdx: frame.index,
    });
  }
});

// UI Event Listeners
nodes.startBtn.addEventListener('click', startCamera);
nodes.stopBtn.addEventListener('click', () => {
  stopCamera();
  announce('Camera stopped. Frames and tracks cleared from memory.');
});
nodes.flipBtn.addEventListener('click', () => {
  const cfg = settings.get();
  const nextMode = cfg.camera.facingMode === 'environment' ? 'user' : 'environment';
  settings.update({ camera: { facingMode: nextMode } });
  stopCamera();
  startCamera();
});

nodes.recordBtn.addEventListener('click', () => {
  if (recorder.isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
});

nodes.resetReps.addEventListener('click', () => {
  if (appState.activeExerciseInstance) {
    appState.exerciseState = appState.activeExerciseInstance.createState();
    resetRepLog(repTracker.exerciseId);
    nodes.repCount.textContent = '00';
    nodes.feedback.textContent = appState.activeExerciseInstance.getFeedback(appState.exerciseState);
    renderDynamicTelemetry(appState.activeExerciseInstance.getTelemetry(appState.exerciseState));
    announce('Repetition counter reset.');
  }
});

const baselineBtn = document.getElementById('capture-baseline-btn');
if (baselineBtn) {
  baselineBtn.addEventListener('click', () => {
    const a = appState.lastAngles || {};
    const knees = [a.leftKnee, a.rightKnee].filter(Number.isFinite);
    const hips = [a.leftHip, a.rightHip].filter(Number.isFinite);
    const label = document.getElementById('baseline-status');
    if (!knees.length || !hips.length) {
      if (label) label.textContent = 'No valid standing angles yet - start the camera and stand in frame.';
      return;
    }
    const baseline = {
      standingKneeDeg: Math.round((knees.reduce((s, v) => s + v, 0) / knees.length) * 10) / 10,
      standingHipDeg: Math.round((hips.reduce((s, v) => s + v, 0) / hips.length) * 10) / 10,
    };
    settings.update({ exercise: { baseline } });
    if (label) label.textContent = `Baseline saved: knee ${baseline.standingKneeDeg}°, hip ${baseline.standingHipDeg}°.`;
    announce('Standing baseline saved.');
  });
}

const compareBtn = document.getElementById('compare-btn');
if (compareBtn) {
  compareBtn.addEventListener('click', () => {
    const resultEl = document.getElementById('compare-result');
    const a = storage.getSession(document.getElementById('compare-a')?.value);
    const b = storage.getSession(document.getElementById('compare-b')?.value);
    if (!a || !b) { if (resultEl) resultEl.textContent = 'Save at least two sessions to compare.'; return; }
    const r = compareSessions(a, b, nodes.chartJointSelect.value);
    const fmt = v => (v === null || v === undefined ? '—' : `${v}°`);
    if (resultEl) resultEl.textContent = `Δ reps ${r.repDelta > 0 ? '+' : ''}${r.repDelta} · Δ duration ${Math.round(r.durationDeltaMs / 100) / 10}s · mean angle Δ ${fmt(r.meanDeltaDeg)} · max angle Δ ${fmt(r.maxDeltaDeg)} (${r.frameCountA} vs ${r.frameCountB} frames)`;
  });
}

nodes.analysisMode.addEventListener('change', () => {
  switchExercise(nodes.analysisMode.value);
});

nodes.modelChoice.addEventListener('change', () => {
  const chosen = nodes.modelChoice.value;
  settings.update({ tracking: { model: chosen } });
  if (appState.active) {
    stopCamera();
    startCamera();
  }
});

nodes.precisionMode?.addEventListener('change', () => {
  if (appState.starting) { // the camera being opened was requested under the previous mode
    nodes.precisionMode.value = precision.mode;
    return;
  }
  settings.update({ tracking: { precisionMode: nodes.precisionMode.value } });
  if (precision.mode !== nodes.precisionMode.value) applyPrecisionMode();
  queueModeRestart();
});

nodes.calibrationBtn?.addEventListener('click', startCalibration);
nodes.calibrationRetry?.addEventListener('click', startCalibration);
nodes.calibrationClose?.addEventListener('click', () => nodes.calibrationDialog.close());

const backgroundControl = el('camera-background');
if (backgroundControl) {
  backgroundControl.value = settings.get().overlays.background;
  settings.subscribe(({ overlays }) => { backgroundControl.value = overlays.background; });
  backgroundControl.addEventListener('change', () => settings.update({ overlays: { background: backgroundControl.value } }));
}
const sizeControl = el('angle-size');
const contrastControl = el('angle-contrast');
if (sizeControl && contrastControl) {
  function applyAngleDisplay({ overlays }) {
    const auto = window.matchMedia?.('(max-width: 900px)').matches ? 'large' : 'compact';
    sizeControl.value = overlays.angleSize === 'auto' ? auto : overlays.angleSize;
    contrastControl.checked = overlays.angleContrast;
    document.documentElement.dataset.angleSize = sizeControl.value;
    document.documentElement.dataset.angleContrast = String(contrastControl.checked);
  }
  applyAngleDisplay(settings.get());
  settings.subscribe(applyAngleDisplay);
  sizeControl.addEventListener('change', () => settings.update({ overlays: { angleSize: sizeControl.value } }));
  contrastControl.addEventListener('change', () => settings.update({ overlays: { angleContrast: contrastControl.checked } }));
}

nodes.showAngles.addEventListener('change', () => {
  settings.update({ overlays: { showDegreeLabels: nodes.showAngles.checked } });
});

nodes.showArcs.addEventListener('change', () => {
  settings.update({ overlays: { showAngleArcs: nodes.showArcs.checked } });
});

// Analytics Drawer Listeners
nodes.openRecordingsBtn.addEventListener('click', () => {
  nodes.analyticsDrawer.hidden = !nodes.analyticsDrawer.hidden;
  nodes.analyticsDrawer.classList.toggle('open', !nodes.analyticsDrawer.hidden);
  if (!nodes.analyticsDrawer.hidden) {
    updateSessionsList();
    nodes.analyticsDrawer.scrollIntoView({ behavior: 'smooth' });
  }
});

nodes.closeAnalyticsBtn.addEventListener('click', () => {
  nodes.analyticsDrawer.hidden = true;
  nodes.analyticsDrawer.classList.remove('open');
  player.pause();
});

nodes.playPauseBtn.addEventListener('click', () => player.toggle());
nodes.stepBackBtn.addEventListener('click', () => player.step(-1));
nodes.stepFwdBtn.addEventListener('click', () => player.step(1));
nodes.timelineScrubber.addEventListener('input', e => player.seek(Number(e.target.value)));

document.querySelectorAll('.speed-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    player.setSpeed(Number(btn.dataset.speed));
  });
});

nodes.chartJointSelect.addEventListener('change', () => {
  if (appState.currentSessionViewing) {
    const cur = player.getCurrentFrame()?.index ?? 0;
    chart.render({
      frames: appState.currentSessionViewing.frames,
      jointKey: nodes.chartJointSelect.value,
      currentFrameIdx: cur,
    });
  }
});

nodes.exportJsonBtn.addEventListener('click', () => {
  if (!appState.currentSessionViewing) return;
  const jsonStr = exportToJSON(appState.currentSessionViewing);
  downloadFile(jsonStr, `${appState.currentSessionViewing.id}.json`, 'application/json');
});

nodes.exportRepsBtn?.addEventListener('click', () => {
  const session = appState.currentSessionViewing;
  if (!session) return;
  const reps = analyzeReps(analysisFrames(session), session.exerciseId);
  if (!reps.length) {
    announce('No repetitions with enough tracking data to export for this session.');
    return;
  }
  downloadFile(exportRepsToCSV(reps, profileFor(session.exerciseId)?.phases), `${session.id}-reps.csv`, 'text/csv');
});

nodes.exportCsvBtn.addEventListener('click', () => {
  if (!appState.currentSessionViewing) return;
  const csvStr = exportToCSV(appState.currentSessionViewing);
  downloadFile(csvStr, `${appState.currentSessionViewing.id}.csv`, 'text/csv');
});

// Continuity export-all / import (origin migration). Local files only.
function continuityStatus(message) {
  if (nodes.continuityStatus) nodes.continuityStatus.textContent = message;
  announce(message);
}

if (nodes.continuityBanner) {
  try {
    if (localStorage.getItem(CONTINUITY_NOTICE_KEY)) nodes.continuityBanner.hidden = true;
  } catch { /* storage unavailable: banner simply stays */ }
  nodes.continuityBannerDismiss?.addEventListener('click', () => {
    nodes.continuityBanner.hidden = true;
    try { localStorage.setItem(CONTINUITY_NOTICE_KEY, '1'); } catch { /* ignore */ }
  });
}

// Settings restore defaults on only when this origin has no saved settings.
if (nodes.importBundleSettings) {
  try { nodes.importBundleSettings.checked = !localStorage.getItem(SETTINGS_STORAGE_KEY); }
  catch { nodes.importBundleSettings.checked = false; }
}

nodes.exportAllBtn?.addEventListener('click', async () => {
  nodes.exportAllBtn.disabled = true;
  try {
    requireProfile();
    const { bundle, videoBlobs, report } = await buildBundle({
      sessionStorage: storage,
      videoStore,
      storage: localStorage,
      sourceOrigin: location.origin,
      includeVideos: Boolean(nodes.exportAllVideos?.checked),
    });
    const withVideos = videoBlobs.size > 0;
    downloadBlob(await bundleToBlob(bundle, videoBlobs), bundleFilename(bundle, { withVideos }));
    const notes = [];
    if (report.missingSessionIds.length) notes.push(`${report.missingSessionIds.length} index entries had no data and were skipped`);
    if (report.videosMissing.length) notes.push(`${report.videosMissing.length} videos could not be read`);
    continuityStatus(
      `Exported ${report.sessionCount} sessions and settings${withVideos ? ` with ${report.videosIncluded} videos (zip)` : ' (JSON)'}. ` +
      'The file contains movement data and possibly video of you; keep it private.' +
      (notes.length ? ` Note: ${notes.join('; ')}.` : ''));
  } catch (err) {
    continuityStatus(`Export failed: ${err?.message || err}`);
  } finally {
    nodes.exportAllBtn.disabled = false;
  }
});

nodes.importBundleBtn?.addEventListener('click', () => nodes.importBundleFile?.click());

nodes.importBundleFile?.addEventListener('change', async () => {
  const file = nodes.importBundleFile.files?.[0];
  nodes.importBundleFile.value = '';
  if (!file) return;
  let importStarted = false;
  let resultMessage;
  try {
    const { bundle, videoBlobs } = await parseBundleFile(file);
    const plan = planImport(bundle, storage.getIndex().map(item => item.id));
    if (!plan.validation.ok) {
      continuityStatus(plan.validation.fatal.join(' '));
      return;
    }
    if (plan.overCapacityCount > 0 && !confirm(
      `Based on the current library and the ${MAX_SESSIONS}-session limit, ` +
      `${plan.overCapacityCount} of ${plan.freshCount} new sessions may be skipped. ` +
      'Existing local sessions and videos will not be removed to make room. Continue?')) {
      continuityStatus('Import cancelled; this import made no changes.');
      return;
    }
    importStarted = true;
    const summary = await importBundle({
      bundle,
      videoBlobs,
      sessionStorage: storage,
      videoStore,
      settingsManager: settings,
      importSettings: Boolean(nodes.importBundleSettings?.checked),
    });
    resultMessage = describeImportSummary(summary);
    if (summary.settingsApplied) {
      populateSettingsForm();
      applySettingsToUI();
      switchExercise(settings.get().exercise.activeExercise);
    }
    updateSessionsList();
    continuityStatus(resultMessage);
  } catch (err) {
    const detail = err?.message || err;
    if (resultMessage) {
      continuityStatus(`${resultMessage} The app view could not refresh. Reload and check Sessions: ${detail}`);
    } else if (importStarted) {
      continuityStatus(`Import interrupted. Some changes may already have been saved. Reload and check Sessions before retrying: ${detail}`);
    } else {
      continuityStatus(`Import could not start; nothing was changed by this import: ${detail}`);
    }
  }
});

// Shared module navigation: Anatomy unlocks only where the preview gate
// already authorizes the surface; the nav itself grants nothing. Per-capability
// decisions (anatomy/capability-gate.mjs) can only narrow what that surface offers.
const anatomyCapabilities = resolveAnatomyCapabilities({ surfaceAuthorized: anatomyDevPage });
if (nodes.moduleNavAnatomy) {
  const names = available => Object.entries(anatomyCapabilities)
    .filter(([, c]) => c.available === available).map(([id]) => ANATOMY_CAPABILITIES[id].label).join('; ');
  const note = anatomyDevPage
    ? `Anatomy preview (gated) on this address. Available: ${names(true)}. Held back: ${names(false)}.`
    : anatomyLockReason(false);
  nodes.moduleNavAnatomy.title = note;
  if (nodes.anatomyLockNote) nodes.anatomyLockNote.textContent = note;
}
if (anatomyDevPage && nodes.moduleNavAnatomy) {
  nodes.moduleNavAnatomy.disabled = false;
  const lockIcon = nodes.moduleNavAnatomy.querySelector('[aria-hidden]');
  if (lockIcon) lockIcon.hidden = true;
  nodes.moduleNavAnatomy.addEventListener('click', () => {
    const tools = el('anatomy-tools');
    if (tools && !tools.hidden) tools.open = true;
    (tools && !tools.hidden ? tools : nodes.stage)?.scrollIntoView({
      block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  });
}

nodes.setGhostBtn.addEventListener('click', () => {
  const curFrame = player.getCurrentFrame();
  if (curFrame?.landmarks) {
    overlay.setGhostPose(curFrame.landmarks);
    settings.update({ overlays: { showGhost: true } });
    nodes.cfgOverlayGhost.checked = true;
    announce('Selected frame set as ghost reference skeleton overlay.');
  }
});

if (nodes.sessionSelectTop) {
  nodes.sessionSelectTop.addEventListener('change', (e) => {
    if (e.target.value) {
      loadSessionForPlayback(e.target.value);
    }
  });
}

nodes.deleteSessionBtn.addEventListener('click', async () => {
  if (!appState.currentSessionViewing) return;
  const id = appState.currentSessionViewing.id;
  if (appState.currentSessionViewing.hasVideo && !await videoStore.deleteVideo(id)) {
    announce('Could not remove the video. Keep this session and retry deletion.', true);
    return;
  }
  if (!storage.deleteSession(id)) {
    announce('Could not remove the session. Please retry.', true);
    return;
  }
  resetReplayView('Session deleted.');
  announce('Session deleted from local storage.');
});

// Settings Modal Listeners
nodes.openSettingsBtn.addEventListener('click', () => {
  populateSettingsForm();
  nodes.settingsDialog.showModal();
});

nodes.closeSettingsBtn.addEventListener('click', () => {
  nodes.settingsDialog.close();
});

document.querySelectorAll('.tab-btn').forEach(tabBtn => {
  tabBtn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

    tabBtn.classList.add('active');
    tabBtn.setAttribute('aria-selected', 'true');
    const targetContent = el(tabBtn.dataset.tab);
    if (targetContent) targetContent.classList.add('active');
  });
});

function populateSettingsForm() {
  const cfg = settings.get();
  nodes.cfgCameraFacing.value = cfg.camera.facingMode;
  nodes.cfgCameraMirror.value = cfg.camera.mirroring;
  nodes.cfgCameraRes.value = cfg.camera.resolution;

  nodes.cfgTrackModel.value = cfg.tracking.model;
  nodes.cfgTrackAutoFallback.checked = cfg.tracking.autoFallback;
  nodes.cfgTrackSmoothing.value = cfg.tracking.smoothing;
  nodes.cfgTrackConfidence.value = String(cfg.tracking.confidenceThreshold);
  nodes.cfgTrackLevel.checked = cfg.tracking.levelGuidance;
  nodes.cfgTrackTiltFix.checked = cfg.tracking.tiltCorrection;
  if (nodes.cfgTrackAngleDim) {
    nodes.cfgTrackAngleDim.value = cfg.tracking.angleDimension || 'auto';
  }

  nodes.cfgOverlaySkeleton.checked = cfg.overlays.showSkeleton;
  nodes.cfgOverlayJoints.checked = cfg.overlays.showJointMarkers;
  nodes.cfgOverlayLabels.checked = cfg.overlays.showDegreeLabels;
  nodes.cfgOverlayArcs.checked = cfg.overlays.showAngleArcs;
  nodes.cfgOverlayTrails.checked = cfg.overlays.showMotionTrails;
  nodes.cfgOverlayPredict.checked = cfg.overlays.predictiveOverlay;
  nodes.cfgOverlayConvention.value = cfg.overlays.angleConvention;
  applyAngleConvention(cfg.overlays.angleConvention);
  if (nodes.cfgOverlayDirection) nodes.cfgOverlayDirection.checked = cfg.overlays.showDirection;
  nodes.cfgOverlaySymHud.checked = cfg.overlays.showSymmetryHUD;
  nodes.cfgOverlayGhost.checked = cfg.overlays.showGhost;

  nodes.cfgExerciseSensitivity.value = cfg.exercise.sensitivity;
  nodes.cfgExerciseAudio.checked = cfg.exercise.audioCues;
  if (nodes.cfgExerciseVoice) {
    nodes.cfgExerciseVoice.checked = Boolean(cfg.exercise.voiceCoach);
  }

  const usage = storage.getStorageEstimate();
  const kb = Math.round(usage.bytes / 1024);
  nodes.storageEstimateLabel.textContent = `${usage.count} sessions stored (~${kb} KB locally)`;
}

/**
 * Pushes persisted settings into quick controls and live subsystems so the UI
 * matches storage on load, after edits, and after a reset.
 */
function applySettingsToUI() {
  const cfg = settings.get();
  nodes.analysisMode.value = cfg.exercise.activeExercise;
  nodes.showAngles.checked = cfg.overlays.showDegreeLabels;
  nodes.showArcs.checked = cfg.overlays.showAngleArcs;
  if (!appState.active && !appState.starting) nodes.modelChoice.value = cfg.tracking.model;
  updateAngleDimUI(cfg.tracking.angleDimension, appState.lastView);
  filter.setVisibilityThreshold(cfg.tracking.confidenceThreshold);
  if (filter.presetName !== cfg.tracking.smoothing) filter.setPreset(cfg.tracking.smoothing);
  if (worldFilter.presetName !== cfg.tracking.smoothing) worldFilter.setPreset(cfg.tracking.smoothing);
  adaptive.autoFallbackEnabled = cfg.tracking.autoFallback;
  // Only on a real change (reset to defaults, import): applying a mode restarts its checks,
  // and a live camera restarts so its model matches the mode shown.
  if (precision.mode !== cfg.tracking.precisionMode) {
    applyPrecisionMode();
    queueModeRestart();
  }
  guidedRom.update({ exerciseId: cfg.exercise.activeExercise, live: appState.active, starting: appState.starting });
  audio.setEnabled(cfg.exercise.audioCues);
  audio.setVoiceCoachEnabled(cfg.exercise.voiceCoach);
  appState.activeExerciseInstance?.setSensitivity(cfg.exercise.sensitivity);
}

// Bind Settings Form Changes
function bindSettingsInputs() {
  const save = () => {
    settings.update({
      camera: {
        facingMode: nodes.cfgCameraFacing.value,
        mirroring: nodes.cfgCameraMirror.value,
        resolution: nodes.cfgCameraRes.value,
      },
      tracking: {
        model: nodes.cfgTrackModel.value,
        autoFallback: nodes.cfgTrackAutoFallback.checked,
        smoothing: nodes.cfgTrackSmoothing.value,
        confidenceThreshold: Number(nodes.cfgTrackConfidence.value),
        angleDimension: nodes.cfgTrackAngleDim ? nodes.cfgTrackAngleDim.value : 'auto',
        levelGuidance: nodes.cfgTrackLevel.checked,
        tiltCorrection: nodes.cfgTrackTiltFix.checked,
      },
      overlays: {
        showSkeleton: nodes.cfgOverlaySkeleton.checked,
        showJointMarkers: nodes.cfgOverlayJoints.checked,
        showDegreeLabels: nodes.cfgOverlayLabels.checked,
        showAngleArcs: nodes.cfgOverlayArcs.checked,
        showMotionTrails: nodes.cfgOverlayTrails.checked,
        predictiveOverlay: nodes.cfgOverlayPredict.checked,
        angleConvention: nodes.cfgOverlayConvention.value,
        showDirection: nodes.cfgOverlayDirection ? nodes.cfgOverlayDirection.checked : false,
        showSymmetryHUD: nodes.cfgOverlaySymHud.checked,
        showGhost: nodes.cfgOverlayGhost.checked,
      },
      exercise: {
        sensitivity: nodes.cfgExerciseSensitivity.value,
        audioCues: nodes.cfgExerciseAudio.checked,
        voiceCoach: nodes.cfgExerciseVoice ? nodes.cfgExerciseVoice.checked : false,
      },
    });

    applySettingsToUI();
  };

  const inputs = [
    nodes.cfgCameraFacing, nodes.cfgCameraMirror, nodes.cfgCameraRes,
    nodes.cfgTrackModel, nodes.cfgTrackAutoFallback, nodes.cfgTrackSmoothing,
    nodes.cfgTrackConfidence, nodes.cfgTrackLevel, nodes.cfgTrackTiltFix, nodes.cfgOverlaySkeleton, nodes.cfgOverlayJoints,
    nodes.cfgOverlayLabels, nodes.cfgOverlayArcs, nodes.cfgOverlayTrails, nodes.cfgOverlayPredict, nodes.cfgOverlayConvention, nodes.cfgOverlayDirection,
    nodes.cfgOverlaySymHud, nodes.cfgOverlayGhost,
    nodes.cfgExerciseSensitivity, nodes.cfgExerciseAudio,
  ];
  if (nodes.cfgExerciseVoice) inputs.push(nodes.cfgExerciseVoice);
  if (nodes.cfgTrackAngleDim) inputs.push(nodes.cfgTrackAngleDim);

  for (const input of inputs) {
    input.addEventListener('change', save);
  }
  // Enabling a sensor feature mid-capture starts motion sensing from this user gesture
  // (iOS grants DeviceMotion only from one); start() is a no-op when already listening.
  for (const input of [nodes.cfgTrackLevel, nodes.cfgTrackTiltFix]) {
    input.addEventListener('change', () => {
      if (input.checked && appState.active) deviceLevel.start();
    });
  }

  if (nodes.angleDimToggle) {
    nodes.angleDimToggle.addEventListener('click', () => {
      const cur = settings.get().tracking.angleDimension || 'auto';
      const next = ANGLE_MODES[(ANGLE_MODES.indexOf(cur) + 1) % ANGLE_MODES.length];
      settings.update({ tracking: { angleDimension: next } });
      updateAngleDimUI(next, appState.lastView);
    });
  }
}

nodes.resetDefaultsBtn.addEventListener('click', () => {
  settings.reset();
  populateSettingsForm();
  applySettingsToUI();
  switchExercise(settings.get().exercise.activeExercise);
  announce('Settings reset to defaults.');
});

nodes.clearAllSessionsBtn.addEventListener('click', async () => {
  const count = storage.getIndex().length;
  if (count > 0 && !confirm(
    `Clear all ${count} saved sessions and their videos from this browser? ` +
    'Export all from the Sessions panel first if you want a backup. This cannot be undone.')) return;
  if (storage.getIndex().some(s => s.hasVideo) && !await videoStore.clearAll()) {
    announce('Could not clear videos. Sessions are still listed so you can retry.', true);
    return;
  }
  if (!storage.clearAll()) {
    announce('Could not clear the session list. Please retry.', true);
    return;
  }
  resetReplayView('No session loaded.');
  populateSettingsForm();
  announce('All local sessions and stored videos cleared.');
});

window.addEventListener('pagehide', stopCamera);
window.addEventListener('pageshow', () => { nodes.includeVideo.checked = false; });
// Direct visits and Movement lab keep the default Add-ons destination.
if (location.hash === '#home') document.querySelector('.ironvane-bar a').href = '../#/home';

// The controlled exits can wait for MediaRecorder's final chunk, then the
// IndexedDB commit. Browser close and OS termination cannot await pagehide.
let leaving = false;
for (const link of document.querySelectorAll('.ironvane-bar a, a.brand, a.module-nav-item')) {
  link.addEventListener('click', async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (!recorder.isRecording && !appState.stoppingRecording) return;
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    try {
      const saved = appState.stoppingRecording || stopRecording();
      stopCamera();
      if (await saved) location.assign(link.href);
    } finally {
      leaving = false;
    }
  });
}
window.addEventListener('beforeunload', event => {
  if (!recorder.isRecording && !appState.stoppingRecording) return;
  try { requireProfile(); } catch { return; }
  event.preventDefault();
  event.returnValue = true;
});

// Initialize application on load
bindSettingsInputs();
clearMetricsUI();
setLiveUI(false);
updateSessionsList();
applySettingsToUI();
applyPrecisionMode();
switchExercise('free');
renderQualityPanel();

// The development preview offers the body reference, the illustrative guides and Study together,
// so it mounts only while all three are available; holding any one of them holds the preview.
const ANATOMY_PREVIEW_CAPABILITIES = ['bodyReference', 'educationalOverlays', 'studyPractice'];
if (ANATOMY_PREVIEW_CAPABILITIES.every(id => isAnatomyCapabilityAvailable(id, { surfaceAuthorized: anatomyDevPage })) &&
    nodes.stage && nodes.anatomyCanvas && nodes.video) {
  void import('./anatomy/dev-preview.mjs').then(({ mountDevelopmentPreview }) => {
    anatomyDevPreview = mountDevelopmentPreview({
      anchor: el('anatomy-controls-anchor') ?? nodes.stage, canvas: nodes.anatomyCanvas, video: nodes.video,
      cameraState() {
        if (anatomyDevPendingPermissions > 0 || appState.starting) return 'pending';
        return appState.active || appState.stream || nodes.video.srcObject ? 'live' : 'idle';
      },
      stopLive: stopCamera,
      openTimingTaps: openDevelopmentTimingTaps,
      onStudyEntered: retireDevelopmentStage,
      onError: () => reportAnatomyError('Local development component unavailable'),
    });
    anatomyBridge = anatomyDevPreview;
    const tools = el('anatomy-tools');
    if (tools && anatomyDevPreview) tools.hidden = false;
    syncAnatomy();
  }).catch(() => reportAnatomyError('Could not mount Anatomy development controls'));
}

const exportVideoButton = el('export-video-btn');
let videoExport = null;
exportVideoButton?.addEventListener('click', async () => {
  if (videoExport) {
    videoExport.abort();
    return;
  }
  const session = appState.currentSessionViewing;
  if (!session) return;
  const status = el('export-video-status');
  const controller = new AbortController();
  videoExport = controller;
  exportVideoButton.textContent = 'Cancel video export';
  status.textContent = 'Preparing video. Keep this tab open.';
  try {
    const { annotatedVideo } = await import('./sessions/annotated-export.mjs');
    const source = await videoStore.getVideo(session.id);
    let last = -1;
    const blob = await annotatedVideo(session, source, controller.signal, seconds => {
      if (seconds !== last) status.textContent = 'Exporting ' + seconds + ' s. Keep this tab open.';
      last = seconds;
    });
    if (controller.signal.aborted || session !== appState.currentSessionViewing) throw new Error('Export cancelled.');
    downloadBlob(blob, session.id + '-angles.' + (blob.type.includes('mp4') ? 'mp4' : 'webm'));
    status.textContent = 'Video ready. Check your downloads.';
  } catch (error) {
    status.textContent = error.message || 'Video export failed.';
  } finally {
    videoExport = null;
    exportVideoButton.textContent = 'Export video with angles';
  }
});
window.addEventListener('pagehide', () => videoExport?.abort());

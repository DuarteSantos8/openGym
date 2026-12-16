/**
 * MediaPipe Pose Landmarker lifecycle manager and execution runner.
 * Features inference resolution decoupling for high FPS and low latency.
 */

import { canReadPoseVideo, confirmPoseInput, preparePoseInput, takePoseInputRequest } from '../anatomy/pose-input-broker.mjs';

export const SDK_VERSION = '1.2.3';
import { assetBase, MODEL_URLS, readModel } from './model-assets.mjs';
export { MODEL_URLS } from './model-assets.mjs';

/** Most to least accurate; each step is faster. */
export const MODEL_LADDER = Object.freeze(['heavy', 'full', 'lite']);

export const INFERENCE_PRESETS = Object.freeze({
  adaptive: { width: null, height: null, label: 'Adaptive (subject-size aware)' },
  speed: { width: 360, height: 270, label: 'Speed (360p)' },
  balanced: { width: 480, height: 360, label: 'Balanced (480p)' },
  high: { width: 720, height: 540, label: 'High (720p)' },
  direct: { width: null, height: null, label: 'Direct (Native)' },
});

export class MediaPipeRunner {
  #detecting = false;
  #inputClaim = null;

  constructor({
    confidenceThreshold = 0.55,
    preferredModel = 'heavy',
    inferencePreset = 'adaptive',
    loadVision,
    fetchModel = loadVision ? null : readModel,
    downloadTimeoutMs = 25000,
  } = {}) {
    this.loadVision = loadVision ?? (() => import('@mediapipe/tasks-vision'));
    this.fetchModel = fetchModel;
    this.downloadTimeoutMs = downloadTimeoutMs;
    // Incremented by every initialize()/close(); an initialization only installs its
    // landmarker if no newer initialize() or close() happened while it was loading.
    this.generation = 0;
    this.subjectExtent = null;
    this.confidenceThreshold = confidenceThreshold;
    this.preferredModel = preferredModel;

    this.landmarker = null;
    this.activeModel = null;
    this.activeDelegate = null;
    this.isInitializing = false;

    this.inferencePreset = inferencePreset;
    this.targetWidth = 480;
    this.targetHeight = 360;
    this.setInferencePreset(inferencePreset);

    this.offscreenCanvas = null;
    this.offscreenCtx = null;
    this.minSubjectPx = 320;
    this.enhancer = null;
    this.enhanceCanvas = null;
    this.enhanceCtx = null;
    this.enhancementMaxHeight = 480;
  }

  /** Source pixels to keep on the person for the landmark crop (precision modes ask for more). */
  setMinSubjectPx(px) {
    this.minSubjectPx = Number.isFinite(px) && px >= 128 ? px : 320;
  }

  setEnhancementMaxHeight(height) {
    this.enhancementMaxHeight = Number.isFinite(height) ? Math.max(288, Math.min(720, height)) : 480;
  }

  /**
   * Optional pixel transform for the INFERENCE copy only: `(imageData) => void`, in place.
   * The camera element, recordings and the anatomy pose input never see enhanced pixels,
   * and a whole-frame transform leaves landmark coordinates aligned with the original.
   */
  setEnhancer(fn) {
    this.enhancer = typeof fn === 'function' ? fn : null;
  }

  /**
   * Tells the runner how tall the person is in the frame (normalized 0..1), from the
   * previous result. The landmark model crops the person to a 256x256 input; if the
   * downscaled frame gives that crop fewer source pixels than it needs, detail is
   * lost to upsampling. Adaptive mode picks the smallest frame size that still
   * leaves the person >= minSubjectPx tall, so a near subject is cheap and a far one
   * keeps native detail.
   */
  setSubjectExtent(normHeight) {
    this.subjectExtent = Number.isFinite(normHeight) && normHeight > 0.05 ? Math.min(1, normHeight) : null;
  }

  /** Target inference height for adaptive mode, quantized to limit canvas reallocations. */
  adaptiveTargetHeight(nativeHeight) {
    const minSubjectPx = this.minSubjectPx;
    const floor = 288;
    const native = Math.max(floor, nativeHeight || 480);
    if (!this.subjectExtent) return Math.min(native, 480); // no person yet: cheap detection pass
    const needed = Math.ceil(minSubjectPx / this.subjectExtent / 48) * 48;
    return Math.max(floor, Math.min(native, needed));
  }

  setInferencePreset(preset) {
    this.inferencePreset = preset in INFERENCE_PRESETS ? preset : 'adaptive';
    const cfg = INFERENCE_PRESETS[this.inferencePreset];
    if (cfg && cfg.width) {
      this.targetWidth = cfg.width;
      this.targetHeight = cfg.height;
    }
  }

  /**
   * Initializes or re-initializes the PoseLandmarker.
   * @param {string} [modelChoice] 'heavy' | 'full'
   * @param {Function} [onStatusUpdate] Callback for loading progress strings
   */
  async initialize(modelChoice = this.preferredModel, onStatusUpdate = () => {}) {
    this.download?.abort();
    const generation = ++this.generation;
    this.isInitializing = true;
    onStatusUpdate('Loading MediaPipe vision tasks library…');

    const { FilesetResolver, PoseLandmarker } = await this.loadVision();
    const fileset = await FilesetResolver.forVisionTasks(assetBase() + 'wasm');

    const start = Math.max(0, MODEL_LADDER.indexOf(modelChoice));
    const modelsToTry = MODEL_LADDER.slice(start);
    let lastError = null;

    for (const model of modelsToTry) {
      if (generation !== this.generation) return {success:false, stale:true};
      // Bound the entire transfer, including the response body, and reuse it across delegates.
      let asset = {modelAssetPath: MODEL_URLS[model]};
      if (this.fetchModel) {
        const controller = this.download = new AbortController();
        // Allow the smallest remaining model more time on slow connections.
        const timeout = model === 'lite' ? this.downloadTimeoutMs * 4 : this.downloadTimeoutMs;
        const timer = setTimeout(() => controller.abort(), timeout);
        try {
          onStatusUpdate(`Downloading ${model.toUpperCase()} model...`);
          const response = await this.fetchModel(MODEL_URLS[model], {signal:controller.signal});
          if (!response.ok) throw new Error(`Model download failed (${response.status})`);
          asset = {modelAssetBuffer:new Uint8Array(await response.arrayBuffer())};
        } catch (error) {
          if (generation !== this.generation) return {success:false, stale:true};
          lastError = error;
          continue;
        } finally {
          clearTimeout(timer);
          if (this.download === controller) this.download = null;
        }
      }
      for (const delegate of ['GPU', 'CPU']) {
        if (generation !== this.generation) return {success:false, stale:true};
        try {
          onStatusUpdate(`Initializing ${model.toUpperCase()} model (${delegate})…`);
          const landmarker = await PoseLandmarker.createFromOptions(fileset, {
            baseOptions: {
              ...asset,
              delegate,
            },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: this.confidenceThreshold,
            minPosePresenceConfidence: this.confidenceThreshold,
            minTrackingConfidence: this.confidenceThreshold,
            outputSegmentationMasks: false,
          });

          if (generation !== this.generation) {
            // Superseded by a newer initialize() or close(): discard instead of
            // replacing the tracker that the newer call installed.
            landmarker.close();
            return { success: false, stale: true, model, delegate };
          }

          if (this.landmarker) {
            this.landmarker.close();
          }

          this.landmarker = landmarker;
          this.activeModel = model;
          this.activeDelegate = delegate;
          this.isInitializing = false;

          onStatusUpdate(`Tracker ready: ${model.toUpperCase()} (${delegate})`);
          return {
            success: true,
            model,
            delegate,
          };
        } catch (err) {
          console.warn(`MediaPipe initialization failed for ${model}/${delegate}:`, err);
          lastError = err;
        }
      }
    }

    this.isInitializing = false;
    throw lastError ?? new Error('Failed to initialize any MediaPipe PoseLandmarker model.');
  }

  _getScaledSource(video) {
    const claim = this.#inputClaim;
    if (claim) {
      if (claim.selected) claim.invalid = true;
      claim.selected = true;
      if (claim.video !== video) claim.invalid = true;
    }
    if (typeof document === 'undefined') return video;
    // The direct preset is the diagnostic reference input: it always receives the video itself.
    if (this.enhancer && this.inferencePreset !== 'direct') {
      if (claim) claim.invalid = true; // the anatomy pose input is only ever built from unprocessed pixels
      return this._getEnhancedSource(video) ?? video;
    }
    if (this.inferencePreset === 'direct') return video;

    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const vw = sourceWidth || 640;
    const vh = sourceHeight || 480;
    const aspect = vw / vh;

    let tw;
    let th;
    if (this.inferencePreset === 'adaptive') {
      th = this.adaptiveTargetHeight(vh);
      if (th >= vh) return video; // full resolution needed: skip the extra copy
      tw = Math.round(th * aspect);
    } else {
      tw = this.targetWidth;
      th = Math.round(tw / aspect);
    }

    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: false });
    }

    if (this.offscreenCanvas.width !== tw || this.offscreenCanvas.height !== th) {
      this.offscreenCanvas.width = tw;
      this.offscreenCanvas.height = th;
    }

    const eligible = claim && !claim.invalid && claim.video === video && canReadPoseVideo(video, sourceWidth, sourceHeight);
    let context, canvas;
    try {
      context = this.offscreenCtx;
      context.drawImage(video, 0, 0, tw, th);
      canvas = this.offscreenCanvas;
    } catch {
      return video;
    }
    if (eligible) claim.scaled = { canvas, context, sourceWidth, sourceHeight, width: tw, height: th };
    return canvas;
  }

  /**
   * Draws the frame to a CPU-backed canvas, applies the enhancer and returns that canvas.
   * It is a different canvas from the scaling one and is never offered as an anatomy pose
   * input, so an enhanced frame cannot leave the inference path. Returns null on failure.
   */
  _getEnhancedSource(video) {
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    // CPU cost grows with pixel count (bench: ~12-23 ms at 480p on a desktop), so the enhanced
    // copy is capped whatever the camera delivers, and never exceeds a fixed input preset.
    const wanted = this.inferencePreset === 'adaptive' ? this.adaptiveTargetHeight(vh) : Math.round(this.targetWidth * vh / vw);
    const th = Math.max(1, Math.min(vh, this.enhancementMaxHeight, wanted));
    const tw = Math.round(th * vw / vh);
    try {
      if (!this.enhanceCanvas) {
        this.enhanceCanvas = document.createElement('canvas');
        this.enhanceCtx = this.enhanceCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (this.enhanceCanvas.width !== tw || this.enhanceCanvas.height !== th) {
        this.enhanceCanvas.width = tw;
        this.enhanceCanvas.height = th;
      }
      this.enhanceCtx.drawImage(video, 0, 0, tw, th);
      const image = this.enhanceCtx.getImageData(0, 0, tw, th);
      this.enhancer(image);
      this.enhanceCtx.putImageData(image, 0, 0);
      return this.enhanceCanvas;
    } catch {
      return null; // unprocessed input is always a valid fallback
    }
  }

  /**
   * Performs synchronous pose detection for a video frame.
   * Feeds the scaled inference canvas to minimize GPU texture transfer overhead.
   * @param {HTMLVideoElement} video
   * @param {number} timestampMs
   * @param {object} [inputRequest] Internal, one-use opt-in from the anatomy broker.
   * @returns {{ landmarks: Array<Object>|null, worldLandmarks: Array<Object>|null }}
   */
  detectForVideo(video, timestampMs, inputRequest = undefined) {
    const nested = this.#detecting;
    // Even a nested stock call can overwrite the reusable scaling canvas.
    if (this.#inputClaim) this.#inputClaim.invalid = true;
    this.#detecting = true;
    try {
      if (!this.landmarker) return { landmarks: null, worldLandmarks: null };
      const claim = !nested && inputRequest !== undefined ? takePoseInputRequest(inputRequest, this, timestampMs, video) : null;
      if (claim) this.#inputClaim = claim;
      const source = this._getScaledSource(video);
      if (claim && source !== video) preparePoseInput(claim, source);
      const result = this.landmarker.detectForVideo(source, timestampMs);
      const pose = {
        landmarks: result.landmarks?.[0] ?? null,
        worldLandmarks: result.worldLandmarks?.[0] ?? null,
      };
      if (claim?.lease) confirmPoseInput(claim, result, pose);
      return pose;
    } finally {
      if (!nested) this.#inputClaim = null;
      this.#detecting = nested;
    }
  }

  close() {
    this.download?.abort();
    this.isInitializing = false;
    this.generation++;
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.activeModel = null;
    this.activeDelegate = null;
    this.offscreenCanvas = null;
    this.offscreenCtx = null;
    this.enhanceCanvas = null;
    this.enhanceCtx = null;
  }
}

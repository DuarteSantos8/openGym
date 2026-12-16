// Classic worker so MediaPipe's WASM loader can use importScripts.
let model;
self.onmessage = async ({data}) => {
  try {
    if (data.init) {
      const {MODEL_URLS, readModel} = await import('./model-assets.mjs');
      const {FilesetResolver, PoseLandmarker} = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(data.base + 'wasm');
      const response = await readModel(MODEL_URLS[data.init], {}, data.base);
      const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
      model = await PoseLandmarker.createFromOptions(files, {
        baseOptions:{modelAssetBuffer, delegate:'CPU'},
        runningMode:'IMAGE', numPoses:1, minPoseDetectionConfidence:.55, minPosePresenceConfidence:.55,
      });
      // Pay the first WASM invocation cost before accepting a camera frame.
      model.detect(new OffscreenCanvas(256,256));
      self.postMessage({ready:true});
      return;
    }
    self.postMessage({points:model.detect(data.frame).landmarks[0] ?? null});
  } catch {
    self.postMessage({failed:true});
  } finally {
    data.frame?.close();
  }
};

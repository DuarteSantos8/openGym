import { OverlayRenderer } from '../overlays/overlay-renderer.mjs';
import { TimelinePlayer } from './timeline-player.mjs';

export function sampleIndex(frames, ms) {
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (frames[mid].timeMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  const frame = frames[lo - 1];
  return frame && ms - frame.timeMs <= 250 ? lo - 1 : -1;
}

// An isolated player keeps export independent of scrubbing in the sessions panel.
export async function annotatedVideo(session, source, signal, progress) {
  if (!source?.size) throw new Error('No saved camera video. Import the original ZIP with videos included.');
  if (!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('Video export requires a browser with canvas recording support.');
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const url = URL.createObjectURL(source);
  const output = document.createElement('canvas');
  const layer = document.createElement('canvas');
  const ctx = output.getContext('2d');
  const overlay = new OverlayRenderer(layer);
  const player = new TimelinePlayer();
  player.loadSession(session);
  const chunks = [];
  let stream, recorder, raf, timeout;
  let checkVisibility;
  try {
    await new Promise((resolve, reject) => {
      const fail = message => reject(new Error(message));
      signal.onabort = () => fail('Export cancelled.');
      if (signal.aborted) return signal.onabort();
      checkVisibility = () => {
        if (document.hidden) fail('Export interrupted. Keep the tab visible and retry.');
      };
      document.addEventListener('visibilitychange', checkVisibility);
      video.onerror = () => fail('This browser could not decode the recording.');
      const watchdog = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => fail('Video stalled. Keep this tab open and retry.'), 20000);
      };
      watchdog();
      video.ontimeupdate = watchdog;
      video.onplaying = () => {
        try {
          video.onplaying = null;
          const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
          output.width = layer.width = 2 * Math.round(video.videoWidth * scale / 2);
          output.height = layer.height = 2 * Math.round(video.videoHeight * scale / 2);
          stream = output.captureStream(30);
          const mimeType = ['video/mp4;codecs=avc1.42E01F', 'video/webm;codecs=vp8', 'video/webm']
            .find(type => MediaRecorder.isTypeSupported(type));
          recorder = new MediaRecorder(stream, mimeType ? {mimeType} : {});
          recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
          recorder.onerror = () => fail('Video encoding failed.');
          recorder.onstop = () => chunks.length ? resolve() : fail('No frames were encoded.');
          video.onended = () => recorder.stop();
          recorder.start(1000);
          let previous = -1;
          function paint() {
            if (video.ended || signal.aborted) return;
            try {
              draw();
              raf = requestAnimationFrame(paint);
            } catch (error) { reject(error); }
          }
          function draw() {
            const ms = video.currentTime * 1000;
            if (ms === previous) return;
            previous = ms;
            const index = sampleIndex(session.frames, ms);
            const sample = session.frames[index];
            ctx.drawImage(video, 0, 0, output.width, output.height);
            if (sample) {
              player.currentFrameIdx = index;
              const frame = player.getCurrentFrame();
              const angles = {...frame.angles};
              for (const key of sample.rejectedAngles ?? []) delete angles[key];
              overlay.render({...frame, angles, timestampMs:ms}, {highContrast:true, freeTracking:session.exerciseId==='free' && !sample.rejected});
              ctx.drawImage(layer, 0, 0);
            }
            const size = Math.max(13, Math.round(output.width / 34));
            ctx.fillStyle = '#081622';
            ctx.fillRect(0, 0, output.width, size * 2);
            ctx.fillStyle = '#92ffe6';
            ctx.font = 'bold ' + size + 'px sans-serif';
            const state = !sample?.landmarks ? 'No pose' : sample.rejected ? 'Low confidence' : 'Recorded';
            ctx.fillText(state + '   ' + (ms / 1000).toFixed(1) + ' s   Reps ' + (sample?.reps ?? '-'),
              size / 2, size * 1.35, output.width - size);
            progress(Math.floor(ms / 1000));
          }
          raf = requestAnimationFrame(paint);
        } catch (error) { reject(error); }
      };
      video.src = url;
      video.play().catch(reject);
    });
    return new Blob(chunks, {type:recorder.mimeType || chunks[0].type});
  } finally {
    if (checkVisibility) document.removeEventListener('visibilitychange', checkVisibility);
    signal.onabort = null;
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    video.onplaying = video.onended = video.ontimeupdate = video.onerror = null;
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

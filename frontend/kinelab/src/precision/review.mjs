import { MediaPipeRunner } from '../tracking/mediapipe-runner.mjs';
import { compareObservation } from './portable.mjs';

export function closestFrame(frames, ms) {
  let lo=0,hi=frames.length;
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if (frames[mid].timeMs<=ms) lo=mid+1;
    else hi=mid;
  }
  const before=frames[lo-1], after=frames[lo];
  const frame=after && (!before || after.timeMs-ms<ms-before.timeMs) ? after : before;
  return frame && Math.abs(ms-frame.timeMs)<=50 ? frame : null;
}

export async function reviewRecording(session, source, signal, progress) {
  if (!source?.size) throw new Error('This session has no saved video.');
  const runner=new MediaPipeRunner();
  const video=document.createElement('video');
  video.muted=true;
  video.playsInline=true;
  const url=URL.createObjectURL(source);
  const differences={};
  let count=0, matched=0, timer, callback, raf;
  const cancel=()=>runner.close();
  signal.addEventListener('abort',cancel,{once:true});
  try {
    if (signal.aborted) throw new Error('Review cancelled.');
    const model=session.captureModel==='lite' ? 'full' : 'lite';
    const result=await runner.initialize(model);
    if (signal.aborted || result?.stale) throw new Error('Review cancelled.');
    if (runner.activeModel!==model) throw new Error('Review model unavailable.');
    await new Promise((resolve,reject)=>{
      const fail=message=>reject(new Error(message));
      signal.onabort=()=>fail('Review cancelled.');
      video.onerror=()=>fail('The saved video could not be read.');
      video.onended=resolve;
      let previous=-Infinity;
      function schedule() {
        if (video.requestVideoFrameCallback) callback=video.requestVideoFrameCallback((_,meta)=>tick(meta.mediaTime));
        else raf=requestAnimationFrame(()=>tick(video.currentTime));
      }
      function tick(seconds) {
        if (signal.aborted || video.ended) return;
        try {
          const ms=seconds*1000;
          if (video.readyState>=2 && ms-previous>=200) {
            previous=ms;
            count++;
            const frame=closestFrame(session.frames,ms);
            if (frame && !frame.rejected && frame.landmarks) {
              const pose=runner.detectForVideo(video,ms);
              const delta=compareObservation(frame,pose.landmarks,video.videoWidth,video.videoHeight);
              if (Object.keys(delta).length) matched++;
              for (const [key,value] of Object.entries(delta)) (differences[key]??=[]).push(value);
            }
            progress(Math.floor(seconds));
          }
          schedule();
        } catch (error) { reject(error); }
      }
      const watchdog=()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>fail('Playback stalled. Keep this tab visible and retry.'),20000);
      };
      watchdog();
      video.ontimeupdate=watchdog;
      video.src=url;
      schedule();
      video.play().catch(reject);
    });
    return {model,count,matched,differences};
  } finally {
    signal.removeEventListener('abort',cancel);
    signal.onabort=null;
    clearTimeout(timer);
    if (callback!=null) video.cancelVideoFrameCallback(callback);
    cancelAnimationFrame(raf);
    video.onended=video.onerror=video.ontimeupdate=null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    runner.close();
  }
}

import { stripRawAngles } from './offline-analysis.mjs'

// IronVane shares browser space with unsynced workouts. A new recording must
// never evict a prior session or promise a replay when only RAM accepted video.
export async function saveRecording(session, { storage, videoStore }, requested = session.hasVideo) {
  const { videoBlob, ...motion } = session
  const stored = Boolean(requested && videoBlob?.size && await videoStore.saveImportedVideo(session.id, videoBlob))
  motion.hasVideo = stored
  if (!stored) motion.videoMimeType = null
  let result
  try {
    result = storage.insertSession(motion)
    if (result === 'failed') result = storage.insertSession(stripRawAngles(motion) ?? motion)
  } finally {
    if (stored && result !== 'saved') await videoStore.deleteVideo(session.id)
  }
  return requested && !stored && result === 'saved' ? 'motion-only' : result
}

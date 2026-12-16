import { it, expect, vi } from 'vitest'
import { saveRecording } from '../../kinelab/src/sessions/save-recording.mjs'

const clip = { id: 'synthetic', hasVideo: true, videoBlob: new Blob(['fake']), videoMimeType: 'video/webm', frames: [] }
function fixture(insert, persist = true) {
  return {
    storage: { insertSession: vi.fn(() => insert) },
    videoStore: { saveImportedVideo: vi.fn(async () => persist), deleteVideo: vi.fn() },
  }
}
it('does not claim video replay if IndexedDB failed to commit', async () => {
  const ports = fixture('saved', false)
  expect(await saveRecording(clip, ports)).toBe('motion-only')
  expect(ports.storage.insertSession).toHaveBeenCalledWith(expect.objectContaining({ hasVideo: false }))
  expect(ports.videoStore.deleteVideo).not.toHaveBeenCalled()
})
it('protects older recordings if the session library is full', async () => {
  const ports = fixture('capacity')
  expect(await saveRecording(clip, ports)).toBe('capacity')
  expect(ports.videoStore.deleteVideo).toHaveBeenCalledWith(clip.id)
  expect(ports.storage.insertSession).toHaveBeenCalledTimes(1)
})
it('never opens a video database for motion-only recording', async () => {
  const ports = fixture('saved')
  expect(await saveRecording({ ...clip, videoBlob: null, hasVideo: false }, ports)).toBe('saved')
  expect(ports.videoStore.saveImportedVideo).not.toHaveBeenCalled()
})
it('keeps a previous clip untouched on a duplicate ID', async () => {
  const ports = fixture('conflict', false)
  expect(await saveRecording(clip, ports)).toBe('conflict')
  expect(ports.videoStore.deleteVideo).not.toHaveBeenCalled()
})

it('reports missing video even if the recorder produced no chunks', async () => {
  const ports = fixture('saved')
  const empty = { ...clip, videoBlob: null, hasVideo: false }
  expect(await saveRecording(empty, ports, true)).toBe('motion-only')
  expect(ports.videoStore.saveImportedVideo).not.toHaveBeenCalled()
})
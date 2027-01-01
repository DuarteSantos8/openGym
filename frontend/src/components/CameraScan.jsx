import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { decodeSource } from '../lib/scan-web.js'
import { Button } from '../components/ui.jsx'

// Live camera scanner for the browser/PWA (the app build uses ML Kit's own UI instead — see
// lib/scan.js). Opens the rear camera into a <video>, decodes a frame every ~150 ms until a code
// shows up, then hands { value, fmt } to onFound. Cancel (or unmount) stops the camera.
//
// Errors are shown in place rather than thrown: a denied permission or a browser without
// getUserMedia leaves the sheet up with a message, and the add-card form underneath still offers
// photo import and typing.
export default function CameraScan({ onFound, onCancel, importPhoto = false, alwaysAllowFile = false, title = null, onImportError }) {
  const videoRef = useRef(null)
  const fileRef = useRef(null)
  const mountedRef = useRef(true)
  const completedRef = useRef(false)
  const stopCameraRef = useRef(() => {})
  const [error, setError] = useState(null)
  // `importPhoto`: with no camera, a screenshot of the code instead (Plan → Scan a QR code has no
  // form underneath that offers it, as the gym check-in does; night QA 146).
  const fromPhoto = async e => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file || !mountedRef.current) return
    const completedBefore = completedRef.current
    try {
      const { importCodeFromImage } = await import('../lib/scan.js')
      const code = await importCodeFromImage(file)
      if (!mountedRef.current) return
      if (code) {
        if (completedRef.current) return
        completedRef.current = true
        stopCameraRef.current()
        onFound(code)
      } else if (!completedRef.current || completedBefore) {
        onImportError?.(t('No code found in that image'))
      }
    } catch {
      if (mountedRef.current && (!completedRef.current || completedBefore)) {
        onImportError?.(t('Could not read that image'))
      }
    }
  }

  useEffect(() => {
    let stream = null, timer = null, stopped = false
    mountedRef.current = true
    completedRef.current = false
    const stopCamera = () => {
      stopped = true
      if (timer) clearTimeout(timer)
      if (stream) stream.getTracks().forEach(tr => tr.stop())
    }
    stopCameraRef.current = stopCamera
    ;(async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (mountedRef.current) setError('unavailable')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      } catch (e) {
        if (mountedRef.current) setError(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'unavailable')
        return
      }
      if (stopped || !mountedRef.current || completedRef.current) { stream.getTracks().forEach(tr => tr.stop()); return }
      const v = videoRef.current
      if (!v) return
      v.srcObject = stream
      try { await v.play() } catch (e) { /* autoplay policies; the loop below waits for frames */ }
      const tick = async () => {
        if (stopped || !mountedRef.current || completedRef.current) return
        if (v.readyState >= 2) {
          let code = null
          try { code = await decodeSource(v) } catch (e) { /* keep trying */ }
          if (code && !stopped && mountedRef.current && !completedRef.current) {
            completedRef.current = true
            stopCamera()
            onFound(code)
            return
          }
        }
        if (!stopped && mountedRef.current && !completedRef.current) timer = setTimeout(tick, 150)
      }
      tick()
    })()
    return () => {
      mountedRef.current = false
      stopCamera()
    }
  }, [onFound])

  return <>
    <h3>{title || t('Scan')}</h3>
    {error
      ? <div className="muted small" style={{ marginBottom: 16, lineHeight: 1.5 }}>
          {error === 'denied'
            ? t('Camera access was denied. Allow it in your browser and try again.')
            : t('No camera available here. Import a photo or type the code instead.')}
        </div>
      : <>
          <div className="cam-wrap">
            {/* playsInline keeps iOS from going full-screen; muted satisfies autoplay rules. */}
            <video ref={videoRef} playsInline muted autoPlay />
            <div className="cam-frame" aria-hidden="true" />
          </div>
          <div className="muted small" style={{ textAlign: 'center', margin: '12px 0 16px' }}>{t('Point the camera at the QR code')}</div>
        </>}
    {importPhoto && (error || alwaysAllowFile) && <>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={fromPhoto} />
      <Button variant={error ? 'primary' : 'tinted'} icon="image" onClick={() => fileRef.current?.click()} style={{ marginBottom: 8 }}>{t('Import photo')}</Button>
    </>}
    <Button variant="tinted" onClick={onCancel}>{t('Cancel')}</Button>
  </>
}

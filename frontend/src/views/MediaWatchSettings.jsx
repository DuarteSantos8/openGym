// Settings → Watches → Media controls watch (Android, docs/MEDIA_WATCH_BRIDGE.md):
// Opt-in Zero-BLE bridge that publishes the running workout to Android's MediaSession so any watch
// with media controls (such as CMF Watch 3 Pro via Nothing X) displays sets and rest and logs sets
// via Play/Pause, Next and Previous without disconnecting the vendor app.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Section, Row, Switch } from '../components/ui.jsx'
import { readMediaWatchPrefs, writeMediaWatchPrefs, onMediaWatchPrefs } from '../lib/media-watch-bridge.ts'

export default function MediaWatchSettingsPage () {
  const [prefs, setPrefs] = useState(readMediaWatchPrefs)
  useEffect(() => onMediaWatchPrefs(() => setPrefs(readMediaWatchPrefs())), [])

  return <>
    <Section footer={t('Mirror your current set and rest timer to any watch with media controls (such as CMF Watch via Nothing X). Off by default so it won’t interrupt music playback.')}>
      <Row icon="watch" iconTint="var(--teal)" title={t('Control workouts via media controls')}>
        <Switch
          checked={prefs.enabled}
          onChange={v => setPrefs(writeMediaWatchPrefs({ enabled: v }))}
          aria-label={t('Control workouts via media controls')}
        />
      </Row>
    </Section>
    {prefs.enabled && <Section footer={t('Play/Pause logs the next set (or starts today’s plan). Next skips rest or switches exercise. Previous adds 15 seconds to rest or steps back.')} />}
  </>
}

// Static guards for the Android voice-commands plumbing: manifest permission/query visibility,
// backup exclusions, plugin registration, API-31 guards, alternatives, canonical error codes,
// native session epoch and privacy (no logging/persisting/transmitting transcripts).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const manifest = read('android/app/src/main/AndroidManifest.xml')
const legacy = read('android/app/src/main/res/xml/backup_rules.xml')
const modern = read('android/app/src/main/res/xml/data_extraction_rules.xml')
const mainActivity = read('android/app/src/main/java/ch/duartesantos/opengym/MainActivity.java')
const plugin = read('android/app/src/main/java/ch/duartesantos/opengym/VoiceCommandsPlugin.java')
const backoff = read('android/app/src/main/java/ch/duartesantos/opengym/VoiceBackoff.java')
const pkg = JSON.parse(read('../frontend/package.json'))

const VOICE_EXCLUDE = /<exclude\s+domain="file"\s+path="opengym-voice\.json"\s*\/>/

describe('Android voice config', () => {
  it('declares RECORD_AUDIO and RecognitionService package visibility in the manifest', () => {
    expect(manifest).toMatch(/<uses-permission\s+android:name="android\.permission\.RECORD_AUDIO"\s*\/>/)
    const queries = manifest.match(/<queries>([\s\S]*?)<\/queries>/)?.[1] || ''
    expect(queries).toMatch(/<action\s+android:name="android\.speech\.RecognitionService"\s*\/>/)
    expect(manifest).toMatch(/minSdk|uses-sdk/)
  })

  it('keeps opengym-voice.json out of cloud backup and device transfer', () => {
    expect(legacy).toMatch(VOICE_EXCLUDE)
    expect(modern.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1]).toMatch(VOICE_EXCLUDE)
    expect(modern.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1]).toMatch(VOICE_EXCLUDE)
  })

  it('registers VoiceCommandsPlugin before super.onCreate', () => {
    expect(mainActivity).toMatch(/registerPlugin\(VoiceCommandsPlugin\.class\);[\s\S]*super\.onCreate/)
  })

  it('guards API-31 on-device calls and uses web-search English recognition with biasing and 5 final alternatives', () => {
    expect(plugin).toMatch(/Build\.VERSION\.SDK_INT\s*>=\s*Build\.VERSION_CODES\.S/)
    expect(plugin).toMatch(/Build\.VERSION\.SDK_INT\s*>=\s*31/)
    expect(plugin).toContain('isOnDeviceRecognitionAvailable')
    expect(plugin).toContain('createOnDeviceSpeechRecognizer')
    expect(plugin).toContain('RecognizerIntent.ACTION_RECOGNIZE_SPEECH')
    expect(plugin).toContain('RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH')
    expect(plugin).not.toContain('RecognizerIntent.LANGUAGE_MODEL_FREE_FORM')
    expect(plugin).toContain('"en-US"')
    expect(plugin).toMatch(/EXTRA_MAX_RESULTS[\s\S]{0,40}\b5\b/)
    expect(plugin).toMatch(/EXTRA_PARTIAL_RESULTS[\s\S]{0,60}true/)
    expect(plugin).toMatch(/Build\.VERSION\.SDK_INT\s*>=\s*(33|Build\.VERSION_CODES\.TIRAMISU)/)
    expect(plugin).toContain('EXTRA_BIASING_STRINGS')
    expect(plugin).toMatch(/ArrayList<String>[\s\S]{0,300}EXTRA_BIASING_STRINGS|EXTRA_BIASING_STRINGS[\s\S]{0,300}ArrayList<String>/)
    const intent = plugin.match(/private Intent recognitionIntent\(\) \{([\s\S]*?)\n    \}/)?.[1] || ''
    const words = [...intent.matchAll(/bias\.add\("([^"]+)"\)/g)].map(m => m[1])
    expect(words).toEqual(['start', 'done', 'cancel', 'skip'])
    expect(plugin).toContain('RESULTS_RECOGNITION')
    expect(plugin).toContain('"alternatives"')
    expect(plugin).toMatch(/onPartialResults[\s\S]{0,180}never emitted/i)
  })

  it('uses the canonical error codes and maps on-device failures without a silent online fallback', () => {
    for (const code of ['permission-denied', 'consent-required', 'on-device-unavailable', 'unavailable', 'busy', 'timeout', 'network', 'failed', 'cancelled']) {
      expect(plugin, code).toContain('"' + code + '"')
    }
    expect(plugin).toContain('ERROR_LANGUAGE_UNAVAILABLE')
    expect(plugin).toContain('ERROR_LANGUAGE_NOT_SUPPORTED')
    expect(plugin).toContain('ERROR_INSUFFICIENT_PERMISSIONS')
    expect(plugin).toContain('ERROR_RECOGNIZER_BUSY')
    const onDeviceBranch = plugin.match(/if \(onDeviceAvailable\) \{([\s\S]*?)return;\s*\}/)?.[1] || ''
    expect(onDeviceBranch).not.toMatch(/createSpeechRecognizer\(/)
  })

  it('honors an explicit consented forceOnline request without an on-device fallback', () => {
    expect(plugin).toMatch(/getBoolean\("forceOnline"/)
    const startOnUi = plugin.match(/private void startOnUi\([\s\S]*?\n    \}/)?.[0] || ''
    const defaultBranch = startOnUi.match(/if \(!forceOnline\) \{([\s\S]*?)\n        \}\n        if \(!allowOnline\)/)?.[1] || ''
    expect(defaultBranch).toContain('createOnDeviceSpeechRecognizer')
    expect(defaultBranch).not.toMatch(/createSpeechRecognizer\(/)
    const onlineBranch = startOnUi.split('if (!allowOnline) {')[1] || ''
    expect(onlineBranch).toContain('isRecognitionAvailable(c)')
    expect(onlineBranch).toContain('createSpeechRecognizer(c)')
    expect(onlineBranch).not.toContain('createOnDeviceSpeechRecognizer')
    expect(startOnUi).toMatch(/if \(!allowOnline\) \{[\s\S]{0,180}"consent-required"/)
  })

  it('implements a native session epoch refusing superseded starts and a no-op permission-dialog pause', () => {
    expect(plugin).toContain('private volatile long epoch')
    expect(plugin).toMatch(/myEpoch\s*!=\s*epoch[\s\S]{0,160}"cancelled"/)
    expect(plugin).toContain('handleOnPause')
    const pause = plugin.match(/protected void handleOnPause\(\) \{([\s\S]*?)\n    \}/)?.[1] || ''
    expect(pause).toMatch(/^[\s\S]*if \(!sessionActive && recognizer == null\) return;/)
    expect(plugin).toMatch(/handleOnStop/)
    expect(plugin).toMatch(/handleOnDestroy/)
    expect(plugin).toContain('runOnUiThread')
    expect(plugin).toContain('new Handler(Looper.getMainLooper())')
    expect(backoff).toContain('BASE_DELAY_MS = 300L')
    expect(backoff).toContain('MAX_DELAY_MS = 2000L')
    expect(backoff).toContain('MAX_BUSY_RETRIES = 3')
    expect(backoff).toContain('READY_TIMEOUT_MS = 5000L')
  })

  it('tracks the native paused state always and gates starts on the UI thread with a bounded permission hold', () => {
    const pause = plugin.match(/protected void handleOnPause\(\) \{([\s\S]*?)\n    \}/)?.[1] || ''
    expect(pause).toMatch(/startGate\.onPause\(\);[\s\S]*if \(!sessionActive && recognizer == null\) return;/)
    expect(plugin).toMatch(/protected void handleOnResume\(\) \{[\s\S]*?startGate\.onResume\(\)/)
    const requestPermissions = plugin.match(/@PluginMethod\s*\n\s*public void requestPermissions\(PluginCall call\) \{([\s\S]*?)\n    \}/)?.[1] || ''
    expect(requestPermissions).toContain('hasMicPermission()')
    expect(requestPermissions).toContain('super.requestPermissions(call)')
    expect(plugin).toContain('VoiceStartGate')
    expect(plugin).toMatch(/VoiceStartGate\.Decision\.(START|HOLD|REJECT)/)
    expect(plugin).toMatch(/PERMISSION_HOLD_TIMEOUT_MS/)
  })

  it('does not log, persist or transmit transcripts/alternatives and adds no speech dependency', () => {
    expect(plugin).not.toMatch(/Log\./)
    expect(plugin).not.toMatch(/SharedPreferences|openFileOutput|writeFile|HttpURLConnection|OkHttp|Socket/)
    expect(plugin).not.toMatch(/cursor|sqlite/i)
    expect(pkg.dependencies).not.toHaveProperty('@capacitor-community/speech-recognition')
    for (const dep of Object.keys(pkg.dependencies)) expect(dep).not.toMatch(/speech|voice/i)
    expect(pkg.devDependencies ?? {}).not.toHaveProperty('@capacitor-community/speech-recognition')
  })
})

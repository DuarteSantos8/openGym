package ch.duartesantos.opengym;

/**
 * Pure start-now / hold / reject policy for VoiceCommandsPlugin around the Activity paused state.
 * No Android classes, so it has a JVM unit test beside VoiceBackoffTest.
 *
 * A start requested while the activity is paused is rejected ("cancelled") unless that pause came
 * from this plugin's own runtime microphone permission request. Only a request made while
 * RECORD_AUDIO was not granted can mark the following pause as a permission pause; the single
 * start that arrives while that pause is active is held until onResume (bounded by the plugin's
 * PERMISSION_HOLD_TIMEOUT_MS). onResume clears both the paused state and the permission marker so
 * a later Home press or another app's dialog is never held. A permission request that never paused
 * the activity is discarded on the next start decision so its marker cannot linger.
 */
final class VoiceStartGate {
    static final long PERMISSION_HOLD_TIMEOUT_MS = 1000L;

    enum Decision { START, HOLD, REJECT }

    private boolean paused = false;
    private boolean permissionRequested = false;
    private boolean pausedForPermission = false;

    /** Called unconditionally on Activity pause, before the plugin's no-session early return. */
    synchronized void onPause() {
        paused = true;
        pausedForPermission = permissionRequested;
    }

    /** Called on Activity resume: clears the paused state and the permission marker. */
    synchronized void onResume() {
        paused = false;
        permissionRequested = false;
        pausedForPermission = false;
    }

    /**
     * Record Capacitor requestPermissions before launching the dialog. Only a request made while
     * the microphone permission was not granted may classify the following pause as a permission
     * pause; an already-granted request clears any stale marker.
     */
    synchronized void onPermissionRequested(boolean permissionGranted) {
        permissionRequested = !permissionGranted;
        if (permissionGranted) pausedForPermission = false;
    }

    /** Decide on the UI thread whether a start may run now, be held, or be rejected. */
    synchronized Decision decideStart() {
        if (!paused) {
            permissionRequested = false;
            pausedForPermission = false;
            return Decision.START;
        }
        if (pausedForPermission) return Decision.HOLD;
        return Decision.REJECT;
    }
}

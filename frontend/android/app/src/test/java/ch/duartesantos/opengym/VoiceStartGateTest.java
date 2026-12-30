package ch.duartesantos.opengym;

import static org.junit.Assert.*;

import org.junit.Test;

/** Pure start-now / hold / reject policy around the Activity paused state. */
public class VoiceStartGateTest {
    @Test
    public void notPausedStartsImmediately() {
        VoiceStartGate gate = new VoiceStartGate();
        assertEquals(VoiceStartGate.Decision.START, gate.decideStart());
    }

    @Test
    public void homePauseRejectsStart() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void dialogPauseRejectsStart() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void pauseFromOwnPermissionRequestHoldsThatStart() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPermissionRequested(false);
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.HOLD, gate.decideStart());
    }

    @Test
    public void resumeClearsPausedAndPermissionMarker() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPermissionRequested(false);
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.HOLD, gate.decideStart());
        gate.onResume();
        assertEquals(VoiceStartGate.Decision.START, gate.decideStart());
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void homeAfterCompletedPermissionRequestRejectsRatherThanHolding() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPermissionRequested(false);
        gate.onPause();
        gate.onResume();
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void permissionRequestThatNeverPausedActivityStartsNowAndDoesNotLinger() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPermissionRequested(false);
        assertEquals(VoiceStartGate.Decision.START, gate.decideStart());
        // The stale marker from the request that never paused must not turn a later Home press
        // into a permission hold.
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void permissionRequestWhenAlreadyGrantedIsNotAPermissionPause() {
        VoiceStartGate gate = new VoiceStartGate();
        gate.onPermissionRequested(true);
        gate.onPause();
        assertEquals(VoiceStartGate.Decision.REJECT, gate.decideStart());
    }

    @Test
    public void holdTimeoutIsAboutOneSecond() {
        assertEquals(1000L, VoiceStartGate.PERMISSION_HOLD_TIMEOUT_MS);
    }
}

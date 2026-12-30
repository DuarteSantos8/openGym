package ch.duartesantos.opengym;

import static org.junit.Assert.*;

import org.junit.Test;

/** The pure restart/backoff/timeout policy used by VoiceCommandsPlugin. */
public class VoiceBackoffTest {
    @Test
    public void ordinarySilenceAlwaysRestartsAtBaseDelay() {
        VoiceBackoff b = new VoiceBackoff();
        for (int i = 0; i < 8; i++) {
            assertEquals(300L, b.nextSilenceDelay(5000L));
        }
        // Exactly at the hot-loop threshold is ordinary silence, not an abnormally fast fail.
        assertEquals(300L, b.nextSilenceDelay(VoiceBackoff.FAST_FAIL_THRESHOLD_MS));
        // Repeated fast failures accumulate, then an ordinary silence breaks the streak.
        assertEquals(300L, b.nextSilenceDelay(100L));
        assertEquals(600L, b.nextSilenceDelay(100L));
        assertEquals(300L, b.nextSilenceDelay(2000L));
        assertEquals(300L, b.nextSilenceDelay(100L));
    }

    @Test
    public void fastFailuresDoubleFromBaseToCap() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextSilenceDelay(0L));
        assertEquals(600L, b.nextSilenceDelay(999L));
        assertEquals(1200L, b.nextSilenceDelay(100L));
        assertEquals(2000L, b.nextSilenceDelay(100L));
        assertEquals(2000L, b.nextSilenceDelay(100L));
    }

    @Test
    public void aSuccessfulFinalResultResetsTheDelayToBase() {
        VoiceBackoff b = new VoiceBackoff();
        b.nextSilenceDelay(100L);
        b.nextSilenceDelay(100L);
        b.nextSilenceDelay(100L);
        assertEquals(300L, b.nextResultDelay());
        assertEquals(300L, b.nextSilenceDelay(100L));
        assertEquals(600L, b.nextSilenceDelay(100L));
    }

    @Test
    public void busyRetriesAreBoundedAtThreeAttempts() {
        VoiceBackoff b = new VoiceBackoff();
        assertTrue(b.canRetryBusy());
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(1, b.busyRetriesUsed());
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(1200L, b.nextBusyDelay());
        assertFalse(b.canRetryBusy());
        assertEquals(-1L, b.nextBusyDelay());
        assertEquals(3, b.busyRetriesUsed());
    }

    @Test
    public void resetClearsBusyRetriesToo() {
        VoiceBackoff b = new VoiceBackoff();
        b.nextBusyDelay();
        b.nextBusyDelay();
        b.nextBusyDelay();
        assertFalse(b.canRetryBusy());
        b.reset();
        assertTrue(b.canRetryBusy());
        assertEquals(300L, b.nextBusyDelay());
    }

    @Test
    public void readyThenBusyAttemptsStayBoundedAndExhaustAfterThreeRetries() {
        // Reaching ready no longer resets the busy budget; only a healthy outcome does.
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(1200L, b.nextBusyDelay());
        assertFalse(b.canRetryBusy());
        assertEquals(-1L, b.nextBusyDelay());
        assertEquals(3, b.busyRetriesUsed());
    }

    @Test
    public void healthySilenceAndEmptyResultsResetBusyRetries() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(300L, b.nextSilenceDelay(VoiceBackoff.FAST_FAIL_THRESHOLD_MS));
        assertEquals(0, b.busyRetriesUsed());
        assertTrue(b.canRetryBusy());
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(300L, b.nextEmptyResultDelay(VoiceBackoff.FAST_FAIL_THRESHOLD_MS));
        assertEquals(0, b.busyRetriesUsed());
        assertTrue(b.canRetryBusy());
    }

    @Test
    public void fastSilenceAndFastEmptyResultsDoNotResetBusyRetries() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(2, b.busyRetriesUsed());
        assertEquals(300L, b.nextSilenceDelay(100L));
        assertEquals(600L, b.nextSilenceDelay(100L));
        assertEquals(2, b.busyRetriesUsed());
        assertEquals(1200L, b.nextEmptyResultDelay(VoiceBackoff.FAST_FAIL_THRESHOLD_MS - 1));
        assertEquals(2, b.busyRetriesUsed());
        assertEquals(1200L, b.nextBusyDelay());
        assertFalse(b.canRetryBusy());
    }

    @Test
    public void usableResultResetsBusyRetriesAndFastFailures() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextSilenceDelay(100L));
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(1, b.busyRetriesUsed());
        assertEquals(300L, b.nextResultDelay());
        assertEquals(0, b.busyRetriesUsed());
        assertTrue(b.canRetryBusy());
        assertEquals(300L, b.nextSilenceDelay(100L));
        assertEquals(300L, b.nextBusyDelay());
    }

    @Test
    public void separatedRecoveredBusyErrorsDoNotAccumulateButABurstStillExhausts() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(300L, b.nextSilenceDelay(2000L));
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(300L, b.nextSilenceDelay(2000L));
        assertEquals(300L, b.nextBusyDelay());
        assertEquals(300L, b.nextEmptyResultDelay(2000L));
        assertEquals(300L, b.nextBusyDelay());
        // A burst with no healthy outcome between errors still exhausts the 3-retry budget.
        assertEquals(600L, b.nextBusyDelay());
        assertEquals(1200L, b.nextBusyDelay());
        assertFalse(b.canRetryBusy());
        assertEquals(3, b.busyRetriesUsed());
        assertEquals(-1L, b.nextBusyDelay());
    }

    @Test
    public void emptyResultUsesSilencePolicyWhileUsableResultResetsToBase() {
        VoiceBackoff b = new VoiceBackoff();
        assertEquals(300L, b.nextEmptyResultDelay(100L));
        assertEquals(600L, b.nextEmptyResultDelay(100L));
        assertEquals(1200L, b.nextEmptyResultDelay(100L));
        assertEquals(2000L, b.nextEmptyResultDelay(100L));
        // Ordinary-length empty result restarts at base and clears the fast-failure streak.
        assertEquals(300L, b.nextEmptyResultDelay(2500L));
        assertEquals(300L, b.nextEmptyResultDelay(100L));
        assertEquals(600L, b.nextEmptyResultDelay(100L));
        // A usable finalized result still resets to base.
        assertEquals(300L, b.nextResultDelay());
        assertEquals(300L, b.nextEmptyResultDelay(100L));
    }

    @Test
    public void readyTimeoutIsFiveSeconds() {
        assertEquals(5000L, VoiceBackoff.READY_TIMEOUT_MS);
    }
}

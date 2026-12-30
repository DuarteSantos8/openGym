package ch.duartesantos.opengym;

/**
 * Pure restart/backoff/timeout policy for VoiceCommandsPlugin. No Android classes, so it has a
 * JVM unit test beside RestToneTest.
 *
 * A finalized recognition result resets the policy and the next listening attempt starts after
 * BASE_DELAY_MS. Ordinary silence (no match, speech timeout) always restarts after BASE_DELAY_MS so
 * a command spoken after a quiet spell is not missed. Exponential backoff up to MAX_DELAY_MS is
 * reserved for attempts that ended abnormally fast (hot-loop guard, under FAST_FAIL_THRESHOLD_MS)
 * and for ERROR_RECOGNIZER_BUSY, which gets a bounded number of retries before the plugin gives up
 * with the canonical "busy" state. The busy-retry budget resets only after a usable final result
 * or a silence/empty attempt that lasted at least FAST_FAIL_THRESHOLD_MS, never merely on
 * onReadyForSpeech. The ready timeout is always READY_TIMEOUT_MS.
 */
final class VoiceBackoff {
    static final long BASE_DELAY_MS = 300L;
    static final long MAX_DELAY_MS = 2000L;
    static final long FAST_FAIL_THRESHOLD_MS = 1000L;
    static final int MAX_BUSY_RETRIES = 3;
    static final long READY_TIMEOUT_MS = 5000L;

    private int fastFailures = 0;
    private int busyRetries = 0;

    /** Forget every failure and busy retry. Called when a session starts or a final result lands. */
    void reset() {
        fastFailures = 0;
        busyRetries = 0;
    }

    /** A finalized result succeeded: the next attempt starts from the base delay again. */
    long nextResultDelay() {
        reset();
        return BASE_DELAY_MS;
    }

    /**
     * Delay after ordinary silence (ERROR_NO_MATCH / ERROR_SPEECH_TIMEOUT): always BASE_DELAY_MS.
     * Only an attempt that ended abnormally fast (elapsed < FAST_FAIL_THRESHOLD_MS) counts toward
     * the hot-loop exponential backoff (300, 600, 1200, 2000, 2000...). A silence attempt at or
     * above the threshold was healthy enough to reset the busy-retry budget too.
     */
    long nextSilenceDelay(long attemptElapsedMs) {
        if (attemptElapsedMs >= FAST_FAIL_THRESHOLD_MS) {
            fastFailures = 0;
            busyRetries = 0;
            return BASE_DELAY_MS;
        }
        long delay = BASE_DELAY_MS;
        for (int i = 0; i < fastFailures; i++) {
            delay = Math.min(MAX_DELAY_MS, delay * 2);
        }
        fastFailures++;
        return delay;
    }

    /**
     * Delay after a finalized onResults with no usable text: use the silence policy with the
     * attempt length so fast empty results escalate the hot-loop guard and ordinary-length empty
     * results restart at BASE_DELAY_MS, while no result is emitted.
     */
    long nextEmptyResultDelay(long attemptElapsedMs) {
        return nextSilenceDelay(attemptElapsedMs);
    }

    /** Whether another ERROR_RECOGNIZER_BUSY retry is allowed (at most MAX_BUSY_RETRIES). */
    boolean canRetryBusy() {
        return busyRetries < MAX_BUSY_RETRIES;
    }

    /** Consume one busy retry and return its backoff delay, or -1 when the retry budget is gone. */
    long nextBusyDelay() {
        if (!canRetryBusy()) return -1L;
        long delay = BASE_DELAY_MS;
        for (int i = 0; i < busyRetries; i++) {
            delay = Math.min(MAX_DELAY_MS, delay * 2);
        }
        busyRetries++;
        return delay;
    }

    int busyRetriesUsed() {
        return busyRetries;
    }
}

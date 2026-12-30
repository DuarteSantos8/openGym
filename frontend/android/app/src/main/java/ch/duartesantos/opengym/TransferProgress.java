package ch.duartesantos.opengym;

import java.util.concurrent.TimeUnit;

/** Limit bridge traffic per transfer. A single video produced over 12,000 socket reads in five seconds. */
final class TransferProgress {
    private static final long INTERVAL = TimeUnit.MILLISECONDS.toNanos(100);
    private long lastTime;
    private int reported;

    boolean due(int bytes, boolean finished, long nowNanos) {
        if (bytes <= reported) return false;
        if (!finished && reported > 0 && nowNanos - lastTime < INTERVAL) return false;
        lastTime = nowNanos;
        reported = bytes;
        return true;
    }
}

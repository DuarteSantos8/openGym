package ch.duartesantos.opengym;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static java.util.concurrent.TimeUnit.MILLISECONDS;

import org.junit.Test;

public class TransferProgressTest {
    @Test public void aBurstOfSocketReadsStillReportsTheFirstAndLastByteCounts() {
        TransferProgress progress = new TransferProgress();
        assertTrue(progress.due(8192, false, 0));
        for (int i = 2; i < 100; i++) {
            assertFalse(progress.due(i * 8192, false, MILLISECONDS.toNanos(i)));
        }
        assertTrue(progress.due(819200, false, MILLISECONDS.toNanos(100)));
        assertTrue(progress.due(819201, true, MILLISECONDS.toNanos(101)));
    }

    @Test public void slowReadsShowActivityAndEofDoesNotRepeatTheLastEvent() {
        TransferProgress progress = new TransferProgress();
        assertFalse(progress.due(0, true, 0));
        assertTrue(progress.due(1, false, 0));
        assertTrue(progress.due(2, false, MILLISECONDS.toNanos(500)));
        assertFalse(progress.due(2, true, MILLISECONDS.toNanos(700)));
    }
}

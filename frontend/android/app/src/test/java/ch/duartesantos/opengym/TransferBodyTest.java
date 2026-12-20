package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.IOException;
import java.util.Arrays;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class TransferBodyTest {
    @Rule public TemporaryFolder cache = new TemporaryFolder();

    @Test public void aLargeUploadCanBeFollowedByAPartialResponseOnTheSameTransfer() throws Exception {
        try (TransferBody body = new TransferBody(cache.getRoot())) {
            byte[] part = new byte[3 * 1024 * 1024];
            for (int i = 0; i < 33; i++) {
                Arrays.fill(part, (byte) i);
                body.add(part.clone());
            }
            body.add(new byte[]{1, 2, 3});
            assertEquals(99 * 1024 * 1024 + 3, body.size());
            for (int i = 0; i < 33; i++) {
                Arrays.fill(part, (byte) i);
                assertArrayEquals(part, body.take());
            }
            assertArrayEquals(new byte[]{1, 2, 3}, body.take());
            assertEquals(0, body.size());
            body.add(new byte[]{4, 5});
            body.add(new byte[]{6});
            assertArrayEquals(new byte[]{4, 5}, body.take());
            assertArrayEquals(new byte[]{6}, body.take());
            assertEquals(0, body.size());
        }
    }

    @Test public void cancellingAPartialTransferLeavesNoFileOrReadableData() throws Exception {
        TransferBody body = new TransferBody(cache.getRoot());
        body.add(new byte[]{1});
        body.add(new byte[]{2});
        assertEquals(0, cache.getRoot().list().length);
        body.close();
        assertEquals(0, body.size());
        assertThrows(IOException.class, body::take);
        assertThrows(IOException.class, () -> body.add(new byte[]{3}));
    }
}

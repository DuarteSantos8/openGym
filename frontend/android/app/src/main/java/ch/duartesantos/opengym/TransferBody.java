package ch.duartesantos.opengym;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/** Keep small exchanges in memory. A video can exceed the app's entire Java heap. */
final class TransferBody implements Closeable {
    static final int CHUNK = 3 * 1024 * 1024;
    private final File cache;
    private byte[] first;
    private RandomAccessFile rest;
    private int size;
    private boolean closed;

    TransferBody(File cache) { this.cache = cache; }

    synchronized int size() { return size; }

    synchronized void add(byte[] chunk) throws IOException {
        if (closed) throw new IOException("Cancelled");
        if (chunk.length == 0) return;
        if (size == 0) first = chunk;
        else {
            if (rest == null) {
                File path = File.createTempFile("transfer-", null, cache);
                rest = new RandomAccessFile(path, "rw");
                // Unlink before writing any data. Closing the fd (even on process
                // death) releases the file, with no pending cleanup on next boot.
                if (!path.delete()) {
                    rest.close();
                    throw new IOException("Cannot unlink transfer file");
                }
            }
            rest.write(chunk);
        }
        size += chunk.length;
    }

    synchronized byte[] take() throws IOException {
        if (closed) throw new IOException("Cancelled");
        if (size == 0) return null;
        byte[] chunk = first;
        if (chunk != null) {
            first = null;
            if (rest != null) rest.seek(0);
        } else {
            chunk = new byte[Math.min(size, CHUNK)];
            rest.readFully(chunk);
        }
        size -= chunk.length;
        if (size == 0 && rest != null) {
            rest.close();
            rest = null;
        }
        return chunk;
    }

    @Override public synchronized void close() throws IOException {
        closed = true;
        first = null;
        size = 0;
        if (rest != null) rest.close();
    }
}

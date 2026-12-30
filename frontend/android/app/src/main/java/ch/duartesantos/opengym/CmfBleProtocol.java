package ch.duartesantos.opengym;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Pure JVM implementation of the CMF Watch Pro 2 / Watch 3 Pro BLE protocol (0xF5 framing,
 * IEEE CRC32-LE, AES-128-CBC with fixed IV, AT GETSECRET key derivation, and stock display
 * surfaces). Tested on the JVM by CmfBleProtocolTest with zero external dependencies.
 */
public final class CmfBleProtocol {
    public static final String SERVICE_CMD = "0000fff0-0000-1000-8000-00805f9b34fb";
    public static final String CHAR_CMD_NOTIFY = "0000fff1-0000-1000-8000-00805f9b34fb";
    public static final String CHAR_CMD_WRITE = "0000fff2-0000-1000-8000-00805f9b34fb";
    public static final String SERVICE_SHELL = "77d4e67c-2fe2-2334-0d35-9ccd078f529c";
    public static final String CHAR_SHELL_WRITE = "77d4ff01-2fe2-2334-0d35-9ccd078f529c";
    public static final String CHAR_SHELL_NOTIFY = "77d4ff02-2fe2-2334-0d35-9ccd078f529c";

    public static final int OP_TIME = op(0xffff, 0x8004);
    public static final int OP_AUTH_PAIR_REQUEST = op(0xffff, 0x8047);
    public static final int OP_AUTH_PAIR_REPLY = op(0xffff, 0x0048);
    public static final int OP_AUTH_PHONE_NAME = op(0xffff, 0x8049);
    public static final int OP_AUTH_WATCH_MAC = op(0xffff, 0x0049);
    public static final int OP_AUTH_NONCE_REQUEST = op(0xffff, 0x804b);
    public static final int OP_AUTH_NONCE_REPLY = op(0xffff, 0x004c);
    public static final int OP_AUTH_CONFIRM_REQUEST = op(0xffff, 0x804d);
    public static final int OP_AUTH_CONFIRM_REPLY = op(0xffff, 0x0004);
    public static final int OP_AUTH_FAILED = op(0xffff, 0xa061);
    public static final int OP_APP_NOTIFICATION = op(0x0065, 0x0001);
    public static final int OP_FIND_PHONE = op(0x005b, 0x0001);
    public static final int OP_MUSIC_INFO_SET = op(0xffff, 0x905c);
    public static final int OP_MUSIC_BUTTON = op(0xffff, 0xa05d);
    public static final int OP_CONTACTS_SET = op(0x00d5, 0x0001);
    public static final int OP_WEATHER_SET = op(0xffff, 0x906b);
    public static final int OP_SPORT_DATA_SYNC = op(0xffff, 0xa078);
    public static final int OP_HEART_RATE_AUTO = op(0x0053, 0x0001);
    public static final int OP_HEART_RATE_WORKOUT = op(0x00e0, 0x0001);

    private static final byte[] AES_IV = new byte[] {
            0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57,
            0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x5a
    };
    private static final Pattern SECRET_RE = Pattern.compile("GETSECRET:([0-9a-fA-F]{32})");

    private CmfBleProtocol() {}

    public static int op(int cmd1, int cmd2) {
        return ((cmd1 & 0xffff) << 16) | (cmd2 & 0xffff);
    }

    public static boolean isPlaintextOp(int op) {
        return op == OP_AUTH_PAIR_REQUEST || op == OP_AUTH_PAIR_REPLY;
    }

    public static byte[] crc32Le(byte[] data) {
        CRC32 c = new CRC32();
        c.update(data);
        int val = (int) c.getValue();
        return new byte[] {
                (byte) (val & 0xff),
                (byte) ((val >>> 8) & 0xff),
                (byte) ((val >>> 16) & 0xff),
                (byte) ((val >>> 24) & 0xff)
        };
    }

    private static long crc32Value(byte[] data, int off, int len) {
        CRC32 c = new CRC32();
        c.update(data, off, len);
        return c.getValue();
    }

    public static byte[] hexToBytes(String hex) {
        String clean = hex.replaceAll("[^0-9a-fA-F]", "");
        byte[] out = new byte[clean.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    public static String bytesToHex(byte[] data) {
        StringBuilder sb = new StringBuilder(data.length * 2);
        for (byte b : data) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return sb.toString();
    }

    public static byte[] concat(byte[]... parts) {
        int total = 0;
        for (byte[] p : parts) total += p.length;
        byte[] out = new byte[total];
        int pos = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, pos, p.length);
            pos += p.length;
        }
        return out;
    }

    public static byte[] parseAtSecret(String reply) {
        if (reply == null) return null;
        Matcher m = SECRET_RE.matcher(reply);
        return m.find() ? hexToBytes(m.group(1)) : null;
    }

    public static byte[] sha256(byte[] input) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        return md.digest(input);
    }

    public static byte[] signChallenge(byte[] rnd, byte[] secret) throws Exception {
        return sha256(concat(rnd, secret));
    }

    public static byte[] deriveAuthKey(byte[] rnd1, byte[] rnd2, byte[] secret) throws Exception {
        return Arrays.copyOf(sha256(concat(rnd1, rnd2, secret)), 16);
    }

    public static byte[] deriveSessionKey(byte[] nonce, byte[] authKey) throws Exception {
        return Arrays.copyOf(sha256(concat(nonce, authKey)), 16);
    }

    private static byte[] aes(int mode, byte[] input, byte[] key) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new IvParameterSpec(AES_IV));
        return cipher.doFinal(input);
    }

    public static List<byte[]> encodeFrames(int op, byte[] payload, byte[] key, int mtu) throws Exception {
        byte[] data = payload == null ? new byte[0] : payload;
        boolean encrypted = key != null && !isPlaintextOp(op);
        int maxWrite = Math.max(32, mtu - 3);
        int chunkCap = encrypted
                ? Math.max(11, ((maxWrite - 11) / 16) * 16 - 5)
                : Math.max(16, maxWrite - 11 - 6);

        List<byte[]> pieces = new ArrayList<>();
        if (data.length == 0) {
            pieces.add(new byte[0]);
        } else {
            for (int i = 0; i < data.length; i += chunkCap) {
                pieces.add(Arrays.copyOfRange(data, i, Math.min(data.length, i + chunkCap)));
            }
        }

        int cmd1 = (op >>> 16) & 0xffff;
        int cmd2 = op & 0xffff;
        List<byte[]> frames = new ArrayList<>(pieces.size());
        for (int idx = 0; idx < pieces.size(); idx++) {
            byte[] piece = pieces.get(idx);
            byte[] withCrc = concat(piece, crc32Le(piece));
            byte[] body = encrypted ? aes(Cipher.ENCRYPT_MODE, withCrc, key) : withCrc;
            ByteBuffer bb = ByteBuffer.allocate(11 + body.length).order(ByteOrder.BIG_ENDIAN);
            bb.put((byte) 0xf5);
            bb.putShort((short) body.length);
            bb.putShort((short) cmd1);
            bb.putShort((short) pieces.size());
            bb.putShort((short) (idx + 1));
            bb.putShort((short) cmd2);
            bb.put(body);
            frames.add(bb.array());
        }
        return frames;
    }

    public static final class FrameMessage {
        public final int op;
        public final byte[] payload;

        public FrameMessage(int op, byte[] payload) {
            this.op = op;
            this.payload = payload;
        }
    }

    public static final class FrameDecoder {
        private byte[] key;
        private byte[] buf = new byte[0];
        private final Map<Integer, ChunkBucket> parts = new HashMap<>();

        private static final class ChunkBucket {
            final int count;
            final Map<Integer, byte[]> chunks = new HashMap<>();

            ChunkBucket(int count) { this.count = count; }
        }

        public void setKey(byte[] key) {
            this.key = key == null ? null : Arrays.copyOf(key, key.length);
        }

        public List<FrameMessage> feed(byte[] data) throws Exception {
            buf = concat(buf, data);
            List<FrameMessage> out = new ArrayList<>();
            while (buf.length >= 11) {
                int start = -1;
                for (int i = 0; i < buf.length; i++) {
                    if ((buf[i] & 0xff) == 0xf5) { start = i; break; }
                }
                if (start < 0) { buf = new byte[0]; break; }
                if (start > 0) buf = Arrays.copyOfRange(buf, start, buf.length);
                if (buf.length < 11) break;

                ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 11).order(ByteOrder.BIG_ENDIAN);
                hdr.get();
                int chunkLen = hdr.getShort() & 0xffff;
                int cmd1 = hdr.getShort() & 0xffff;
                int chunkCount = hdr.getShort() & 0xffff;
                int chunkIndex = hdr.getShort() & 0xffff;
                int cmd2 = hdr.getShort() & 0xffff;
                int op = op(cmd1, cmd2);
                boolean encrypted = key != null && !isPlaintextOp(op);

                int wireLen = chunkLen;
                if (!encrypted && buf.length < 11 + chunkLen && chunkLen >= 4 && buf.length >= 11 + chunkLen - 4) {
                    wireLen = chunkLen - 4;
                }
                if (buf.length < 11 + wireLen) break;

                byte[] body = Arrays.copyOfRange(buf, 11, 11 + wireLen);
                buf = Arrays.copyOfRange(buf, 11 + wireLen, buf.length);

                byte[] piece;
                if (encrypted) {
                    byte[] plain = aes(Cipher.DECRYPT_MODE, body, key);
                    if (plain.length < 4) throw new IllegalArgumentException("Frame shorter than CRC");
                    piece = Arrays.copyOf(plain, plain.length - 4);
                    long expected = ByteBuffer.wrap(plain, plain.length - 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt() & 0xffffffffL;
                    if (crc32Value(piece, 0, piece.length) != expected) {
                        throw new IllegalArgumentException("CRC32 mismatch");
                    }
                } else if (wireLen == chunkLen && body.length >= 4) {
                    byte[] candidate = Arrays.copyOf(body, body.length - 4);
                    long trailer = ByteBuffer.wrap(body, body.length - 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt() & 0xffffffffL;
                    piece = crc32Value(candidate, 0, candidate.length) == trailer ? candidate : body;
                } else {
                    piece = body;
                }

                if (chunkCount <= 1) {
                    out.add(new FrameMessage(op, piece));
                    continue;
                }
                ChunkBucket bucket = parts.get(op);
                if (bucket == null || bucket.count != chunkCount) {
                    bucket = new ChunkBucket(chunkCount);
                    parts.put(op, bucket);
                }
                bucket.chunks.put(chunkIndex, piece);
                if (bucket.chunks.size() == chunkCount) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    for (int i = 1; i <= chunkCount; i++) {
                        byte[] p = bucket.chunks.get(i);
                        if (p != null) baos.write(p);
                    }
                    parts.remove(op);
                    out.add(new FrameMessage(op, baos.toByteArray()));
                }
            }
            return out;
        }
    }

    /* ---------- Payload builders & parsers ---------- */

    public static byte[] clipUtf8(String text, int maxBytes) {
        if (text == null || maxBytes <= 0) return new byte[0];
        byte[] raw = text.getBytes(StandardCharsets.UTF_8);
        if (raw.length <= maxBytes) return raw;
        int end = maxBytes;
        while (end > 0 && (raw[end] & 0xc0) == 0x80) end--;
        return Arrays.copyOf(raw, end);
    }

    public static byte[] fixedUtf8(String text, int size) {
        byte[] out = new byte[size];
        byte[] clipped = clipUtf8(text, size);
        System.arraycopy(clipped, 0, out, 0, clipped.length);
        return out;
    }

    public static byte[] encodeTimeSync(long epochSec, int utcOffsetSec) {
        return ByteBuffer.allocate(8).order(ByteOrder.BIG_ENDIAN)
                .putInt((int) epochSec)
                .putInt(utcOffsetSec * 1000)
                .array();
    }

    public static byte[] encodeMusicInfo(String track, String artist, int state) {
        return concat(
                new byte[] { (byte) (state & 0xff), 8, 16 },
                fixedUtf8(track, 64),
                fixedUtf8(artist, 64)
        );
    }

    public static byte[] encodeNotification(String title, String body, long epochSec) {
        byte[] t = clipUtf8(title, 20);
        byte[] b = clipUtf8(body, 128);
        ByteBuffer hdr = ByteBuffer.allocate(7).order(ByteOrder.BIG_ENDIAN);
        hdr.put((byte) 0xff);
        hdr.put((byte) 0x00);
        hdr.putInt((int) epochSec);
        hdr.put((byte) t.length);
        return concat(hdr.array(), t, b);
    }

    public static byte[] encodeContacts(List<String[]> rows) {
        if (rows == null || rows.isEmpty()) return new byte[0];
        int count = Math.min(20, rows.size());
        ByteArrayOutputStream baos = new ByteArrayOutputStream(count * 57);
        for (int i = 0; i < count; i++) {
            String[] row = rows.get(i);
            String name = row != null && row.length > 0 ? row[0] : "";
            String detail = row != null && row.length > 1 ? row[1] : "";
            baos.write(fixedUtf8(name, 32), 0, 32);
            baos.write(fixedUtf8(detail, 25), 0, 25);
        }
        return baos.toByteArray();
    }

    public static byte[] encodeWeather(String city, int tempC) {
        byte[] out = new byte[199];
        byte enc = (byte) ((tempC + 100) & 0xff);
        byte low = (byte) ((tempC - 3 + 100) & 0xff);
        byte high = (byte) ((tempC + 3 + 100) & 0xff);
        int off = 0;
        for (int d = 0; d < 7; d++) {
            out[off] = 1;
            out[off + 1] = enc;
            out[off + 2] = low;
            out[off + 3] = high;
            off += 9;
        }
        for (int h = 0; h < 24; h++) {
            out[off] = 1;
            out[off + 1] = enc;
            off += 2;
        }
        byte[] cityBytes = fixedUtf8(city, 32);
        System.arraycopy(cityBytes, 0, out, 111, 32);
        ByteBuffer sun = ByteBuffer.wrap(out, 143, 56).order(ByteOrder.LITTLE_ENDIAN);
        for (int d = 0; d < 7; d++) {
            sun.putInt(6 * 3600);
            sun.putInt(18 * 3600);
        }
        return out;
    }

    public static String decodeButtonAction(int code) {
        switch (code & 0xff) {
            case 0x00: return "play";
            case 0x01: return "pause";
            case 0x02: return "prev";
            case 0x03: return "next";
            case 0x04: return "vol_up";
            case 0x05: return "vol_down";
            default: return "unknown";
        }
    }

    public static List<int[]> decodeHeartRateSamples(byte[] payload) {
        List<int[]> out = new ArrayList<>();
        if (payload == null) return out;
        ByteBuffer bb = ByteBuffer.wrap(payload).order(ByteOrder.LITTLE_ENDIAN);
        while (bb.remaining() >= 8) {
            int ts = bb.getInt();
            int bpm = bb.getInt();
            if (bpm >= 30 && bpm <= 240) out.add(new int[] { ts, bpm });
        }
        return out;
    }

    public static int decodeSportDataBpm(byte[] payload) {
        if (payload == null || payload.length < 2) return -1;
        int bpm = payload[1] & 0xff;
        return bpm >= 30 && bpm <= 240 ? bpm : -1;
    }
}

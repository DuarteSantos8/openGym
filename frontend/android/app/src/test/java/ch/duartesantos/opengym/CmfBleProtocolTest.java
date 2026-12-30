package ch.duartesantos.opengym;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class CmfBleProtocolTest {
    @Test
    public void computesIeeeCrc32LittleEndian() {
        byte[] crc = CmfBleProtocol.crc32Le("123456789".getBytes(StandardCharsets.US_ASCII));
        assertEquals("2639f4cb", CmfBleProtocol.bytesToHex(crc));
    }

    @Test
    public void parsesAtSecretAndDerivesKeys() throws Exception {
        byte[] secret = CmfBleProtocol.parseAtSecret("GETSECRET:0123456789abcdef0123456789abcdef,OK\r\n");
        assertNotNull(secret);
        assertEquals("0123456789abcdef0123456789abcdef", CmfBleProtocol.bytesToHex(secret));
        assertNull(CmfBleProtocol.parseAtSecret("ERROR"));

        byte[] rnd1 = new byte[16];
        byte[] rnd2 = new byte[16];
        Arrays.fill(rnd1, (byte) 1);
        Arrays.fill(rnd2, (byte) 2);
        byte[] authKey = CmfBleProtocol.deriveAuthKey(rnd1, rnd2, secret);
        byte[] sessionKey = CmfBleProtocol.deriveSessionKey(new byte[] { 9, 8, 7, 6 }, authKey);
        assertEquals(16, authKey.length);
        assertEquals(16, sessionKey.length);
        assertTrue(!Arrays.equals(authKey, sessionKey));
    }

    @Test
    public void roundTripsEncryptedMultiChunkFrames() throws Exception {
        byte[] key = CmfBleProtocol.hexToBytes("00112233445566778899aabbccddeeff");
        byte[] payload = CmfBleProtocol.encodeContacts(Arrays.asList(
                new String[] { "Bench Press", "1/4 · 80kgx8" },
                new String[] { "Incline DB", "0/3 · 30kgx10" },
                new String[] { "Cable Fly", "0/3 · 15kgx12" },
                new String[] { "Triceps Pushdown", "0/3 · 25kgx12" }
        ));
        List<byte[]> frames = CmfBleProtocol.encodeFrames(CmfBleProtocol.OP_CONTACTS_SET, payload, key, 64);
        assertTrue(frames.size() >= 2);

        CmfBleProtocol.FrameDecoder decoder = new CmfBleProtocol.FrameDecoder();
        decoder.setKey(key);
        List<CmfBleProtocol.FrameMessage> out = new java.util.ArrayList<>();
        for (byte[] f : frames) {
            for (int i = 0; i < f.length; i += 17) {
                int end = Math.min(f.length, i + 17);
                out.addAll(decoder.feed(Arrays.copyOfRange(f, i, end)));
            }
        }
        assertEquals(1, out.size());
        assertEquals(CmfBleProtocol.OP_CONTACTS_SET, out.get(0).op);
        assertArrayEquals(payload, out.get(0).payload);
    }

    @Test
    public void decodesWatchPlaintextFrameWithOmittedCrcQuirk() throws Exception {
        byte[] body = new byte[48];
        Arrays.fill(body, (byte) 0x5a);
        byte[] frame = new byte[11 + 48];
        frame[0] = (byte) 0xf5;
        // chunkLen counts omitted 4-byte CRC (48 + 4 = 52)
        frame[1] = 0x00;
        frame[2] = 52;
        frame[3] = (byte) 0xff;
        frame[4] = (byte) 0xff;
        frame[5] = 0x00;
        frame[6] = 0x01;
        frame[7] = 0x00;
        frame[8] = 0x01;
        frame[9] = 0x00;
        frame[10] = 0x48;
        System.arraycopy(body, 0, frame, 11, 48);

        CmfBleProtocol.FrameDecoder decoder = new CmfBleProtocol.FrameDecoder();
        List<CmfBleProtocol.FrameMessage> out = decoder.feed(frame);
        assertEquals(1, out.size());
        assertEquals(CmfBleProtocol.OP_AUTH_PAIR_REPLY, out.get(0).op);
        assertArrayEquals(body, out.get(0).payload);
    }

    @Test
    public void encodesPayloadsWithinFirmwareByteBudgets() {
        byte[] music = CmfBleProtocol.encodeMusicInfo("Bench Press · 1/4", "80kg × 8 ♥134", 2);
        assertEquals(131, music.length);

        byte[] weather = CmfBleProtocol.encodeWeather("Push 3/12 · 1:15", 20);
        assertEquals(199, weather.length);

        byte[] notif = CmfBleProtocol.encodeNotification("Rest over", "Next: Incline DB 30kg x 10", 1700000000L);
        assertTrue(notif.length > 7);

        assertEquals("play", CmfBleProtocol.decodeButtonAction(0x00));
        assertEquals("next", CmfBleProtocol.decodeButtonAction(0x03));
        assertEquals("vol_up", CmfBleProtocol.decodeButtonAction(0x04));
        assertEquals("unknown", CmfBleProtocol.decodeButtonAction(0x77));

        byte[] hrPayload = new byte[8];
        // ts=1700000100 LE, bpm=141 LE
        hrPayload[0] = (byte) 0x64;
        hrPayload[1] = (byte) 0x95;
        hrPayload[2] = (byte) 0x53;
        hrPayload[3] = (byte) 0x65;
        hrPayload[4] = (byte) 141;
        List<int[]> samples = CmfBleProtocol.decodeHeartRateSamples(hrPayload);
        assertEquals(1, samples.size());
        assertEquals(141, samples.get(0)[1]);
    }
}

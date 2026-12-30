package ch.duartesantos.opengym;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android BLE plugin for CMF Watch 3 Pro / Watch Pro 2 (docs/CMF_WATCH.md, lib/cmf-watch.ts).
 * Uses only Android platform BluetoothGatt + javax.crypto APIs: zero external dependencies,
 * no cloud auth, no root, and compatible with sideload, Play, F-Droid, and openGym Offline builds.
 */
@CapacitorPlugin(
    name = "CmfWatchBridge",
    permissions = {
        @Permission(alias = "bluetooth", strings = {
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.BLUETOOTH_CONNECT
        })
    }
)
public class CmfWatchBridgePlugin extends Plugin {
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final String PREFS = "opengym_cmf_watch";
    private static final String K_ADDR = "address";
    private static final String K_NAME = "name";
    private static final String K_AUTHKEY = "authkey";
    private static final String K_QUEUE = "events";
    private static final Object QUEUE_LOCK = new Object();

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final CmfBleProtocol.FrameDecoder decoder = new CmfBleProtocol.FrameDecoder();
    private final BlockingQueue<CmfBleProtocol.FrameMessage> rxFrames = new LinkedBlockingQueue<>();
    private final BlockingQueue<String> rxShell = new LinkedBlockingQueue<>();
    private final StringBuilder shellBuf = new StringBuilder();
    private final Object writeLock = new Object();

    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic cmdWrite;
    private BluetoothGattCharacteristic shellWrite;
    private volatile int mtu = 247;
    private volatile boolean connected = false;
    private volatile byte[] activeKey = null;
    private long seq = 0;

    private SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private BluetoothAdapter adapter() {
        Context ctx = getContext();
        if (ctx == null) return null;
        BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
        return bm == null ? null : bm.getAdapter();
    }

    private boolean hasBlePermissions() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                    && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private void enqueueWatchEvent(JSONObject ev) {
        Context ctx = getContext();
        if (ctx == null || ev == null) return;
        synchronized (QUEUE_LOCK) {
            SharedPreferences p = prefs(ctx);
            JSONArray q = WatchEventQueue.parse(p.getString(K_QUEUE, null));
            JSONArray next = WatchEventQueue.add(q, ev.toString(), ++seq);
            if (next != null) p.edit().putString(K_QUEUE, next.toString()).apply();
        }
        notifyListeners("cmfEvent", new JSObject());
    }

    private void emitState() {
        notifyListeners("cmfState", new JSObject().put("connected", connected));
    }

    @Override
    protected void handleOnDestroy() {
        closeGatt();
        io.shutdownNow();
        super.handleOnDestroy();
    }

    @SuppressLint("MissingPermission")
    private void closeGatt() {
        connected = false;
        activeKey = null;
        decoder.setKey(null);
        cmdWrite = null;
        shellWrite = null;
        if (gatt != null) {
            try { gatt.disconnect(); gatt.close(); } catch (Exception ignored) { /* already closed */ }
            gatt = null;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        BluetoothAdapter bt = adapter();
        boolean supported = ctx != null && ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) && bt != null;
        SharedPreferences p = ctx == null ? null : prefs(ctx);
        String addr = p == null ? "" : p.getString(K_ADDR, "");
        String name = p == null ? "" : p.getString(K_NAME, "");
        String auth = p == null ? "" : p.getString(K_AUTHKEY, "");

        JSObject out = new JSObject();
        out.put("supported", supported);
        out.put("permission", hasBlePermissions() ? "granted" : "prompt");
        out.put("paired", !addr.isEmpty() && !auth.isEmpty());
        out.put("connected", connected);
        out.put("address", addr);
        out.put("name", name);
        out.put("authStored", !auth.isEmpty());
        call.resolve(out);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || hasBlePermissions()) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        requestPermissionForAlias("bluetooth", call, "onBluetoothPerm");
    }

    @PermissionCallback
    private void onBluetoothPerm(PluginCall call) {
        boolean ok = getPermissionState("bluetooth") == PermissionState.GRANTED || hasBlePermissions();
        call.resolve(new JSObject().put("granted", ok));
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void scan(PluginCall call) {
        BluetoothAdapter bt = adapter();
        if (bt == null || !bt.isEnabled() || !hasBlePermissions()) {
            call.resolve(new JSObject().put("devices", new JSArray()));
            return;
        }
        BluetoothLeScanner scanner = bt.getBluetoothLeScanner();
        if (scanner == null) {
            call.resolve(new JSObject().put("devices", new JSArray()));
            return;
        }
        Map<String, JSObject> found = new HashMap<>();
        ScanCallback cb = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                BluetoothDevice dev = result.getDevice();
                if (dev == null || dev.getAddress() == null) return;
                String name = dev.getName();
                if (name == null && result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
                if (name == null || !name.toUpperCase().contains("CMF")) return;
                JSObject item = new JSObject();
                item.put("address", dev.getAddress());
                item.put("name", name);
                item.put("rssi", result.getRssi());
                found.put(dev.getAddress(), item);
            }
        };
        try {
            scanner.startScan(cb);
        } catch (Exception e) {
            call.resolve(new JSObject().put("devices", new JSArray()));
            return;
        }
        mainHandler.postDelayed(() -> {
            try { scanner.stopScan(cb); } catch (Exception ignored) { /* stopped */ }
            JSArray arr = new JSArray();
            for (JSObject o : found.values()) arr.put(o);
            call.resolve(new JSObject().put("devices", arr));
        }, 5000);
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address", "");
        String name = call.getString("name", "CMF Watch 3 Pro");
        BluetoothAdapter bt = adapter();
        if (bt == null || !bt.isEnabled() || !hasBlePermissions() || address.isEmpty()) {
            call.resolve(new JSObject().put("ok", false).put("error", "bluetooth_unavailable"));
            return;
        }
        io.execute(() -> {
            closeGatt();
            rxFrames.clear();
            rxShell.clear();
            try {
                BluetoothDevice dev = bt.getRemoteDevice(address);
                BlockingQueue<Boolean> ready = new LinkedBlockingQueue<>();
                gatt = dev.connectGatt(getContext(), false, new BluetoothGattCallback() {
                    @Override
                    public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
                        if (newState == BluetoothProfile.STATE_CONNECTED) {
                            g.requestMtu(247);
                        } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                            connected = false;
                            emitState();
                            ready.offer(false);
                        }
                    }

                    @Override
                    public void onMtuChanged(BluetoothGatt g, int newMtu, int status) {
                        mtu = Math.max(23, newMtu);
                        g.discoverServices();
                    }

                    @Override
                    public void onServicesDiscovered(BluetoothGatt g, int status) {
                        BluetoothGattService cmdSvc = g.getService(UUID.fromString(CmfBleProtocol.SERVICE_CMD));
                        if (cmdSvc == null) { ready.offer(false); return; }
                        cmdWrite = cmdSvc.getCharacteristic(UUID.fromString(CmfBleProtocol.CHAR_CMD_WRITE));
                        BluetoothGattCharacteristic cmdNotify = cmdSvc.getCharacteristic(UUID.fromString(CmfBleProtocol.CHAR_CMD_NOTIFY));
                        enableNotify(g, cmdNotify);

                        BluetoothGattService shellSvc = g.getService(UUID.fromString(CmfBleProtocol.SERVICE_SHELL));
                        if (shellSvc != null) {
                            shellWrite = shellSvc.getCharacteristic(UUID.fromString(CmfBleProtocol.CHAR_SHELL_WRITE));
                            BluetoothGattCharacteristic shellNotify = shellSvc.getCharacteristic(UUID.fromString(CmfBleProtocol.CHAR_SHELL_NOTIFY));
                            enableNotify(g, shellNotify);
                        }
                        ready.offer(cmdWrite != null);
                    }

                    @Override
                    public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
                        byte[] val = c.getValue();
                        if (val == null) return;
                        String uuid = c.getUuid().toString().toLowerCase();
                        if (uuid.equals(CmfBleProtocol.CHAR_SHELL_NOTIFY)) {
                            String chunk = new String(val, StandardCharsets.UTF_8);
                            synchronized (shellBuf) {
                                shellBuf.append(chunk);
                                String s = shellBuf.toString();
                                if (s.contains("OK") || s.contains("ERROR")) {
                                    shellBuf.setLength(0);
                                    rxShell.offer(s.trim());
                                }
                            }
                            return;
                        }
                        if (uuid.equals(CmfBleProtocol.CHAR_CMD_NOTIFY)) {
                            try {
                                for (CmfBleProtocol.FrameMessage msg : decoder.feed(val)) {
                                    handleIncomingFrame(msg);
                                }
                            } catch (Exception ignored) { /* malformed frame */ }
                        }
                    }
                }, BluetoothDevice.TRANSPORT_LE);

                Boolean ok = ready.poll(12, TimeUnit.SECONDS);
                if (!Boolean.TRUE.equals(ok)) {
                    closeGatt();
                    call.resolve(new JSObject().put("ok", false).put("error", "gatt_connect_failed"));
                    return;
                }

                SharedPreferences p = prefs(getContext());
                String storedAddr = p.getString(K_ADDR, "");
                String storedKey = p.getString(K_AUTHKEY, "");
                byte[] authKey;
                if (address.equalsIgnoreCase(storedAddr) && !storedKey.isEmpty()) {
                    authKey = CmfBleProtocol.hexToBytes(storedKey);
                } else {
                    authKey = runPairingHandshake();
                    p.edit().putString(K_ADDR, address).putString(K_NAME, name)
                            .putString(K_AUTHKEY, CmfBleProtocol.bytesToHex(authKey)).apply();
                }
                runLoginHandshake(authKey, name);
                connected = true;
                emitState();
                call.resolve(new JSObject().put("ok", true).put("paired", true));
            } catch (Exception e) {
                closeGatt();
                call.resolve(new JSObject().put("ok", false).put("error", e.getMessage() != null ? e.getMessage() : "handshake_failed"));
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void enableNotify(BluetoothGatt g, BluetoothGattCharacteristic c) {
        if (c == null) return;
        g.setCharacteristicNotification(c, true);
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d != null) {
            d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            g.writeDescriptor(d);
            try { Thread.sleep(150); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        }
    }

    @SuppressLint("MissingPermission")
    private void writeChar(BluetoothGattCharacteristic c, byte[] data) throws Exception {
        if (gatt == null || c == null) throw new IllegalStateException("GATT channel unavailable");
        synchronized (writeLock) {
            c.setValue(data);
            gatt.writeCharacteristic(c);
            Thread.sleep(35);
        }
    }

    private void sendOp(int op, byte[] payload) throws Exception {
        for (byte[] f : CmfBleProtocol.encodeFrames(op, payload, activeKey, mtu)) {
            writeChar(cmdWrite, f);
        }
    }

    private CmfBleProtocol.FrameMessage requestOp(int op, byte[] payload, int wantOp, long timeoutSec) throws Exception {
        rxFrames.clear();
        sendOp(op, payload);
        long deadline = System.currentTimeMillis() + timeoutSec * 1000L;
        while (System.currentTimeMillis() < deadline) {
            CmfBleProtocol.FrameMessage m = rxFrames.poll(500, TimeUnit.MILLISECONDS);
            if (m == null) continue;
            if (m.op == CmfBleProtocol.OP_AUTH_FAILED) throw new IllegalStateException("auth_failed");
            if (m.op == wantOp) return m;
        }
        throw new IllegalStateException("timeout");
    }

    private byte[] runPairingHandshake() throws Exception {
        if (shellWrite == null) throw new IllegalStateException("shell_unavailable");
        rxShell.clear();
        writeChar(shellWrite, "AT GETSECRET\r\n".getBytes(StandardCharsets.UTF_8));
        String reply = rxShell.poll(5, TimeUnit.SECONDS);
        byte[] secret = CmfBleProtocol.parseAtSecret(reply);
        if (secret == null) throw new IllegalStateException("secret_not_found");

        activeKey = null;
        decoder.setKey(null);
        byte[] rnd1 = new byte[16];
        new SecureRandom().nextBytes(rnd1);
        byte[] sig1 = CmfBleProtocol.signChallenge(rnd1, secret);
        CmfBleProtocol.FrameMessage pairReply = requestOp(
                CmfBleProtocol.OP_AUTH_PAIR_REQUEST,
                CmfBleProtocol.concat(rnd1, sig1),
                CmfBleProtocol.OP_AUTH_PAIR_REPLY,
                10
        );
        if (pairReply.payload.length < 48) throw new IllegalStateException("short_pair_reply");
        byte[] rnd2 = java.util.Arrays.copyOfRange(pairReply.payload, 0, 16);
        byte[] sig2 = java.util.Arrays.copyOfRange(pairReply.payload, 16, 48);
        if (!java.util.Arrays.equals(sig2, CmfBleProtocol.signChallenge(rnd2, secret))) {
            throw new IllegalStateException("watch_signature_mismatch");
        }
        return CmfBleProtocol.deriveAuthKey(rnd1, rnd2, secret);
    }

    private void runLoginHandshake(byte[] authKey, String model) throws Exception {
        activeKey = authKey;
        decoder.setKey(authKey);
        byte[] namePayload = CmfBleProtocol.concat(new byte[] { (byte) 0xa5 }, model.getBytes(StandardCharsets.UTF_8));
        requestOp(CmfBleProtocol.OP_AUTH_PHONE_NAME, namePayload, CmfBleProtocol.OP_AUTH_WATCH_MAC, 60);

        CmfBleProtocol.FrameMessage nonce = requestOp(
                CmfBleProtocol.OP_AUTH_NONCE_REQUEST,
                new byte[] { (byte) 0xa5 },
                CmfBleProtocol.OP_AUTH_NONCE_REPLY,
                10
        );
        byte[] sessionKey = CmfBleProtocol.deriveSessionKey(nonce.payload, authKey);
        activeKey = sessionKey;
        decoder.setKey(sessionKey);
        requestOp(CmfBleProtocol.OP_AUTH_CONFIRM_REQUEST, new byte[] { (byte) 0xa5 }, CmfBleProtocol.OP_AUTH_CONFIRM_REPLY, 10);

        long nowSec = System.currentTimeMillis() / 1000L;
        int offsetSec = TimeZone.getDefault().getOffset(nowSec * 1000L) / 1000;
        sendOp(CmfBleProtocol.OP_TIME, CmfBleProtocol.encodeTimeSync(nowSec, offsetSec));
    }

    private void handleIncomingFrame(CmfBleProtocol.FrameMessage msg) {
        long now = System.currentTimeMillis();
        if (msg.op == CmfBleProtocol.OP_MUSIC_BUTTON && msg.payload.length > 0) {
            int raw = msg.payload[0] & 0xff;
            JSONObject ev = new JSONObject();
            try {
                ev.put("id", "cmf-btn-" + now + "-" + seq);
                ev.put("type", "cmf");
                ev.put("kind", "button");
                ev.put("raw", raw);
                ev.put("action", CmfBleProtocol.decodeButtonAction(raw));
                ev.put("at", now);
                enqueueWatchEvent(ev);
            } catch (Exception ignored) { /* json */ }
            return;
        }
        if (msg.op == CmfBleProtocol.OP_HEART_RATE_WORKOUT || msg.op == CmfBleProtocol.OP_HEART_RATE_AUTO) {
            for (int[] sample : CmfBleProtocol.decodeHeartRateSamples(msg.payload)) {
                JSONObject ev = new JSONObject();
                try {
                    ev.put("id", "cmf-hr-" + sample[0] + "-" + sample[1]);
                    ev.put("type", "cmf");
                    ev.put("kind", "hr");
                    ev.put("bpm", sample[1]);
                    ev.put("at", sample[0] * 1000L);
                    enqueueWatchEvent(ev);
                } catch (Exception ignored) { /* json */ }
            }
            return;
        }
        if (msg.op == CmfBleProtocol.OP_SPORT_DATA_SYNC) {
            int bpm = CmfBleProtocol.decodeSportDataBpm(msg.payload);
            if (bpm > 0) {
                JSONObject ev = new JSONObject();
                try {
                    ev.put("id", "cmf-shr-" + now);
                    ev.put("type", "cmf");
                    ev.put("kind", "hr");
                    ev.put("bpm", bpm);
                    ev.put("at", now);
                    enqueueWatchEvent(ev);
                } catch (Exception ignored) { /* json */ }
            }
            return;
        }
        rxFrames.offer(msg);
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        io.execute(() -> {
            closeGatt();
            emitState();
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void unpair(PluginCall call) {
        io.execute(() -> {
            closeGatt();
            Context ctx = getContext();
            if (ctx != null) prefs(ctx).edit().remove(K_ADDR).remove(K_NAME).remove(K_AUTHKEY).apply();
            emitState();
            call.resolve(new JSObject().put("ok", true));
        });
    }

    @PluginMethod
    public void pushSurfaces(PluginCall call) {
        if (!connected || cmdWrite == null) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        String line1 = call.getString("line1", "openGym");
        String line2 = call.getString("line2", "");
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", true));
        String ticker = call.getString("ticker", "openGym");
        JSArray menuArr = call.getArray("menu");
        List<String[]> rows = new ArrayList<>();
        if (menuArr != null) {
            for (int i = 0; i < menuArr.length() && i < 20; i++) {
                JSONObject item = menuArr.optJSONObject(i);
                if (item != null) rows.add(new String[] { item.optString("name", ""), item.optString("detail", "") });
            }
        }
        io.execute(() -> {
            try {
                sendOp(CmfBleProtocol.OP_MUSIC_INFO_SET, CmfBleProtocol.encodeMusicInfo(line1, line2, playing ? 2 : 1));
                if (!rows.isEmpty()) sendOp(CmfBleProtocol.OP_CONTACTS_SET, CmfBleProtocol.encodeContacts(rows));
                sendOp(CmfBleProtocol.OP_WEATHER_SET, CmfBleProtocol.encodeWeather(ticker, 20));
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception e) {
                call.resolve(new JSObject().put("ok", false));
            }
        });
    }

    @PluginMethod
    public void notify(PluginCall call) {
        if (!connected || cmdWrite == null) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        String title = call.getString("title", "openGym");
        String body = call.getString("body", "");
        boolean buzz = Boolean.TRUE.equals(call.getBoolean("buzz", false));
        io.execute(() -> {
            try {
                sendOp(CmfBleProtocol.OP_APP_NOTIFICATION, CmfBleProtocol.encodeNotification(title, body, System.currentTimeMillis() / 1000L));
                if (buzz && shellWrite != null) {
                    try { writeChar(shellWrite, "AT SETMOTOR=1\r\n".getBytes(StandardCharsets.UTF_8)); } catch (Exception ignored) { /* best effort */ }
                }
                call.resolve(new JSObject().put("ok", true));
            } catch (Exception e) {
                call.resolve(new JSObject().put("ok", false));
            }
        });
    }

    @PluginMethod
    public void drain(PluginCall call) {
        Context ctx = getContext();
        JSArray out = new JSArray();
        if (ctx != null) {
            synchronized (QUEUE_LOCK) {
                JSONArray items = WatchEventQueue.events(WatchEventQueue.parse(prefs(ctx).getString(K_QUEUE, null)));
                for (int i = 0; i < items.length(); i++) {
                    JSONObject o = items.optJSONObject(i);
                    if (o != null) {
                        JSObject item = new JSObject();
                        item.put("id", o.optString("id"));
                        item.put("kind", o.optString("kind"));
                        item.put("action", o.optString("action"));
                        item.put("raw", o.optInt("raw", -1));
                        item.put("bpm", o.optInt("bpm", 0));
                        item.put("at", o.optLong("at", 0L));
                        out.put(item);
                    }
                }
            }
        }
        call.resolve(new JSObject().put("events", out));
    }

    @PluginMethod
    public void ack(PluginCall call) {
        Context ctx = getContext();
        JSArray ids = call.getArray("ids");
        if (ctx != null && ids != null) {
            Set<String> drop = new HashSet<>();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i, "");
                if (!id.isEmpty()) drop.add(id);
            }
            synchronized (QUEUE_LOCK) {
                SharedPreferences p = prefs(ctx);
                JSONArray next = WatchEventQueue.ack(WatchEventQueue.parse(p.getString(K_QUEUE, null)), drop);
                p.edit().putString(K_QUEUE, next.toString()).apply();
            }
        }
        call.resolve();
    }
}

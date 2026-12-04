# Test Android client certificate authentication with Nginx

Use an isolated openGym instance, a disposable test account and a test Android profile or emulator.
The hostnames `gym.test` and `other.test` below must resolve to the test proxy from both the
Android device and the desktop browser. Point a lab DNS resolver at the proxy or substitute names
you control. Serve openGym on `127.0.0.1:8080` behind Nginx, with
`ORIGIN=https://gym.test` and `RP_ID=gym.test`.

## Create and install disposable credentials

Run these commands in a new scratch directory on the test proxy host. Keep all generated keys
outside the repository and discard the directory and installed test credentials after testing.

```sh
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj '/CN=openGym test CA' \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout ca.key -out ca.crt
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=gym.test' \
  -keyout server.key -out server.csr
printf '%s\n' 'subjectAltName=DNS:gym.test,DNS:other.test' 'extendedKeyUsage=serverAuth' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 7 -extfile server.ext -out server.crt

printf '%s\n' 'extendedKeyUsage=clientAuth' 'keyUsage=digitalSignature' > client.ext
for name in phone-a phone-b phone-rejected; do
  openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$name" -keyout "$name.key" -out "$name.csr"
  if [ "$name" = phone-rejected ]; then
    openssl x509 -req -in "$name.csr" -signkey "$name.key" -days 7 -extfile client.ext -out "$name.crt"
  else
    openssl x509 -req -in "$name.csr" -CA ca.crt -CAkey ca.key -CAcreateserial \
      -days 7 -extfile client.ext -out "$name.crt"
  fi
  openssl pkcs12 -export -in "$name.crt" -inkey "$name.key" -name "$name" \
    -passout pass:opengym-lab -out "$name.p12"
done
```

Install `ca.crt` as a CA and the three `.p12` files as **VPN & app user certificates** in Android
Settings. For the no-certificate test, use an empty profile or install the client files afterward.
Trust the CA and import `phone-a.p12` in the desktop browser too, so it can issue fresh pairing
codes. Use Android's picker to grant the debug app access to each certificate.

## Configure the test proxy

Place this configuration in Nginx's `http` context. Replace `/path/to/lab` with the scratch
directory, and adjust the upstream if Nginx is in a separate container. The log records the
verification result and serial of disposable test credentials without request headers or bodies.

```nginx
log_format mtls_lab '$host:$server_port $request_method $uri $status $ssl_client_verify $ssl_client_serial';

server {
    listen 443 ssl;
    listen 8443 ssl;
    server_name gym.test other.test;
    ssl_certificate /path/to/lab/server.crt;
    ssl_certificate_key /path/to/lab/server.key;
    ssl_client_certificate /path/to/lab/ca.crt;
    ssl_verify_client on;
    access_log /path/to/lab/mtls.log mtls_lab;

    location / {
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_pass http://127.0.0.1:8080;
    }
}

server {
    listen 9443 ssl;
    server_name gym.test;
    ssl_certificate /path/to/lab/server.crt;
    ssl_certificate_key /path/to/lab/server.key;
    access_log /path/to/lab/mtls.log mtls_lab;

    location / {
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_pass http://127.0.0.1:8080;
    }
}
```

Run `nginx -t` and reload. Before opening Android, check `/api/health` from the workstation.
The first request should return openGym JSON, and the second should be rejected by the proxy.

```sh
curl --cacert ca.crt --cert phone-a.crt --key phone-a.key https://gym.test/api/health
curl --cacert ca.crt https://gym.test/api/health
```

Build the mobile bundle and run a network-enabled debug flavor on Android. In the authenticated
desktop session at `https://gym.test`, get a fresh **Pair the mobile app** code for each attempt.
Watch the Nginx log alongside **Settings → Network log** on the phone.

## Verification matrix

| Scenario | Procedure and expected result |
| --- | --- |
| Normal HTTPS | Pair at `https://gym.test:9443` with no selection. Verify normal sync and no picker. |
| Protected pairing | Enter `https://gym.test`, select `phone-a`, then pair. Verify the approved certificate on API calls and the openGym profile in Settings. |
| Ongoing sync | Log a workout, sync it, and verify it in the browser. Edit on the browser and pull again. Include a custom exercise photo or video. |
| Restart | Force stop the app and reopen it. Verify the existing pairing syncs with the same certificate and without a picker. |
| Cancel and retry | Disconnect, type the protected address and let discovery run briefly. Start pairing without a selection and cancel the system picker. Select `phone-a` and retry with a fresh code. |
| Slow certificate choice | Start pairing with a fresh code and no saved selection. Leave Android's picker open for at least 25 seconds, then choose `phone-a`. Verify that the proxy receives `/api/pair/redeem` only after the choice and pairing succeeds. |
| No credential | Use an empty Android profile. Attempt selection and pairing. Check that the app gives recovery instructions and remains usable. |
| Untrusted credential | Temporarily stop the TLS listener. For the same HTTPS address, tap **Select client certificate**, wait for the probe to fail, then use **Choose without server filters** to select `phone-rejected`. Restore the listener and verify the proxy refuses that credential. Choose `phone-a` and retry. |
| Replace | Change to `phone-b` and tap **Sync now** without restarting the app. Check the first new request's serial with `openssl x509 -in phone-b.crt -noout -serial`. Repeat with Nginx configured for persistent connections. |
| Filter after a CA rotation | Issue and install an additional client certificate from a second test CA. Pair using a certificate from the first CA, then switch `ssl_client_certificate` to the second CA and reload Nginx. Tap **Change client certificate** without restarting openGym. Verify the picker lists only the second CA's certificate. Cancel, check the selection is still configured, then select the new certificate and sync. |
| Clear | Clear the selection and tap **Sync now** without restarting. New requests should fail and the old serial should disappear. Check again after a process restart. |
| Different hostname | Enter `https://other.test` and cancel any picker. Verify the original credential was never presented there. Explicitly select a credential and retry. |
| Different port | Repeat at `https://gym.test:8443`. Verify `https://gym.test:443` is equivalent to the original address. |
| Unauthorized redirect | Temporarily return a 307 from a test API route on `gym.test` to `https://other.test` or an HTTP lab endpoint. Verify the protected request fails and the destination receives neither the client certificate nor the original request. |
| Server TLS failure | Temporarily use a server certificate from an untrusted CA or for a different hostname. Verify connection failure and no successful sync. |
| Concurrent handshakes | Start with no selection on the protected endpoint, then trigger concurrent WebView requests during an explicit pairing attempt, for example through Chrome WebView inspection on the debug app. Check for one picker and that canceling it leaves the app responsive. Change the server or recreate the activity while the picker is open and verify the stale result is discarded. |
| Native fallback | Temporarily hide `Access-Control-Allow-Origin` on a test API route with `proxy_hide_header`. The protected WebView request should fail without a native retry. Repeat on the ordinary HTTPS endpoint and verify the existing Android native fallback. Restore the proxy header behavior. |
| Background checks | Schedule a missed-day or gym reminder, then leave the app in the background. Verify `/api/nudge-check` uses the selected certificate without opening a picker. Repeat with an unavailable credential and confirm the locally scheduled reminder stays in place. |
| Background redirects | Temporarily redirect `/api/nudge-check` to `other.test` or another port. Verify neither the client certificate nor the reminder request reaches that destination. |
| Application and proxy auth | Try an expired pairing code with a valid certificate. Then use a fresh code. If you have a separate Cloudflare Access test endpoint, verify valid and invalid service tokens and confirm the paired requests still carry the bearer token. Test OIDC with a browser that has its own certificate grant. |
| Disconnect and reconnect | Make a local edit while the server is unreachable. Use **Disconnect anyway** if prompted and confirm the selection was cleared and the edit is kept. Re-select, pair with the same account, and confirm the edit syncs. |

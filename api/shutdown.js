// A clean stop on SIGTERM and SIGINT (Discord: "the api has no signal handler").
//
// The api runs as PID 1 in its container (`node server.js`, no init), and PID 1 gets no default
// action for SIGTERM: without a handler `docker stop` waited its 10 seconds, then SIGKILLed it,
// and the container reported exit 137. Data was never at risk, since every save is synchronous
// and atomic (durable.js), but a stop should look like a stop.
//
// So: stop taking new connections, let the requests already in flight finish (a sync push, an
// upload's last bytes), close idle keep-alive sockets at once, then run the closers (the last
// db.json save, the admin socket) and exit 0. Whatever is still open after `graceMs` (a stalled
// upload, a streaming Coach answer) is cut, well inside Docker's 10 seconds. A second signal
// does not wait for the grace period.

/**
 * @param {object} o
 * @param {import('node:http').Server} o.server the http server
 * @param {Array<() => void>} [o.closers] run once the server is closed (or the grace ran out), in order
 * @param {number} [o.graceMs] how long in-flight requests get
 * @param {(code: number) => void} [o.exit] process.exit, for the tests
 * @param {{ log: Function, error: Function }} [o.log]
 * @returns {(signal: string) => void} the handler, also installed for SIGTERM and SIGINT
 */
export function installShutdown({ server, closers = [], graceMs = 5000, exit = code => process.exit(code), log = console, signals = ['SIGTERM', 'SIGINT'] } = {}) {
  let stopping = false, done = false, timer = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    for (const close of closers) {
      try { close(); } catch (e) { log.error('shutdown:', e?.message || e); }
    }
    log.log('gym-api stopped');
    exit(0);
  };
  const cut = () => {
    try { server.closeAllConnections?.(); } catch { /* already closed */ }
    finish();
  };
  const onSignal = signal => {
    if (stopping) { cut(); return; }
    stopping = true;
    log.log(`gym-api: ${signal}, finishing the requests in flight`);
    server.close(() => finish());
    // Keep-alive sockets with no request on them would hold close() open until they time out.
    try { server.closeIdleConnections?.(); } catch { /* nothing idle */ }
    timer = setTimeout(cut, graceMs);
  };
  for (const s of signals) process.on(s, onSignal);
  return onSignal;
}

// Keeps a server started on a copy of real data to itself. Load it first:
//
//   node --import ./scripts/local-only.mjs server.js
//
// A copied data directory still holds people's push subscriptions, reminders and webhooks, so a
// server started on it would send them again. With this loaded, nothing connects anywhere but
// this computer, and the server listens on this computer only. restore-check.mjs uses it.
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';

const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);
const refuse = what => {
  console.error(`local-only: refused ${what}`);   // never the address: it can name a person's device
  return Object.assign(new Error(`local-only: ${what} is not allowed here`), { code: 'ELOCALONLY' });
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() hands over its normalized arguments as one array; everyone else passes them bare.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const o = first && typeof first === 'object' ? first : /^\d+$/.test(String(first)) ? { port: first, host: args[1] } : { path: first };
  const host = typeof o.host === 'string' ? o.host : 'localhost';
  if (o.path == null || o.port != null) {
    if (!LOCAL.has(host)) { process.nextTick(() => this.destroy(refuse('a connection'))); return this; }
  }
  return connect.apply(this, args);
};

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (/^\d+$/.test(String(args[0]))) {
    const rest = args.slice(1).filter(a => typeof a === 'function');
    return listen.call(this, { port: +args[0], host: '127.0.0.1' }, ...rest);
  }
  if (args[0] && typeof args[0] === 'object' && args[0].port != null) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};

for (const target of [dns, dns.promises]) {
  for (const name of Object.keys(target).filter(k => /^(lookup|resolve|reverse)/.test(k) && typeof target[k] === 'function')) {
    const real = target[name];
    target[name] = function (host, ...rest) {
      if (LOCAL.has(host)) return real.call(this, host, ...rest);
      const err = refuse('a name lookup'), cb = rest.at(-1);
      if (typeof cb === 'function') { process.nextTick(cb, err); return undefined; }
      return Promise.reject(err);
    };
  }
}
dgram.Socket.prototype.send = function () { throw refuse('a datagram'); };

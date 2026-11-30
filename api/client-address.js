/* Which address the sign-in throttle counts a request against (limitAddress in server.js).
 *
 * A header names the client only when whatever wrote it can be told apart from the client, so the
 * choice is the operator's, per deployment, never a guess from what a request happens to carry:
 *
 *   TRUST_PROXY unset   the socket peer. Nothing a client sends changes it. The default.
 *   TRUST_PROXY=1       the bundled compose file: the API is reachable only through the web
 *                       container, which overwrites the headers. CF-Connecting-IP, else the last
 *                       X-Forwarded-For entry, else X-Real-IP, else the socket (unchanged).
 *   TRUST_PROXY=cloudflare
 *                       the API is reached through Cloudflare (Render's edge is). Only
 *                       CF-Connecting-IP, which Cloudflare sets to whoever connected to it and
 *                       refuses from a client; X-Forwarded-For and X-Real-IP are ignored, because
 *                       Cloudflare and Render only append to what the client sent. Without the
 *                       header (a call on the private network) the socket.
 *
 * Any other value trusts nothing and is reported at start, so a typo never widens trust.
 *
 *   TRUST_PROXY_SECRET  (32+ characters) a server-side proxy in front of the one above that the
 *                       API cannot recognise by address. It injects the secret from its own
 *                       runtime environment (see docs/next/CLOUD-SERVER.md; never the static
 *                       Vercel /api rewrite, never a committed value): its egress is shared and
 *                       unlisted, and it is who connects to Cloudflare. A request carrying the
 *                       secret in X-Proxy-Secret came through it, and that proxy overwrote
 *                       X-Forwarded-For with its visitor, so the
 *                       first entry is the visitor; later hops only append. Without the secret, or
 *                       with a wrong one, the request is counted as TRUST_PROXY says. A shorter
 *                       secret is refused and reported, never used.
 */
import crypto from 'node:crypto';
import { ipv6Groups } from './net-guard.js';

const digest = v => crypto.createHash('sha256').update(String(v)).digest();

export function proxyConfig(env = process.env, warn = console.warn) {
  const raw = String(env.TRUST_PROXY || '').trim();
  let mode = 'off';
  if (/^(1|true|yes|on)$/i.test(raw)) mode = 'legacy';
  else if (/^cloudflare$/i.test(raw)) mode = 'cloudflare';
  else if (raw && !/^(0|false|no|off)$/i.test(raw)) {
    warn(`TRUST_PROXY "${raw.slice(0, 40)}" is not 1 or cloudflare: no forwarding header is trusted`);
  }
  let secret = null;
  const given = String(env.TRUST_PROXY_SECRET || '').trim();
  if (given.length >= 32) secret = digest(given);
  else if (given) warn('TRUST_PROXY_SECRET is shorter than 32 characters: ignored, no proxy is recognised by it');
  return { mode, secret };
}

const header = (req, name) => String(req.headers[name] || '').trim();

export function limitAddressOf(req, cfg) {
  const sock = String(req.socket?.remoteAddress || '');
  let raw = sock;
  const first = header(req, 'x-forwarded-for').split(',')[0].trim();
  if (cfg.secret && first && fromSecretProxy(req, cfg.secret)) {
    raw = first;
  } else if (cfg.mode === 'legacy') {
    const xff = header(req, 'x-forwarded-for').split(',').map(v => v.trim()).filter(Boolean);
    raw = header(req, 'cf-connecting-ip') || xff[xff.length - 1] || header(req, 'x-real-ip') || sock;
  } else if (cfg.mode === 'cloudflare') {
    raw = header(req, 'cf-connecting-ip') || sock;
  }
  return bucketOf(raw);
}

// Compared as digests, so neither the length nor a prefix of the secret shows in the timing.
function fromSecretProxy(req, secret) {
  const sent = req.headers['x-proxy-secret'];
  return typeof sent === 'string' && sent !== '' && crypto.timingSafeEqual(digest(sent), secret);
}

// An IPv6 client is counted by its /64, which is what one household or one VPS is handed:
// counting the full address would give an attacker 2^64 fresh starts. Anything that is not an
// address at all is one shared 'unknown', never the header's own text.
export function bucketOf(raw) {
  raw = String(raw).replace(/^\[|\]$/g, '');
  const g = ipv6Groups(raw.toLowerCase());
  if (g) {
    if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    return g.slice(0, 4).map(x => x.toString(16)).join(':') + '::/64';
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? raw : 'unknown';
}

/* The stable per-profile pseudonym a payload carries instead of the uid: never the uid, never
 * reversible, the same across jobs. Keyed on the instance secret so two instances never mint
 * the same handle for the same uid. Node-only — the phone mints its own random handle. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA = process.env.DATA_DIR || '/data';

export const HANDLE_LENGTH = 16;

export function handleFor(uid) {
  const secret = fs.readFileSync(path.join(DATA, 'secret'), 'utf8').trim();
  return crypto.createHmac('sha256', secret).update('coach-handle:' + uid).digest('base64url').slice(0, HANDLE_LENGTH);
}

// Go routes and caches by conversation ID. A single server Coach can serve several profiles,
// so scope the routing header to the same pseudonymous handle as the payload. Only the direct
// Go endpoint gets this override; configured headers on other gateways are left alone.
export function withCoachSession(cfg, handle) {
  if (cfg.provider !== 'compatible') return cfg;
  const options = cfg.providerOptions?.compatible;
  let url;
  try { url = new URL(options?.baseUrl || ''); } catch { return cfg; }
  if (url.origin !== 'https://opencode.ai' || !/^\/inference\/go(?:\/|$)/.test(url.pathname)) return cfg;
  const headers = { ...options.headers };
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === 'x-opencode-session') delete headers[name];
  }
  headers['x-opencode-session'] = 'opengym-coach-' + handle;
  return { ...cfg, providerOptions: { ...cfg.providerOptions, compatible: { ...options, headers } } };
}

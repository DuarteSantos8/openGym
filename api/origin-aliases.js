/* ORIGIN_ALIASES (docs/SELF_HOSTING.md): other addresses the same app is served at while an
 * instance moves from one to another, e.g. a preview host to the production domain. ORIGIN stays
 * the one address that signs people in (the passkey RP, the OIDC redirect, /api/config); an alias
 * only lets a session already held there keep writing when its browser sends no Sec-Fetch-Site
 * and is judged by its Origin header (csrfOk in server.js).
 *
 * Strict on purpose, because a loose entry is a hole in the origin check: an exact origin (scheme,
 * host, optional port), https, or http for localhost only; no path, query, fragment, credentials or
 * wildcard. Anything else is refused and named, and accepts nothing. */
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const bare = s => String(s).trim().replace(/\/+$/, '').toLowerCase();

export function parseOriginAliases(value, origin) {
  const origins = [], problems = [];
  const self = bare(origin || '');
  for (const raw of String(value || '').split(',').map(s => s.trim()).filter(Boolean)) {
    const shown = raw.slice(0, 80);
    let u = null;
    try { u = new URL(raw); } catch { /* refused below */ }
    let why = '';
    if (!u) why = 'not a URL';
    else if (/[*?#]/.test(raw)) why = 'wildcards, queries and fragments are not origins';
    else if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.has(u.hostname))) why = 'https only (http for localhost)';
    else if (u.username || u.password) why = 'credentials are not part of an origin';
    else if (bare(raw) !== u.origin) {
      // Give a precise message: the input parsed but doesn't match the canonical origin form.
      // This happens for https://x:443 (default port), trailing paths, or unicode hostnames.
      if (u.hostname !== u.hostname.toLowerCase()) why = 'hostname must be lowercase (use punycode for IDN)';
      else if (u.pathname !== '/' && u.pathname !== '') why = 'an origin has no path';
      else if (u.port && !((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80'))) why = 'non-standard port must be written in the origin';
      else why = `write exactly as ${u.origin}`;
    }
    if (why) { problems.push(`ORIGIN_ALIASES ignores "${shown}": ${why}`); continue; }
    if (u.origin === self || origins.includes(u.origin)) continue;
    origins.push(u.origin);
  }
  return { origins: Object.freeze(origins), problems: Object.freeze(problems) };
}

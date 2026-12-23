/* The upload address for activity files (R14, owner decision D18, ADR 0017, docs/INTEGRATIONS.md).
 *
 * FitoTrack's automatic export, and anything else that can POST a GPX, sends each finished
 * workout to an address the profile made in Settings → Integrations. The server keeps the file
 * (inbox.js) without reading it, until a signed-in device of the same profile collects it, reads
 * it there with the app's own readers, saves what it holds and deletes it here.
 *
 * Who may do what:
 *   - The address is a token of its own kind (`inbox`, tokens.js): it sees nothing, and the upload
 *     route is the only one that takes it. It drops files into its own profile's inbox and can
 *     neither list, read nor delete one. Made, shown again (sealed in its row, like the calendar
 *     feed's), renewed and turned off with a session; it ends like every token (revoked, sign out
 *     everywhere, a new password, a disabled or deleted account).
 *   - The token rides in the address itself (FitoTrack 16.3 and older can send nothing else) or in
 *     an Authorization header (newer FitoTrack, scripts). An address in a log is a way to send
 *     files to that inbox, nothing more; the bundled nginx does not log it.
 *   - Listing, fetching and deleting files are session routes, the caller's own folder only.
 *     A session never uploads: the upload route reads no cookie.
 *
 * Handed the server's helpers, like integrations/routes.js; with the switch off (ACTIVITY_UPLOADS)
 * or API_TOKENS=off there are no routes at all, so each is a plain 404. */
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createToken, findToken, revokeTokens, touchToken, TOKEN_PREFIX, ScopeError } from './tokens.js';
import { seal as sealText, open as openSealed } from './integrations/crypto.js';
import { readRaw, InboxError } from './inbox.js';

export const INBOX_TOKEN_NAME = 'Activity upload address';
const MB = 1024 * 1024;
const MESSAGES = {
  'too-large': 'this file is larger than the server keeps',
  'not-activity': 'only GPX, TCX and FIT activity files are kept',
  'inbox-full': 'too many files are waiting: open openGym on a signed-in device to collect them',
  'storage-full': 'the server is out of space',
  'bad-body': 'the body is not a file',
};

export function inboxRoutes({
  on, store, db, userById, json, readBody, readSession, audit, auditFail, saveDb, tooMany, writes,
  key, origin, logToken = () => {}, wrongAccount = () => false, refuse = () => null,
}) {
  if (!on) return {};
  const base = String(origin).replace(/\/$/, '') + '/api/inbox/upload';
  const L = store.limits;
  const limits = { maxMB: Math.round(L.fileBytes / MB * 10) / 10, maxFiles: L.maxFiles, days: L.days };
  const rowOf = uid => (db().apiTokens || []).find(r => r && r.userId === uid && r.kind === 'inbox' && !(r.exp && r.exp <= Date.now())) || null;
  function view(user) {
    const r = rowOf(user.id);
    if (!r || r.sv !== (user.sv || 0)) return { on: false };
    const token = key ? openSealed(key, r.seal, 'inbox:' + r.id) : null;
    return { on: true, id: r.id, created: r.created, used: r.used || null, base, ...(token ? { url: base + '/' + token, token } : {}) };
  }
  // What is left of a refused body is read and thrown away, so the answer reaches the client
  // instead of a reset; past twice the file cap the sender is cut off.
  function drain(req) {
    if (req.readableEnded || req.destroyed) return;
    let seen = 0;
    req.on('data', d => { seen += d.length; if (seen > 2 * L.fileBytes) req.destroy(); });
    req.on('error', () => {});
    req.resume();
  }
  const session = fn => async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    return fn(req, res, user);
  };
  const fileRoute = fn => session(async (req, res, user) => {
    // A request this device started for another account it has since switched away from.
    if (wrongAccount(req, user)) return json(res, 409, { error: 'signed in as another account now', code: 'account-mismatch' });
    return fn(req, res, user);
  });

  async function upload(req, res) {
    const inPath = typeof req.inboxToken === 'string';
    const auth = String(req.headers.authorization || '');
    const tok = inPath ? req.inboxToken : auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const found = tok.startsWith(TOKEN_PREFIX) ? findToken(db(), tok, userById) : null;
    const row = found && found.kind === 'inbox' ? found : null;
    if (!row) {
      drain(req);
      auditFail(req, 'auth.token.fail', { ok: false, msg: tok ? 'token-invalid' : 'no-token' });
      // An address nobody made is not found, like a calendar feed's; a header that is not
      // accepted is the usual Bearer refusal.
      return inPath ? json(res, 404, { error: 'not found' })
        : json(res, 401, { error: 'token not accepted', code: 'token-invalid' }, { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
    }
    const user = userById(row.userId);
    const wait = writes.take(row.id);
    if (wait) { drain(req); return tooMany(res, wait); }
    if (touchToken(row)) saveDb();
    let out;
    try { out = store.put(user.id, await readRaw(req, L.fileBytes)); }
    catch (e) {
      if (!(e instanceof InboxError)) throw e;
      auditFail(req, 'inbox.refused', { ok: false, user, msg: e.code });
      return json(res, e.status, { error: MESSAGES[e.code] || e.code, code: e.code, ...e.extra });
    }
    if (out.created) audit(req, 'token.write', { user, msg: `${row.name}: ${out.kind}, ${Math.max(1, Math.round(out.size / 1024))} KB` });
    json(res, out.created ? 201 : 200, { ok: true, id: out.id, kind: out.kind, size: out.size, ...(out.created ? {} : { duplicate: true }) });
  }

  return {
    // What is waiting, and the address if there is one. The app asks this when it starts and when
    // it comes back to the screen (frontend/src/lib/activity-inbox-run.js).
    'GET /api/inbox': session(async (req, res, user) => {
      json(res, 200, { address: view(user), files: store.list(user.id), limits });
    }),
    // Makes the address, or with `renew: true` a new one that ends the old. Asked again without
    // renew, the address there is stays.
    'POST /api/inbox/address': session(async (req, res, user) => {
      // The age policy (server.js youngProfile): 13 to 15 gets no upload address.
      const no = refuse(user); if (no) return json(res, 403, no);
      const body = await readBody(req);
      if (readSession(req) !== user) return json(res, 401, { error: 'not signed in' });   // as POST /api/tokens
      const cur = rowOf(user.id);
      if (cur && cur.sv === (user.sv || 0) && body.renew !== true) return json(res, 200, { address: view(user) });
      if (!key) return json(res, 503, { error: 'the server secret is missing' });
      const gone = (db().apiTokens || []).filter(r => r && r.userId === user.id && r.kind === 'inbox').flatMap(r => revokeTokens(db(), user.id, r.id));
      let made;
      try { made = createToken(db(), user, { name: INBOX_TOKEN_NAME, days: 0, kind: 'inbox' }); }
      catch (e) { if (e instanceof ScopeError) return json(res, e.status, { error: e.message, code: e.code }); throw e; }
      made.row.seal = sealText(key, made.token, 'inbox:' + made.row.id);
      saveDb();
      audit(req, 'auth.token.create', { user, msg: made.row.name });
      for (const r of gone) logToken(user.id, 'token.end', r);
      logToken(user.id, 'token.create', made.row);
      json(res, 200, { address: view(user) });
    }),
    // Turns the address off. What already arrived stays until it is collected or expires.
    'POST /api/inbox/address/revoke': session(async (req, res, user) => {
      await readBody(req);
      const gone = (db().apiTokens || []).filter(r => r && r.userId === user.id && r.kind === 'inbox').flatMap(r => revokeTokens(db(), user.id, r.id));
      if (gone.length) {
        saveDb();
        audit(req, 'auth.token.revoke', { user, msg: gone[0].name });
        for (const r of gone) logToken(user.id, 'token.end', r);
      }
      json(res, 200, { address: { on: false } });
    }),
    // One file's bytes, for the device to read. Like a stored photo, never something a browser
    // would render: a download, no sniffing, a sandbox if opened anyway, no cache.
    'GET /api/inbox/files/{id}': fileRoute(async (req, res, user) => {
      const f = store.file(user.id, req.inboxId);
      if (!f) return json(res, 404, { error: 'not found', code: 'inbox-missing' });
      let fd;
      try { fd = fs.openSync(f.path, 'r'); }
      catch { return json(res, 404, { error: 'not found', code: 'inbox-missing' }); }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(fs.fstatSync(fd).size),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Disposition': `attachment; filename="activity.${f.kind}"`,
        'X-OpenGym-Kind': f.kind,
        'Access-Control-Expose-Headers': 'Content-Length, X-OpenGym-Kind',
      });
      try { await pipeline(fs.createReadStream(null, { fd }), res); }
      catch { res.destroy(); }
    }),
    // Collected (its activity saved), or discarded by the person.
    'DELETE /api/inbox/files/{id}': fileRoute(async (req, res, user) => {
      json(res, 200, { ok: true, removed: store.remove(user.id, req.inboxId) });
    }),
    // Every waiting file at once: Settings, "Reset everything".
    'POST /api/inbox/clear': fileRoute(async (req, res, user) => {
      await readBody(req);
      json(res, 200, { ok: true, removed: store.clear(user.id) });
    }),
    // The address itself, for the sending app. No cookie is read here.
    'POST /api/inbox/upload': upload,
    'POST /api/inbox/upload/{token}': upload,
  };
}

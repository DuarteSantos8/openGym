/* Home Assistant mode, off unless HOME_ASSISTANT is on (docs/HOME_ASSISTANT.md).
 *
 * Home Assistant has already signed its users in when it shows openGym in its sidebar, and a
 * passkey cannot be made inside its iframe. So a gateway next to the api (the community add-on's)
 * asks here for the profile of each Home Assistant user, and hands the browser a session for it.
 *
 * A second server on a Unix socket, not routes on the public one. nginx forwards every /api/*
 * target to that one, so "the caller is 127.0.0.1" holds for every browser request and would
 * protect nothing. This socket is reachable only by whoever can open the file: this process's own
 * user (0600). Being able to open it is being able to sign in as anybody, exactly like being able
 * to read ./data/secret, so it never goes on a volume shared with something that is not trusted.
 *
 * The sessions are the server's own (makeSession), so signing out everywhere, disabling and
 * deleting a profile end them the way they end any other. They last a minute: the gateway asks
 * again for every request, and a session that outlived the Home Assistant sign-in behind it would
 * only be a liability. They are the cookie kind, which is never renewed into a long one.
 *
 * There is no peer address on a Unix socket, so the audit log records none for these.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { privateDir, socketDir } from './admin-socket.js';

const HA_USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const HANDLE = /^[A-Za-z0-9_-]{1,64}$/;
export const SESSION_MS = 60000;

/** Whether Home Assistant mode is on. Everything below, and coach/notes.js, asks this first. */
export const homeAssistantOn = (env = process.env) => /^(1|true|yes|on)$/i.test(env.HOME_ASSISTANT || '');

/** The address the public server binds: HOST in Home Assistant mode (the add-on's gateway stands
 *  in front of it on 127.0.0.1), else every interface, as always. Some shells export HOST, so it
 *  is not read without the flag. */
export const bindHost = (env = process.env) => (homeAssistantOn(env) && env.HOST) || undefined;

/** Where the socket goes: HA_INTERNAL_SOCKET, else next to the admin socket (0700, admin-socket.js). */
export const haSocketPath = (env = process.env) => env.HA_INTERNAL_SOCKET || path.join(socketDir(env), 'home-assistant.sock');

/** The socket's routes. `d` is what they borrow from server.js. */
export function homeAssistantRoutes(d) {
  const shown = u => ({ id: u.id, name: u.name, admin: d.isAdmin(u), disabled: !!u.disabled });
  const session = u => d.makeSession(u, 'c', null, SESSION_MS);
  return {
    // Find or create the profile of one Home Assistant user. Invites are not asked for: the owner
    // of the Home Assistant already chose who has an account there. The name is used only when the
    // profile is made (a rename in openGym wins after that) and need not be unique: names have to
    // be only among profiles with a password, and this one has nothing to set one with.
    'POST /internal/ha-session': async (req, res) => {
      const body = await d.readBody(req);
      const ha = body.ha_user_id;
      // Also what stops a missing id from matching the first profile that has no `ha` at all.
      if (typeof ha !== 'string' || !HA_USER_ID.test(ha)) return d.json(res, 400, { error: 'invalid ha_user_id' });
      // No await from here to saveDb(): somebody's first page load sends several requests at once,
      // and every one of them has to find the single profile the first of them made.
      const users = d.users();
      let user = users.find(u => u.ha === ha);
      const created = !user;
      if (!user) {
        const name = d.text(body.name).trim().slice(0, 40) || 'Home Assistant user';
        user = { id: crypto.randomBytes(12).toString('base64url'), name, created: new Date().toISOString(), ha };
        d.claimFirstAdmin(req, user);
        users.push(user);
        // Not on disk means not made: kept in memory, the next request would find it and sign them
        // in to a profile that a restart loses.
        try { d.saveDb(); } catch (e) { users.splice(users.indexOf(user), 1); throw e; }
        d.audit(req, 'auth.register.ok', { user, msg: 'ha-ingress' });
      }
      // A disabled profile stays disabled and gets no session: an admin's lock is not the
      // gateway's to lift.
      d.json(res, 200, { user: shown(user), created, token: user.disabled ? null : session(user) });
    },
    // A session for a profile that already exists, for the integration to read and write as it.
    'POST /internal/session': async (req, res) => {
      const body = await d.readBody(req);
      const user = typeof body.uid === 'string' ? d.users().find(u => u.id === body.uid) : null;
      if (!user || user.disabled) return d.json(res, 404, { error: 'unknown profile' });
      d.json(res, 200, { token: session(user) });
    },
    // From memory rather than db.json, so a sign-out, disable or delete counts the moment it
    // happens. `live` is what the admin dashboard shows by default: whether the profile is training
    // now and since when. Never the routine, the exercise or the sets.
    'GET /internal/users': async (req, res) => {
      d.json(res, 200, { users: d.users().map(u => {
        const live = d.livePresence(u.id);
        return { ...shown(u), ha: u.ha || null, live: live ? { startedAt: live.startedAt } : null };
      }) });
    },
    // Which profile a Coach request is for, when the gateway is the Coach's provider. The payload
    // names a profile only by its handle (coach/handle.js), never by the uid. Exactly one enabled
    // profile with that handle, or 404: nothing is guessed.
    'POST /internal/coach-profile': async (req, res) => {
      const { handle } = await d.readBody(req);
      if (typeof handle !== 'string' || !HANDLE.test(handle)) return d.json(res, 400, { error: 'invalid handle' });
      const hits = d.users().filter(u => !u.disabled && d.handleFor(u.id) === handle);
      if (hits.length !== 1) return d.json(res, 404, { error: 'unknown profile' });
      d.json(res, 200, { uid: hits[0].id });
    }
  };
}

/** Whether a server still answers on this socket, or only its file is left. */
const answers = file => new Promise((resolve, reject) => {
  const conn = net.connect(file);
  conn.on('connect', () => { conn.destroy(); resolve(true); });
  conn.on('error', e => (e.code === 'ECONNREFUSED' || e.code === 'ENOENT' ? resolve(false) : reject(e)));
});

/**
 * Starts the listener, or resolves with null when Home Assistant mode is off. Call it before the public
 * server listens, so that by the time that one is up (its boot line, /api/health) this one is too.
 * Throws when the socket cannot go where it was asked to: with the mode on, a server without it
 * would sign nobody in, and saying so at boot beats a sidebar that stays empty.
 */
export async function startHomeAssistant({ env = process.env, log = console, ...deps }) {
  if (!homeAssistantOn(env)) return null;
  if (process.platform === 'win32') { log.error('home assistant: needs a Unix socket, not started on Windows'); return null; }
  const routes = homeAssistantRoutes(deps);
  const server = http.createServer(async (req, res) => {
    const key = req.method + ' ' + req.url.split('?')[0];
    if (!Object.hasOwn(routes, key)) return deps.json(res, 404, { error: 'not found' });
    // The same answers as the public server's catch-all: a body the caller got wrong gets its
    // status and message, anything else is logged and is a bare 500.
    try { await routes[key](req, res); }
    catch (e) {
      if (e?.clientGone || res.headersSent) return;
      if (e instanceof deps.HttpError) return deps.json(res, e.status, { error: e.message });
      log.error(key, e);
      deps.json(res, 500, { error: 'server error' });
    }
  });
  const file = haSocketPath(env);
  if (!env.HA_INTERNAL_SOCKET) privateDir(path.dirname(file));
  // A killed process leaves its socket behind, and listen() refuses a path that exists. Only a
  // socket nobody answers on is removed: a second server started by mistake must not cut the
  // gateway off from the first, and anything else there is not ours to delete.
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSocket()) {
    if (await answers(file)) throw new Error(`home assistant: another server is already listening on ${file}`);
    fs.rmSync(file, { force: true });
  }
  // Resolved once it is bound, so a path that cannot be used stops the boot here.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    const old = process.umask(0o177);
    try { server.listen(file, () => { server.off('error', reject); resolve(); }); }
    finally { process.umask(old); }
  });
  fs.chmodSync(file, 0o600);
  log.log(`home assistant: listening on ${file}`);
  return server;
}

/* /api/integrations: the app's Settings → Integrations page talks to these. Handed the session
 * helpers by server.js, like trainers/routes.js, so this module holds no closure over db or SECRET.
 * Every route needs a signed-in profile and only ever sees that profile's connections; ids are
 * looked up in the caller's own file, so another profile's id is simply "no such connection".
 * Documented in api/openapi.yaml (tag Integrations). */

export function integrationRoutes({ json, readBody, readSession, hub, audit = () => {}, origin = 'http://localhost:8080', refuse = () => null }) {
  // OAuth (Strava): the browser goes to the provider and comes back here; both answers are
  // redirects, the second back to Settings → Integrations with how it went in the query.
  // `origin` is the app's own address, BASE_PATH included (server.js WEB_APP): the browser comes
  // back through nginx, which forwards only <prefix>/api/. The app routes by the hash, so the page
  // and its query go after the #, where its router reads them.
  const base = String(origin).replace(/\/+$/, '');
  const callbackUrl = base + '/api/integrations/oauth/callback';
  const back = (res, q) => { res.writeHead(302, { Location: base + '/#/settings/integrations?' + new URLSearchParams(q).toString(), 'Cache-Control': 'no-store' }); res.end(); };
  // A refusal the hub throws ({ status, code, message }) is the caller's to read, never a 500.
  const guard = fn => async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    try { await fn(req, res, user); }
    catch (e) {
      if (!e?.status) throw e;
      json(res, e.status, { error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}) },
        e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : undefined);
    }
  };
  const idOf = body => (typeof body?.id === 'string' ? body.id.slice(0, 40) : null);
  // The age policy (server.js youngProfile): 13 to 15 connects nothing new and widens nothing that
  // exists. Pausing, Strava's strength uploads off, a test, a retry and disconnecting stay open.
  const narrows = body => Object.keys(body || {}).every(k => k === 'id' || (k === 'paused' && body.paused === true) || (k === 'strength' && body.strength === false));

  return {
    'GET /api/integrations': guard(async (req, res, user) => {
      json(res, 200, hub.describe(user.id));
    }),

    'POST /api/integrations/connect': guard(async (req, res, user) => {
      const no = refuse(user); if (no) return json(res, 403, no);
      const body = await readBody(req);
      const provider = typeof body.provider === 'string' ? body.provider.slice(0, 40) : '';
      const out = hub.connect(user.id, provider, body);
      audit(req, 'integration.connect', { user, msg: `${provider}: ${out.connection.label}` });
      json(res, 200, out);
    }),

    'POST /api/integrations/update': guard(async (req, res, user) => {
      const body = await readBody(req);
      const no = narrows(body) ? null : refuse(user); if (no) return json(res, 403, no);
      json(res, 200, hub.update(user.id, idOf(body), body));
    }),

    'POST /api/integrations/disconnect': guard(async (req, res, user) => {
      const body = await readBody(req);
      const gone = hub.disconnect(user.id, idOf(body));
      audit(req, 'integration.disconnect', { user, msg: `${gone.provider}: ${gone.label}` });
      json(res, 200, { ok: true });
    }),

    'POST /api/integrations/test': guard(async (req, res, user) => {
      const body = await readBody(req);
      json(res, 200, await hub.test(user.id, idOf(body), typeof body.type === 'string' ? body.type : null));
    }),

    'POST /api/integrations/retry': guard(async (req, res, user) => {
      const body = await readBody(req);
      json(res, 200, await hub.retry(user.id, idOf(body)));
    }),

    // The Extension Lab's food diary searching the profile's own NutriTrace foods. Read only.
    'GET /api/integrations/nutritrace/foods': guard(async (req, res, user) => {
      const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
      json(res, 200, await hub.query(user.id, 'nutritrace', 'foods', { q }));
    }),
    'GET /api/integrations/oauth/start': async (req, res) => {
      const user = readSession(req);
      const provider = (new URL(req.url, 'http://x').searchParams.get('provider') || '').slice(0, 40);
      if (!user) return back(res, { intg: provider, error: 'signin' });
      if (refuse(user)) return back(res, { intg: provider, error: 'age' });
      try {
        const to = hub.oauthStart(user.id, provider, callbackUrl);
        res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end();
      } catch (e) {
        if (!e?.status) throw e;
        back(res, { intg: provider, error: e.code || 'error' });
      }
    },

    // Strava sends the person back with ?state&code&scope (or ?error). The state names the profile;
    // a browser that sent its cookie has to be signed in as that one.
    'GET /api/integrations/oauth/callback': async (req, res) => {
      const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const user = readSession(req);
      try {
        const out = await hub.oauthFinish(q, user?.id || null, refuse);
        audit(req, 'integration.connect', { user: user || { id: out.uid }, msg: `${out.connection.provider}: ${out.connection.label}` });
        back(res, { intg: out.connection.provider, connected: '1' });
      } catch (e) {
        if (!e?.status) throw e;
        back(res, { intg: 'strava', error: e.code || 'error' });
      }
    },

    'GET /api/integrations/log': guard(async (req, res, user) => {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      json(res, 200, hub.log(user.id, id ? id.slice(0, 40) : null));
    }),
  };
}

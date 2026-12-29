/* HTTP surface for the Coach — user routes and admin routes.
 *
 * Written as a factory taking server.js's own helpers rather than importing them: the helpers
 * are closures over the db and the session secret, and passing them in keeps this module free
 * of a cycle (and trivially testable against fakes).
 */
import { candidatesFor, discoverLocal } from './core/local-discovery.js';
import crypto from 'node:crypto';
import * as cfgStore from './config.js';
import * as jobs from './jobs.js';
import { computeCohort } from './cohort.js';
import { adapterFor } from './adapters/index.js';
import * as chatgptPlan from './chatgpt-plan.js';
import { disconnectSession, PROVIDER as CHATGPT } from './adapters/chatgpt.js';
import { canDropPrivileges, privilegeRefusal } from './adapters/spawn.js';
import { DATA_CATEGORIES } from './core/payload.js';
import { validateBaseUrl, validateHeaders, baseUrlFor } from './core/providers.js';
import { refreshModelsCatalog } from './models-catalog.js';
import { filterToolCallModels, catalogModelOutput } from './core/context-window.js';
import * as sessionStore from './sessions.js';

// Job failures the user sees, in the app's own voice. The raw provider detail never reaches
// them — it goes to the admin card, which is where someone can act on it (FR-47).
const USER_ERROR = {
  off: 'the Coach is not set up on this instance',
  busy: 'the Coach is already thinking about your training',
  cap: 'the Coach is taking a rest day, try again tomorrow',
  consent: 'the Coach needs your go-ahead first',
  // Verbatim, because it tells the user the one thing that resolves it and names who resolves
  // it. A vaguer message here turns into a support question for the person running the box.
  shared: cfgStore.SHARED_ACCOUNT_REFUSAL,
  unprivileged: 'the Coach is switched off on this instance for safety reasons'
};
const hostOf = url => { try { return url ? new URL(url).host : null; } catch { return null; } };
const HTTP_FOR = { off: 503, busy: 409, cap: 429, consent: 403, shared: 409, unprivileged: 503 };

// The one Sign in with ChatGPT in flight (admin only, ten-minute window: chatgpt-plan.js).
let chatgptPending = null;
export function coachRoutes({ json, readBody, readSession, requireAdmin }) {
  /** Every user route starts the same way: signed in, feature on, feature reachable. The class
   *  goes beside the words, as enqueue's refusal sends it: the app shows its own translated line
   *  for the class, and these English words only where it has none. */
  const guard = (req, res) => {
    const user = readSession(req);
    if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
    if (!cfgStore.isEnabled() || !cfgStore.isConnected()) { json(res, 503, { error: USER_ERROR.off, code: 'off' }); return null; }
    return user;
  };
  const failEnqueue = (res, e) => {
    if (e instanceof jobs.CoachError) return json(res, HTTP_FOR[e.code] || 400, { error: USER_ERROR[e.code] || e.message, code: e.code });
    throw e;
  };

  return {
    /* ------------------------------ user ------------------------------ */

    // What the consent screen has to disclose, straight from the module that builds payloads,
    // so the screen cannot drift from what actually leaves (FR-09). Signed in only: the screen
    // that reads it sits behind a session anyway, and on an invite-only instance which provider
    // this box is wired to is nobody's business who has not been let in.
    'GET /api/coach/disclosure': async (req, res) => {
      if (!readSession(req)) return json(res, 401, { error: 'not signed in' });
      const cfg = cfgStore.load();
      json(res, 200, {
        provider: cfg.provider,
        providerLabel: cfgStore.providerMeta(cfg).label,
        // Where an HTTPS provider's requests go, host only: the app asks once per provider and
        // host before anything is sent there, and a compatible endpoint is only nameable by it.
        // Never the path, and the base URL cannot carry credentials (validateBaseUrl).
        host: hostOf(baseUrlFor(cfg.provider, cfg)),
        categories: DATA_CATEGORIES,
        version: 1
      });
    },

    'GET /api/coach/status': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      // The chat composer's maxLength rides on this poll rather than a one-off fetch, so an
      // admin raising or lowering the limit reaches an open chat within one poll cycle.
      json(res, 200, { ...jobs.status(user.id), maxMessageLen: cfgStore.load().maxMessageLen });
    },

    'POST /api/coach/plan': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      try {
        // The admin's configured length is the real limit; jobs.enqueue is where it is actually
        // enforced (it is the one place that already loads config for every job). This slice is
        // only a sanity ceiling so an oversized string is not carried further than it has to be.
        const job = jobs.enqueue(user.id, {
          kind: 'create',
          intake: body.intake || null,
          lang: body.lang,
          refine: body.refine ? String(body.refine).slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING) : null
        });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    'POST /api/coach/review': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      try {
        const job = jobs.enqueue(user.id, {
          kind: 'review',
          lang: body.lang,
          note: body.note ? String(body.note).slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING) : null,
          vitals: body.vitals && typeof body.vitals === 'object' && !Array.isArray(body.vitals) ? body.vitals : null
        });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    // One workout, read closely. Nothing to apply — the card is kept in the user's log.
    'POST /api/coach/debrief': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      try {
        const job = jobs.enqueue(user.id, { kind: 'debrief', lang: body.lang, workoutId: body.workoutId ? String(body.workoutId).slice(0, 40) : null });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    // A question in the chat. Answered in words; nothing to apply. The running session rides
    // along when there is one, since the server never holds it.
    'POST /api/coach/ask': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return json(res, 400, { error: 'a question is required', code: 'invalid' });
      try {
        const job = jobs.enqueue(user.id, {
          kind: 'ask',
          lang: body.lang,
          note: text.slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING),
          today: body.today && typeof body.today === 'object' && !Array.isArray(body.today) ? body.today : null,
          vitals: body.vitals && typeof body.vitals === 'object' && !Array.isArray(body.vitals) ? body.vitals : null,
          routines: Array.isArray(body.routines) ? body.routines.slice(0, 8) : null
        });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    // "Ask the Coach" on an exercise mid-workout (the `adapt` job): up to six changes to the
    // unfinished part of the session, ticked on the phone and applied there. The running session
    // rides along, as with a question; the server never holds it.
    'POST /api/coach/adapt': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const today = body.today && typeof body.today === 'object' && !Array.isArray(body.today) ? body.today : null;
      const entry = Number.isInteger(body.entry) ? body.entry : -1;
      if (!today || !Array.isArray(today.entries) || entry < 0 || entry >= today.entries.length) {
        return json(res, 400, { error: 'a running workout and one of its exercises are required', code: 'invalid' });
      }
      try {
        const job = jobs.enqueue(user.id, {
          kind: 'adapt',
          lang: body.lang,
          note: typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING) : null,
          today,
          focus: { entry, reason: typeof body.reason === 'string' ? body.reason.slice(0, 16) : 'other' },
          activeId: typeof body.activeId === 'string' ? body.activeId.slice(0, 64) : null
        });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    /* How this profile sits against everyone else on the instance who opted in: medians only,
       at least three people, and nothing for a profile that does not share itself. */
    'GET /api/coach/cohort': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      if (!cfgStore.load().community) return json(res, 200, { ok: false, enabled: false });
      json(res, 200, computeCohort(user.id));
    },
    'POST /api/coach/cohort/share': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      json(res, 200, { ok: true, sharing: jobs.setShare(user.id, !!body.share) });
    },

    'POST /api/coach/pending/resolve': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      json(res, 200, jobs.resolvePending(user.id, {
        id: typeof body.id === 'string' ? body.id : null,
        accepted: Array.isArray(body.accepted) ? body.accepted : [],
        rejected: Array.isArray(body.rejected) ? body.rejected : [],
        dismissed: !!body.dismissed
      }));
    },

    // Consent withdrawn, or the profile turned the Coach off: drop everything held server-side
    // for them at once, without waiting for a sync to carry the news (D5).
    'POST /api/coach/forget': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      jobs.clearUser(user.id);
      json(res, 200, { ok: true });
    },

    /* The Coach sessions: the server owns the conversation (session JSONL files); the client
       is a UI that reads them and posts turns through the existing /api/coach/ask. */
    'GET /api/agent/sessions': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      // A 1.4.7 profile with chat history but no session yet: import it on first touch.
      try { sessionStore.importCoachChat(user.id, jobs.readState(user.id)?.coach?.chat); } catch { /* optional */ }
      const archived = /[?&]archived=1\b/.test(String(req.url || ''));
      json(res, 200, { sessions: sessionStore.list(user.id, { archived }) });
    },

    'POST /api/agent/sessions': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const kind = typeof body.kind === 'string' && body.kind ? body.kind.slice(0, 32) : 'coach';
      // Only the Coach session exists today, and it is a singleton: posting again returns the
      // one there is instead of adding files cleanup would have to exempt.
      if (kind !== 'coach') return json(res, 400, { error: 'only the Coach session kind is supported', code: 'invalid' });
      // First touch may be this POST rather than the list: import the 1.4.7 chat before the
      // session is created, or it would never be carried over.
      try { sessionStore.importCoachChat(user.id, jobs.readState(user.id)?.coach?.chat); } catch { /* optional */ }
      const existing = sessionStore.list(user.id).find(s => s.kind === 'coach');
      if (existing) return json(res, 200, { session: { id: existing.id, kind: 'coach' } });
      const id = sessionStore.create(user.id, { kind });
      json(res, 201, { session: { id, kind } });
    },

    // A UI-only chat line (applied, dismissed, reverted, error, intake, …): not model-visible,
    // so it is a ui_message row and the loop never reads it. The client posts these after the
    // local action it describes (applying a proposal, dismissing one).
    'POST /api/agent/sessions/{id}/messages': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const s = sessionStore.readSession(user.id, req.sessionId);
      if (!s || !s.meta) return json(res, 404, { error: 'no such session' });
      const kind = typeof body.kind === 'string' && body.kind ? body.kind.slice(0, 32) : 'text';
      const role = body.role === 'user' ? 'user' : 'coach';
      const text = typeof body.text === 'string' ? body.text.slice(0, 4000) : '';
      // Every interaction is a turn of its own (§8.6): the UI line carries its turn id too.
      const payload = { id: 'ui_' + crypto.randomBytes(8).toString('hex'), turn_id: 'ui-' + crypto.randomBytes(6).toString('hex'), role, kind, text, at: Date.now() };
      if (body.ref != null) payload.ref = body.ref;
      if (Array.isArray(body.actions) && body.actions.length) payload.actions = body.actions.slice(0, 6);
      if (Array.isArray(body.sources) && body.sources.length) payload.sources = body.sources.slice(0, 8);
      sessionStore.append(user.id, req.sessionId, [{ type: 'ui_message', payload }]);
      // Every write runs the lazy cleanup (archive / TTL / trim); a no-op when nothing is due.
      try { sessionStore.cleanup(user.id); } catch { /* never fails the append */ }
      json(res, 200, { ok: true, id: payload.id });
    },

    // A turn in an existing session: the general entry. Today it is an `ask` (the coach chat
    // question); the question text and the running workout ride along exactly as /api/coach/ask.
    'POST /api/agent/sessions/{id}/turns': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const s = sessionStore.readSession(user.id, req.sessionId);
      if (!s || !s.meta) return json(res, 404, { error: 'no such session' });
      if (s.meta.kind !== 'coach') return json(res, 400, { error: 'only the Coach session takes turns', code: 'invalid' });
      try {
        if (body.kind === 'adapt') {
          // The same body as POST /api/coach/adapt: the running workout and one exercise in it.
          const today = body.today && typeof body.today === 'object' && !Array.isArray(body.today) ? body.today : null;
          const entry = Number.isInteger(body.entry) ? body.entry : -1;
          if (!today || !Array.isArray(today.entries) || entry < 0 || entry >= today.entries.length) {
            return json(res, 400, { error: 'a running workout and one of its exercises are required', code: 'invalid' });
          }
          const job = jobs.enqueue(user.id, {
            kind: 'adapt', sessionId: req.sessionId, lang: body.lang,
            note: typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING) : null,
            today,
            focus: { entry, reason: typeof body.reason === 'string' ? body.reason.slice(0, 16) : 'other' },
            activeId: typeof body.activeId === 'string' ? body.activeId.slice(0, 64) : null
          });
          return json(res, 202, { job });
        }
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return json(res, 400, { error: 'a question is required', code: 'invalid' });
        const job = jobs.enqueue(user.id, {
          kind: 'ask',
          sessionId: req.sessionId,
          lang: body.lang,
          note: text.slice(0, cfgStore.MAX_MESSAGE_LEN_CEILING),
          today: body.today && typeof body.today === 'object' && !Array.isArray(body.today) ? body.today : null,
          vitals: body.vitals && typeof body.vitals === 'object' && !Array.isArray(body.vitals) ? body.vitals : null,
          routines: Array.isArray(body.routines) ? body.routines.slice(0, 8) : null
        });
        json(res, 202, { job });
      } catch (e) { failEnqueue(res, e); }
    },

    'GET /api/agent/sessions/{id}': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const sid = req.sessionId;
      const s = sessionStore.readSession(user.id, sid);
      if (!s || !s.meta) return json(res, 404, { error: 'no such session' });
      json(res, 200, {
        session: { id: sid, kind: s.meta.kind || null, title: s.title, createdAt: s.meta.created_at || null },
        messages: sessionStore.uiHistory(user.id, sid)
      });
    },

    'PATCH /api/agent/sessions/{id}': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      const body = await readBody(req);
      const s = sessionStore.readSession(user.id, req.sessionId);
      if (!s || !s.meta) return json(res, 404, { error: 'no such session' });
      sessionStore.appendTitle(user.id, req.sessionId, String(body.title || '').slice(0, 120));
      try { sessionStore.cleanup(user.id); } catch { /* never fails the append */ }
      json(res, 200, { ok: true });
    },

    'DELETE /api/agent/sessions/{id}': async (req, res) => {
      const user = guard(req, res); if (!user) return;
      // A job in flight holds ordinals of this file and would keep writing its turn into nothing:
      // refuse until it ends instead of deleting the file underneath it.
      if (jobs.sessionBusy(user.id, req.sessionId)) return json(res, 409, { error: 'a Coach job is running for this session', code: 'busy' });
      sessionStore.remove(user.id, req.sessionId);
      json(res, 200, { ok: true });
    },

    /* ------------------------------ admin ------------------------------ */

    'GET /api/admin/coach': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const cfg = cfgStore.load();
      const adapter = adapterFor(cfg.provider);
      // For the runtime-backed providers this asks "is the runtime there"; for an HTTPS one it
      // lists the models with the stored key, which is the round trip the card wants anyway.
      // Asking a runtime whether it is there means running it (`codex --version`), so the check
      // answers to the same privilege gate as a job and the test run: without the drop it is not
      // run, and the card reports the runtime unavailable with the reason.
      const cred = adapter?.spawns === false ? cfgStore.credentialFor(cfgStore.boundUidFor(cfg)) : undefined;
      const refusal = privilegeRefusal(adapter);
      const check = !adapter ? { ok: false, error: 'unknown provider' }
        : refusal ? { ok: false, error: refusal }
        : await adapter.check(cfg, cfgStore.jobEnv(process.env.TMPDIR || '/tmp', cred?.ok ? cred : undefined));
      const log = cfg.log || [];
      const today = new Date().toISOString().slice(0, 10);
      json(res, 200, {
        disabledByEnv: cfgStore.COACH_DISABLED,
        enabled: !!cfg.enabled,
        provider: cfg.provider,
        providers: Object.entries(cfgStore.PROVIDERS).map(([id, p]) => ({
          id, label: p.label, runtime: p.runtime,
          setupToken: !!p.setupToken, deviceLogin: !!p.deviceLogin, apiKey: !!p.apiKeyEnv,
          http: !!p.http, baseUrl: !!p.baseUrl, keyOptional: !!p.keyOptional, keyPlaceholder: p.keyPlaceholder || null,
          defaultModel: p.defaultModel || null,
          keyUrl: p.keyUrl || null, signIn: p.signIn || null, web: !!p.web, oauth: !!p.oauthEnv && !p.setupToken,
          // Which providers already hold a key — so switching chips is visibly not a reset.
          connected: !!(cfgStore.authFor(cfg, id) && cfgStore.authFor(cfg, id).data)
        })),
        model: cfgStore.modelFor(cfg),
        models: cfg.models,
        baseUrl: cfgStore.providerMeta(cfg).http ? baseUrlFor(cfg.provider, cfg) : null,
        // Extra static headers this endpoint is called with (compatible endpoints only).
        // Values, not just names: the admin wrote them and needs to see them to edit them.
        // Plaintext next to baseUrl — routing aids, not credentials (the key stays encrypted).
        headers: cfgStore.providerMeta(cfg).http ? (cfgStore.optionsFor(cfg).headers || null) : null,
        // A provider that holds the ask/adapt tool loop must not offer a model the models.dev
        // catalog knows cannot call tools (OpenRouter serves both kinds); other providers keep
        // their whole list, since nothing here sends them tools.
        knownModels: adapter && adapter.supportsTools && check.models
          ? filterToolCallModels(cfg.provider, check.models, baseUrlFor(cfg.provider, cfg))
          : (check.models || null),
        caps: cfg.caps,
        maxMessageLen: cfg.maxMessageLen,
        maxOutputTokens: cfg.maxOutputTokens,
        // The chosen model's own output limit from models.dev (or null): the admin card shows it
        // as the hint for what "auto" (0) and the ceiling mean.
        modelOutputTokens: catalogModelOutput(cfg.provider, cfgStore.modelFor(cfg), baseUrlFor(cfg.provider, cfg)) || null,
        community: !!cfg.community,
        web: !!cfg.web, routinesUrl: cfg.routinesUrl || null,
        runtime: { ok: !!check.ok, version: check.version || null, error: check.error || null, needsKey: !!check.needsKey },
        authMode: cfg.authMode,
        boundUid: cfgStore.boundUidFor(cfg),
        /* Whether a credential is filed, and whose — never the credential. `unreadable` is its
           own state rather than "not connected" because it has a specific cause and a specific
           fix: ./data was restored without its `secret`, so the blob is intact and undecryptable,
           and connecting again is the way out. */
        auth: (() => {
          const meta = cfgStore.providerMeta(cfg);
          const rec = cfgStore.authFor(cfg);
          if (!meta.oauthEnv && !meta.apiKeyEnv) return { state: 'not-required' };
          if (!rec || !rec.data) return { state: meta.keyOptional ? 'optional' : 'none' };
          if (!cfgStore.decrypt(rec.data)) return { state: 'unreadable' };
          return { state: 'connected', type: rec.type || null, account: rec.account || null, connectedAt: rec.connectedAt || null };
        })(),
        // Whether the privilege drop can actually be performed. Surfaced because the control
        // now fails closed: if this reads false, no job runs, and the admin needs to know that
        // from the card rather than from a user reporting that nothing happens. An HTTPS
        // provider has no process to drop, and the card must not show a red banner for it.
        unprivileged: adapter?.spawns === false
          ? { ok: true, dropped: false, why: 'this provider runs no child process' }
          : canDropPrivileges(),
        // Counts and outcomes only — never intake answers, payloads or proposals (FR-12/A4).
        // The same counter the instance cap reads, so the card and the cap cannot disagree.
        jobsToday: cfg.daily?.date === today ? cfg.daily.count : 0,
        lastSuccess: cfgStore.lastSuccess(),
        lastError: cfgStore.lastError(),
        recent: log.slice(-20).reverse().map(e => ({ at: e.at, kind: e.kind, trigger: e.trigger, outcome: e.outcome, errorClass: e.errorClass, ms: e.ms }))
      });
    },

    'POST /api/admin/coach/config': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const patch = {};
      if (body.enabled !== undefined) patch.enabled = !!body.enabled;
      const current = cfgStore.load();
      if (body.provider !== undefined) {
        if (!cfgStore.PROVIDERS[body.provider]) return json(res, 400, { error: 'unknown provider' });
        // Credentials, model and endpoint are all keyed by provider — switching never drops them.
        patch.provider = body.provider;
      }
      const target = patch.provider || current.provider;
      if (body.model !== undefined) {
        patch.models = { ...current.models };
        if (body.model) patch.models[target] = String(body.model).slice(0, 80); else delete patch.models[target];
      }
      if (body.baseUrl !== undefined) {
        if (!cfgStore.PROVIDERS[target].baseUrl) return json(res, 400, { error: `${target} has a fixed endpoint` });
        const v = validateBaseUrl(body.baseUrl);
        if (!v.ok) return json(res, 400, { error: v.error });
        // An empty value passes the validator on purpose: for a provider with a default it means
        // "back to the default". A provider with none (compatible) would be saved pointing at ''
        // and baseUrlFor() would hand the adapter nothing to call. The phone's CoachSetup refuses
        // the same case; the admin route has to as well or the hole just moves.
        if (!v.value && !cfgStore.PROVIDERS[target].defaultBase) return json(res, 400, { error: `${target} has no default endpoint, enter one` });
        patch.providerOptions = { ...current.providerOptions, [target]: { ...(current.providerOptions[target] || {}), baseUrl: v.value } };
      }
      if (body.headers !== undefined) {
        if (!cfgStore.PROVIDERS[target].baseUrl) return json(res, 400, { error: `${target} has a fixed endpoint` });
        const h = validateHeaders(body.headers);
        if (!h.ok) return json(res, 400, { error: h.error });
        // Build on the patch, not on current: a body carrying baseUrl AND headers must keep both.
        const next = { ...((patch.providerOptions && patch.providerOptions[target]) || current.providerOptions[target] || {}) };
        if (h.value) next.headers = h.value; else delete next.headers;
        patch.providerOptions = { ...current.providerOptions, ...(patch.providerOptions || {}), [target]: next };
      }
      if (body.community !== undefined) patch.community = !!body.community;
      if (body.web !== undefined) patch.web = !!body.web;
      // The routines library's index (docs/ROUTINES_LIBRARY.md): an https address, 'off', or '' for the default.
      if (body.routinesUrl !== undefined) {
        const v = String(body.routinesUrl || '').trim();
        if (v && v !== 'off' && !/^https:\/\/[^\s]{3,300}$/.test(v)) return json(res, 400, { error: 'the routines index needs an https:// address, or "off"' });
        patch.routinesUrl = v || null;
      }
      if (body.caps) {
        patch.caps = {
          perProfileDaily: Math.max(0, Math.min(200, +body.caps.perProfileDaily || 0)),
          instanceDaily: Math.max(0, Math.min(5000, +body.caps.instanceDaily || 0))
        };
      }
      if (body.maxMessageLen !== undefined) {
        patch.maxMessageLen = Math.max(
          cfgStore.MAX_MESSAGE_LEN_FLOOR,
          Math.min(cfgStore.MAX_MESSAGE_LEN_CEILING, +body.maxMessageLen || current.maxMessageLen)
        );
      }
      if (body.maxOutputTokens !== undefined) {
        // 0 = auto: the model's own output limit from models.dev (capped at 32k), the adapter's
        // 16k when the model is unknown. Anything else is clamped to [floor, ceiling].
        const wanted = +body.maxOutputTokens;
        patch.maxOutputTokens = wanted === 0 ? 0 : Math.max(
          cfgStore.MAX_OUTPUT_TOKENS_FLOOR,
          Math.min(cfgStore.MAX_OUTPUT_TOKENS_CEILING, wanted || current.maxOutputTokens)
        );
      }
      const hostOf = cfg => { try { return new URL(baseUrlFor(target, cfg) || '').host; } catch { return ''; } };
      const before = hostOf(current);
      const saved = cfgStore.save(patch);
      // Picking a provider in the admin card is the one moment the models.dev catalog is
      // (re)fetched: a deliberate, rare action, and exactly when a fresh window list is worth
      // having. It runs in the background, so saving never waits on the download; the copy on
      // disk keeps serving until it lands. Other patches (model, caps, toggle) do not refetch.
      if (patch.provider !== undefined && patch.provider !== current.provider) {
        refreshModelsCatalog().catch(() => {});
      }
      // The stored key is never read back, and it should not leave by another door either: sent
      // to a new host it is handed to whoever runs that host on the next model list or job. A
      // different host for the same provider means the key is entered again.
      if (patch.providerOptions && before && hostOf(saved) !== before && saved.auth?.[target]) {
        cfgStore.saveAuth(target, null);
        console.log('coach: stored key for', target, 'cleared, endpoint host changed');
      }
      json(res, 200, { ok: true });
    },

    'POST /api/admin/coach/test': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const r = await jobs.testRun();
      json(res, 200, r);
    },

    /* The models the configured endpoint serves, so the card can offer a list rather than a
       text field that goes stale with every model release. HTTPS providers only. */
    'POST /api/admin/coach/models': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const cfg = cfgStore.load();
      const adapter = adapterFor(cfg.provider);
      if (!adapter || typeof adapter.models !== 'function') return json(res, 200, { ok: false, error: 'this provider does not list models', models: [] });
      const cred = cfgStore.credentialFor(cfgStore.boundUidFor(cfg));
      const env = cfgStore.jobEnv(process.env.TMPDIR || '/tmp', cred.ok ? cred : undefined);
      const r = await adapter.models(cfg, env);
      if (r && r.ok && adapter.supportsTools && Array.isArray(r.models)) {
        return json(res, 200, { ...r, models: filterToolCallModels(cfg.provider, r.models, baseUrlFor(cfg.provider, cfg)) });
      }
      json(res, 200, r);
    },

    /* Ollama, LM Studio or llama.cpp next to the api (same compose project, the Docker host, this
       machine), found by asking a fixed list of addresses for their models. Admin only, and the
       list never comes from the request, so it cannot be aimed anywhere else. */
    'POST /api/admin/coach/discover': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const hosts = ['ollama', 'lmstudio', 'llama', 'host.docker.internal', '172.17.0.1', 'localhost'];
      json(res, 200, { ok: true, found: await discoverLocal(candidatesFor(hosts)) });
    },

    /* Connect the instance credential. Deferred while the fixture was the only provider — it
       has none, so there was nothing to connect. The real providers give it something to hold,
       which is the condition this route was waiting on.

       The token is accepted once and never read back: it is encrypted here and leaves again
       only as an environment variable on a job's child process. `type` has to match a variable
       the configured provider actually declares, so a Codex key cannot be filed under Claude
       and then silently go nowhere at job time. */
    'POST /api/admin/coach/connect': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const cfg = cfgStore.load();
      // A key may be filed for a provider that is not the active one, so the chips can be
      // prepared ahead of switching; by default it is the active provider's.
      const provider = body.provider !== undefined ? String(body.provider) : cfg.provider;
      if (!cfgStore.PROVIDERS[provider]) return json(res, 400, { error: 'unknown provider' });
      const meta = cfgStore.PROVIDERS[provider];
      const type = String(body.type || '');
      const envVar = (type === 'cli-token' || type === 'oauth') ? meta.oauthEnv
        : type === 'apikey' ? meta.apiKeyEnv : null;
      if (!envVar) {
        return json(res, 400, { error: `${provider} does not take a credential of type "${type}"` });
      }
      const token = String(body.token || '').trim();
      if (!token) return json(res, 400, { error: 'no token supplied' });
      cfgStore.saveAuth(provider, {
        type, account: String(body.account || '').slice(0, 120), data: cfgStore.encrypt({ token }), connectedAt: new Date().toISOString()
      });
      json(res, 200, { ok: true });
    },

    /* Sign in with ChatGPT for plan usage (chatgpt-plan.js, preview, COACH_CHATGPT_PLAN=on). Start
       hands back the address to open in the admin's own browser; that browser ends on a loopback
       page that does not load, and Finish takes the address it shows. The verifier never leaves
       this server. 404 without the switch, like a route that is not there. */
    'POST /api/admin/coach/chatgpt/start': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      if (!chatgptPlan.on() || !cfgStore.PROVIDERS[CHATGPT]) return json(res, 404, { error: 'not found' });
      const cfg = cfgStore.load();
      let hostId = cfg.chatgptHost;
      if (!hostId) { hostId = chatgptPlan.newHostId(); cfgStore.save({ chatgptHost: hostId }); }
      const rec = cfgStore.authFor(cfg, CHATGPT);
      const prev = rec && rec.data ? cfgStore.decrypt(rec.data) : null;
      const s = chatgptPlan.startSignIn({ hostId, clientId: cfg.chatgptClient || prev?.clientId || null, idTokenHint: prev?.idToken || null });
      chatgptPending = s.pending;
      json(res, 200, { url: s.url, redirect: chatgptPlan.REDIRECT_URI });
    },
    'POST /api/admin/coach/chatgpt/finish': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      if (!chatgptPlan.on() || !cfgStore.PROVIDERS[CHATGPT]) return json(res, 404, { error: 'not found' });
      const body = await readBody(req);
      const cb = chatgptPlan.parseCallback(body.callback, chatgptPending);
      if (!cb.ok) return json(res, 400, { error: cb.error });
      const pending = chatgptPending;
      chatgptPending = null;
      const ex = await chatgptPlan.exchangeCode(fetch, pending, cb.code, cb.clientId).catch(e => ({ ok: false, error: 'could not reach auth.openai.com: ' + e.message }));
      if (!ex.ok) return json(res, 502, { error: ex.error });
      let jwks = null;
      try { jwks = await (await fetch(chatgptPlan.JWKS_URL)).json(); } catch { /* checked below */ }
      const idt = chatgptPlan.verifyIdToken(ex.tokens.id_token, jwks, { audience: cb.clientId, nonce: pending.nonce });
      if (!idt.ok) return json(res, 502, { error: idt.error });
      if (!chatgptPlan.planGranted(ex.tokens.scope)) return json(res, 400, { error: 'signed in, but ChatGPT plan use was not allowed; sign in again and allow it' });
      cfgStore.save({ chatgptClient: cb.clientId });
      cfgStore.saveAuth(CHATGPT, {
        type: 'oauth', account: String(idt.claims.email || '').slice(0, 120),
        data: cfgStore.encrypt(chatgptPlan.credentialOf(ex.tokens, { clientId: cb.clientId, hostId: pending.hostId, claims: idt.claims })),
        connectedAt: new Date().toISOString()
      });
      json(res, 200, { ok: true, account: idt.claims.email || null, usage: chatgptPlan.USAGE_URL });
    },

    'POST /api/admin/coach/disconnect': async (req, res) => {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const provider = body.provider !== undefined ? String(body.provider) : cfgStore.load().provider;
      if (!cfgStore.PROVIDERS[provider]) return json(res, 400, { error: 'unknown provider' });
      // Clear the local ChatGPT session before remote revocation can overlap a new sign-in.
      if (provider === CHATGPT) await disconnectSession(fetch);
      else cfgStore.saveAuth(provider, null);
      json(res, 200, { ok: true });
    },

    /* Still absent: `authMode`, and with it the per-profile credential routes. Instance mode is
       the whole of what these two routes serve, and per-profile needs its own connect/clear pair
       against saveProfileAuth/clearProfileAuth — a switch with nothing on the other side is worse
       than no switch, so it waits for the PR that builds that side. */

    /* Whose account this profile is about to spend. Its own route because both the Coach screen
       and the admin card must state it, and neither should be inferring it from settings. */
    'GET /api/coach/account': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      json(res, 200, cfgStore.accountFor(user.id));
    }
  };
}

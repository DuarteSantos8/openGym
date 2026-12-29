/* The models.dev catalog of model context windows, fetched when the admin picks a provider and
 * cached on disk.
 *
 * Model windows change every time a provider ships a model, and hard-coding them goes stale
 * the same week. opencode reads them from models.dev; here the catalog is what
 * `core/context-window.js` reads when neither the provider's own model list (Gemini's
 * inputTokenLimit, OpenRouter's context_length) nor a static family entry knows the model.
 *
 * There is no TTL and no timer. A refresh happens exactly when the admin switches the Coach's
 * provider in the admin card (a rare, deliberate moment, when a fresh catalog is worth having):
 * `POST /api/admin/coach/config` with a new provider runs it in the background, without making
 * the save wait on the download. The copy on disk is read at boot (synchronously, so the first
 * job already sees it) and stays until the next switch, so an instance with no internet keeps
 * using the last copy it had. With no copy at all the static table and the conservative
 * default take over.
 *
 * Failure is always silent and non-fatal. May be switched off with COACH_MODELS_URL=off, or
 * pointed elsewhere (a mirror, a LAN copy) with COACH_MODELS_URL=<url>.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setModelCatalog } from './core/context-window.js';

export const DEFAULT_URL = 'https://models.dev/api.json';
export const FETCH_TIMEOUT_MS = 30000;

const dataDir = () => process.env.DATA_DIR || '/data';
export const cacheFile = () => path.join(dataDir(), 'models-dev.json');

/** The catalog URL, or null when switched off (COACH_MODELS_URL=off / empty). */
export function modelsUrl() {
  const raw = process.env.COACH_MODELS_URL;
  if (raw === undefined) return DEFAULT_URL;
  const v = String(raw).trim();
  if (!v || /^(off|0|false|no)$/i.test(v)) return null;
  return v;
}

/**
 * models.dev's answer, narrowed to what the Coach needs: per provider and model, the window
 * (limit.context, or input + output when a provider gives only those), the input / output
 * ceilings when present, and whether the model takes part in native tool calling (`tool_call`,
 * which the admin model picker uses to hide a model ask/adapt could only fail on). Entries with
 * no usable window (embeddings, image models) are dropped unless they carry a `tool_call`
 * verdict, because the picker still wants that verdict for them.
 */
export function compactCatalog(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [pid, p] of Object.entries(raw)) {
    if (!p || typeof p !== 'object' || !p.models || typeof p.models !== 'object') continue;
    const models = {};
    for (const [mid, m] of Object.entries(p.models)) {
      if (!m || typeof m !== 'object') continue;
      const lim = m.limit && typeof m.limit === 'object' ? m.limit : null;
      const input = lim ? Number(lim.input) : 0;
      const output = lim ? Number(lim.output) : 0;
      const context = lim ? Number(lim.context) || ((input > 0 ? input : 0) + (output > 0 ? output : 0)) : 0;
      const hasWindow = context > 0;
      const toolCall = typeof m.tool_call === 'boolean' ? m.tool_call : null;
      // No window and no verdict says nothing about the model (an embedding, an image model):
      // drop it. A `tool_call` verdict is kept even with no window, so the picker can still hide
      // a model that cannot call tools; the window lookup requires context > 0 and ignores it.
      if (!hasWindow && toolCall === null) continue;
      models[mid] = {
        context: hasWindow ? context : 0,
        ...(input > 0 ? { input } : {}),
        ...(output > 0 ? { output } : {}),
        ...(toolCall !== null ? { toolCall } : {})
      };
    }
    if (Object.keys(models).length) out[pid] = models;
  }
  return out;
}

/** Every provider's declared API base (lower-cased, no trailing slash) → models.dev provider id.
 *  A custom endpoint (openai or compatible pointed at OpenCode Go, say) is not matched by name,
 *  but its base URL is the provider's own, so its window/output/tool_call limits still apply. */
export function compactApis(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [pid, p] of Object.entries(raw)) {
    if (!p || typeof p !== 'object' || typeof p.api !== 'string' || !p.api.trim()) continue;
    const key = p.api.trim().toLowerCase().replace(/\/+$/, '');
    if (key) out[key] = pid;
  }
  return out;
}

/** Read the on-disk copy (if any) into context-window's in-memory catalog. */
export function loadCachedCatalog() {
  // `COACH_MODELS_URL=off` is the operator's switch for the whole catalog, not just refreshes:
  // an old disk copy must not keep taking precedence over the built-in limits after it is set.
  if (!modelsUrl()) { setModelCatalog({}); return null; }
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.providers || typeof raw.providers !== 'object') return null;
    setModelCatalog(raw.providers, raw.apis && typeof raw.apis === 'object' ? raw.apis : {});
    return { fetchedAt: Number(raw.fetchedAt) || 0, providers: Object.keys(raw.providers).length };
  } catch { return null; }
}

let lastError = null;

/**
 * Fetch the catalog now, replace the cached copy and the in-memory one. Never throws; a failed
 * fetch keeps the old copy in place and returns { ok:false, error }.
 *
 * @param {object} opts { fetch?, now?, log? } — all injectable for tests.
 */
export async function refreshModelsCatalog({ fetch: fetchImpl = globalThis.fetch, now = Date.now(), log = null } = {}) {
  const url = modelsUrl();
  if (!url) return { ok: false, skipped: true };
  try {
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(FETCH_TIMEOUT_MS) : undefined
    });
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no response'}`);
    const raw = await res.json();
    const providers = compactCatalog(raw);
    if (!Object.keys(providers).length) throw new Error('the catalog held no models');
    const apis = compactApis(raw);
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: now, providers, apis }));
    fs.renameSync(tmp, file);
    setModelCatalog(providers, apis);
    lastError = null;
    return { ok: true, fetchedAt: now, providers: Object.keys(providers).length };
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (log && msg !== lastError) { lastError = msg; log.log(`coach models catalog: could not refresh from ${url}: ${msg}`); }
    return { ok: false, error: msg };
  }
}

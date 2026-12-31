/* Read-only health data from an outside source. The default source knows nothing, so a server
 * without HEALTH_SOURCE behaves exactly as before. Concrete adapters normalize their response
 * before it crosses this interface; callers never need to know a provider's schema.
 *
 *   source.status(memberId) -> 'not-linked' | 'ok' | 'error'
 *   source.getHeartRateSamples(memberId, { from, to }) -> null | {  // from/to are epoch ms
 *     source, samples: [[timestampMs, bpm]], coverage
 *   }
 */

export const nullSource = Object.freeze({
  id: 'none',
  status: () => 'not-linked',
  getHeartRateSamples: async () => null,
});

const BPM_MIN = 25;
const BPM_MAX = 250;
const MAX_WINDOW_MS = 8 * 60 * 60_000;
const MAX_PAGES = 100;
const PAGE_TIMEOUT_MS = 5000;
const READ_TIMEOUT_MS = 15_000;
const MAX_RECORDS = 10_000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;

// Count decoded bytes as they arrive. Content-Length can be missing or
// describe compressed data. Leaving the loop early cancels the stream.
async function readPage(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_PAGE_BYTES) throw new RangeError('Health page too large');
    chunks.push(chunk);
  }
  const page = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  if (!Array.isArray(page?.data)) throw new TypeError('Invalid health page');
  return page;
}

const httpsBase = value => {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return '';
  }
};

const gapsOf = samples => {
  const gaps = [];
  for (let i = 1; i < samples.length; i++) gaps.push(samples[i][0] - samples[i - 1][0]);
  return gaps.sort((a, b) => a - b);
};

/** Open Wearables' raw heart-rate time series, reduced to the one shape openGym consumes. */
export function openWearablesSource({
  url, tokenFor = () => null, userFor = () => null, fetchImpl = globalThis.fetch,
  timeoutFor = ms => AbortSignal.timeout(ms), now = () => performance.now(),
} = {}) {
  const base = httpsBase(url);
  const errors = new Set();
  const linked = memberId => base && tokenFor(memberId) && userFor(memberId);
  return {
    id: 'openwearables',
    status: memberId => !linked(memberId) ? 'not-linked' : errors.has(memberId) ? 'error' : 'ok',
    async getHeartRateSamples(memberId, { from, to } = {}) {
      const token = linked(memberId) ? tokenFor(memberId) : null;
      const externalUser = token ? userFor(memberId) : null;
      if (!token || !externalUser) return null;
      const start = Number(from), end = Number(to);
      if (!(start > 0) || !(end > start) || end - start > MAX_WINDOW_MS ||
          !Number.isFinite(new Date(end).getTime())) return null;
      const endpoint = new URL(`${base}/api/v1/users/${encodeURIComponent(externalUser)}/timeseries`);
      endpoint.searchParams.set('start_time', new Date(start).toISOString());
      endpoint.searchParams.set('end_time', new Date(end).toISOString());
      endpoint.searchParams.set('types', 'heart_rate');
      endpoint.searchParams.set('resolution', 'raw');
      // Open Wearables' timeseries endpoint accepts up to 1000 raw samples per page.
      endpoint.searchParams.set('limit', '1000');
      try {
        const deadline = now() + READ_TIMEOUT_MS;
        const records = [];
        let cursor = null, truncated = false;
        for (let page = 0; page < MAX_PAGES; page++) {
          // Many individually fast pages still share one deadline, including body reads.
          const remainingMs = Math.ceil(deadline - now());
          if (remainingMs <= 0) throw new Error('Health read timed out');
          const pageUrl = new URL(endpoint);
          if (cursor) pageUrl.searchParams.set('cursor', cursor);
          const response = await fetchImpl(pageUrl, {
            headers: { 'X-Open-Wearables-API-Key': token, Accept: 'application/json' },
            redirect: 'error',
            signal: timeoutFor(Math.min(PAGE_TIMEOUT_MS, remainingMs)),
          });
          if (!response.ok) {
            await response.body?.cancel();
            errors.add(memberId);
            return null;
          }
          const body = await readPage(response);
          if (now() >= deadline) throw new Error('Health read timed out');
          const data = body.data;
          const remaining = MAX_RECORDS - records.length;
          if (data.length > remaining) truncated = true;
          records.push(...data.slice(0, remaining));
          cursor = body?.pagination?.next_cursor || null;
          if (!cursor) break;
          if (records.length >= MAX_RECORDS || page === MAX_PAGES - 1) { truncated = true; break; }
        }
        const rows = [];
        for (const record of records) {
          if (record?.type !== 'heart_rate' || record?.unit !== 'bpm') continue;
          const at = Date.parse(record.timestamp), bpm = Math.round(Number(record.value));
          if (!(at >= start && at <= end) || !(bpm >= BPM_MIN && bpm <= BPM_MAX)) continue;
          const provider = typeof record.source === 'object' ? record.source?.provider : record.source;
          rows.push({ at, bpm, provider: typeof provider === 'string' ? provider : null });
        }
        rows.sort((a, b) => a.at - b.at);
        const unique = rows.filter((row, i) => !i || row.at !== rows[i - 1].at);
        const samples = unique.map(row => [row.at, row.bpm]);
        const gaps = gapsOf(samples);
        const mid = Math.floor(gaps.length / 2);
        const medianGapMs = gaps.length === 0 ? null
          : gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
        errors.delete(memberId);
        return {
          source: 'openwearables',
          samples,
          coverage: {
            requestedFrom: start,
            requestedTo: end,
            observedFrom: samples[0]?.[0] ?? null,
            observedTo: samples.at(-1)?.[0] ?? null,
            count: samples.length,
            medianGapMs,
            maxGapMs: gaps.length ? gaps.at(-1) : null,
            providers: [...new Set(unique.map(row => row.provider).filter(Boolean))].sort(),
            truncated,
          },
        };
      } catch {
        errors.add(memberId);
        return null;
      }
    },
  };
}

/** The source this server uses. Unknown and incomplete configurations stay off. */
export function healthSourceFrom(env = process.env, deps = {}) {
  if (env.HEALTH_SOURCE === 'openwearables' && httpsBase(env.HEALTH_URL)) {
    return openWearablesSource({ url: env.HEALTH_URL, ...deps });
  }
  return nullSource;
}

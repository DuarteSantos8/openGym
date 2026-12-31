import test from 'node:test';
import assert from 'node:assert/strict';
import { nullSource, healthSourceFrom, openWearablesSource } from '../sources/health.js';

test('health source: absent or incomplete configuration changes nothing', async () => {
  assert.equal(nullSource.status('u_lea'), 'not-linked');
  assert.equal(await nullSource.getHeartRateSamples('u_lea', { from: 1000, to: 2000 }), null);
  assert.equal(healthSourceFrom({}), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables' }), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'unknown', HEALTH_URL: 'https://health.test' }), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'file:///etc' }), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'https://user:pass@health.test' }), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'https://health.test?token=secret' }), nullSource);
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'https://health.test/#fragment' }), nullSource);
});

test('health source: configured OpenWearables selects its adapter', () => {
  const source = healthSourceFrom(
    { HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'https://wearables.test/' },
    { tokenFor: () => 'token', userFor: () => 'external-user', fetchImpl: async () => ({ ok: false }) },
  );
  assert.equal(source.id, 'openwearables');
  assert.equal(source.status('u_lea'), 'ok');
});

test('OpenWearables source returns bounded canonical heart-rate samples with coverage', async () => {
  const from = Date.parse('2026-12-21T10:00:00Z');
  const to = Date.parse('2026-12-21T10:10:00Z');
  const asked = [];
  const source = openWearablesSource({
    url: 'https://wearables.test/',
    tokenFor: memberId => memberId === 'u_lea' ? 'ow-secret' : null,
    userFor: memberId => memberId === 'u_lea' ? 'external user' : null,
    fetchImpl: async (url, init) => {
      asked.push({ url: String(url), headers: init.headers });
      return Response.json({
        data: [
          { timestamp: '2026-12-21T10:00:20Z', type: 'heart_rate', value: 120.4, unit: 'bpm', source: { provider: 'suunto' } },
          { timestamp: '2026-12-21T10:00:10Z', type: 'heart_rate', value: 110, unit: 'bpm', source: { provider: 'suunto' } },
          { timestamp: '2026-12-21T10:00:20Z', type: 'heart_rate', value: 121, unit: 'bpm', source: { provider: 'suunto' } },
          { timestamp: '2026-12-21T10:00:30Z', type: 'heart_rate', value: 999, unit: 'bpm' },
          { timestamp: '2026-12-21T09:59:59Z', type: 'heart_rate', value: 90, unit: 'bpm' },
          { timestamp: '2026-12-21T10:00:40Z', type: 'weight', value: 80, unit: 'kg' },
        ],
        pagination: { next_cursor: null },
      });
    },
  });

  assert.equal(source.status('u_unknown'), 'not-linked');
  assert.equal(source.status('u_lea'), 'ok');
  assert.deepEqual(await source.getHeartRateSamples('u_unknown', { from, to }), null);
  assert.deepEqual(await source.getHeartRateSamples('u_lea', { from, to }), {
    source: 'openwearables',
    samples: [[from + 10_000, 110], [from + 20_000, 120]],
    coverage: {
      requestedFrom: from,
      requestedTo: to,
      observedFrom: from + 10_000,
      observedTo: from + 20_000,
      count: 2,
      medianGapMs: 10_000,
      maxGapMs: 10_000,
      providers: ['suunto'],
      truncated: false,
    },
  });
  assert.equal(asked.length, 1);
  const request = new URL(asked[0].url);
  assert.equal(request.origin + request.pathname, 'https://wearables.test/api/v1/users/external%20user/timeseries');
  assert.equal(request.searchParams.get('start_time'), '2026-12-21T10:00:00.000Z');
  assert.equal(request.searchParams.get('end_time'), '2026-12-21T10:10:00.000Z');
  assert.equal(request.searchParams.get('types'), 'heart_rate');
  assert.equal(request.searchParams.get('resolution'), 'raw');
  assert.equal(asked[0].headers['X-Open-Wearables-API-Key'], 'ow-secret');
});

test('OpenWearables source follows bounded cursor pages and refuses oversized windows', async () => {
  const from = Date.parse('2026-12-21T10:00:00Z');
  const calls = [];
  const source = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    fetchImpl: async url => {
      const u = new URL(url);
      calls.push(u);
      const cursor = u.searchParams.get('cursor');
      return cursor
        ? Response.json({ data: [{ timestamp: '2026-12-21T10:00:20Z', type: 'heart_rate', value: 130, unit: 'bpm', source: 'withings' }], pagination: {} })
        : Response.json({ data: [{ timestamp: '2026-12-21T10:00:10Z', type: 'heart_rate', value: 120, unit: 'bpm', source: 'suunto' }], pagination: { next_cursor: 'page-2' } });
    },
  });

  const result = await source.getHeartRateSamples('u', { from, to: from + 60_000 });
  assert.deepEqual(result.samples, [[from + 10_000, 120], [from + 20_000, 130]]);
  assert.deepEqual(result.coverage.providers, ['suunto', 'withings']);
  assert.equal(result.coverage.truncated, false);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(url => url.searchParams.get('limit')), ['1000', '1000']);
  assert.equal(calls[1].searchParams.get('cursor'), 'page-2');

  assert.equal(await source.getHeartRateSamples('u', { from, to: from + 8 * 60 * 60_000 + 1 }), null);
  assert.equal(calls.length, 2);
});

test('OpenWearables source fails closed and reports a transient source error', async () => {
  const from = Date.parse('2026-12-21T10:00:00Z');
  let fail = true;
  const source = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    fetchImpl: async () => fail
      ? { ok: false, status: 503 }
      : Response.json({ data: [], pagination: {} }),
  });

  assert.equal(source.status('u'), 'ok');
  assert.equal(await source.getHeartRateSamples('u', { from, to: from + 60_000 }), null);
  assert.equal(source.status('u'), 'error');
  fail = false;
  assert.deepEqual((await source.getHeartRateSamples('u', { from, to: from + 60_000 })).samples, []);
  assert.equal(source.status('u'), 'ok');
});

test('OpenWearables source enforces its record and page ceilings and marks both truncated', async () => {
  const from = Date.parse('2026-12-21T10:00:00Z');
  const records = Array.from({ length: 10_001 }, (_, i) => ({
    timestamp: new Date(from + i).toISOString(), type: 'heart_rate', value: 100, unit: 'bpm', source: 'suunto',
  }));
  const recordSource = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    fetchImpl: async () => Response.json({ data: records, pagination: {} }),
  });
  const capped = await recordSource.getHeartRateSamples('u', { from, to: from + 60_000 });
  assert.equal(capped.samples.length, 10_000);
  assert.equal(capped.coverage.truncated, true);

  let pages = 0;
  const pageSource = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    fetchImpl: async () => {
      pages++;
      return Response.json({ data: [], pagination: { next_cursor: `page-${pages + 1}` } });
    },
  });
  const pageCapped = await pageSource.getHeartRateSamples('u', { from, to: from + 60_000 });
  assert.equal(pages, 100);
  assert.equal(pageCapped.coverage.truncated, true);
});

test('OpenWearables source applies a five-second timeout signal to every request', async () => {
  const from = Date.parse('2026-12-21T10:00:00Z');
  const timeouts = [];
  const requests = [];
  const signal = new AbortController().signal;
  const source = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    timeoutFor: ms => { timeouts.push(ms); return signal; },
    fetchImpl: async (_url, init) => {
      requests.push(init);
      return Response.json({ data: [], pagination: {} });
    },
  });
  const result = await source.getHeartRateSamples('u', { from, to: from + 60_000 });
  assert.deepEqual(result.samples, []);
  assert.deepEqual(timeouts, [5000]);
  assert.equal(requests[0].signal, signal);
  assert.equal(requests[0].redirect, 'error');
});

test('the last page gets only the remaining read budget and a late page fails the read', async () => {
  let elapsed = 0;
  const timeouts = [];
  const source = openWearablesSource({
    url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user',
    now: () => elapsed,
    timeoutFor: ms => { timeouts.push(ms); return new AbortController().signal; },
    fetchImpl: async () => {
      elapsed += 4500;
      return Response.json({ data: [], pagination: { next_cursor: 'more' } });
    },
  });
  assert.equal(await source.getHeartRateSamples('u', { from: 1000, to: 60_000 }), null);
  assert.deepEqual(timeouts, [5000, 5000, 5000, 1500]);
  assert.equal(source.status('u'), 'error');
});

const sourceWith = fetchImpl => openWearablesSource({
  url: 'https://wearables.test', tokenFor: () => 'token', userFor: () => 'ow-user', fetchImpl,
});
const windowMs = { from: 1000, to: 60_000 };

test('only HTTPS bases and representable dates can start a request', async () => {
  assert.equal(healthSourceFrom({ HEALTH_SOURCE: 'openwearables', HEALTH_URL: 'http://example.test' }), nullSource);
  let calls = 0;
  const source = sourceWith(async () => { calls++; return Response.json({ data: [] }); });
  const from = 8_640_000_000_000_001;
  assert.equal(await source.getHeartRateSamples('u', { from, to: from + 1 }), null);
  assert.equal(await source.getHeartRateSamples('u', { from: from - 2, to: from + 1 }), null);
  assert.equal(calls, 0);
});

test('malformed provider pages fail and a valid empty result clears the error', async () => {
  const bodies = [{}, null, { data: {} }, { data: [] }];
  const source = sourceWith(async () => Response.json(bodies.shift()));
  for (let i = 0; i < 3; i++) {
    assert.equal(await source.getHeartRateSamples('u', windowMs), null);
    assert.equal(source.status('u'), 'error');
  }
  assert.deepEqual((await source.getHeartRateSamples('u', windowMs)).samples, []);
  assert.equal(source.status('u'), 'ok');
});

test('stops streaming oversized pages before parsing, even without a content length', async () => {
  let cancelled = false, chunks = 0;
  const source = sourceWith(async () => new Response(new ReadableStream({
    pull(controller) {
      if (++chunks > 8) controller.close();
      else controller.enqueue(new Uint8Array(512 * 1024));
    },
    cancel() { cancelled = true; },
  })));
  assert.equal(await source.getHeartRateSamples('u', windowMs), null);
  assert.equal(source.status('u'), 'error');
  assert.equal(cancelled, true);
});

test('median averages the middle pair of gaps', async () => {
  const source = sourceWith(async () => Response.json({
    data: [1000, 11000, 41000].map(at => ({
      type: 'heart_rate', timestamp: new Date(at).toISOString(), unit: 'bpm', value: 100,
    })),
  }));
  assert.equal((await source.getHeartRateSamples('u', windowMs)).coverage.medianGapMs, 20000);
});

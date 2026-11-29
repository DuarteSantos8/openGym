// docs/api/endpoints.json and FRONTEND-INTEGRATION-CONTRACT.md are the hand-kept inventory the
// frontend works from. Where openapi.yaml pins an answer exactly, the inventory must say the same:
// the health check stopped reporting the number of accounts, and the inventory still promised it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('the inventory gives /api/health the shape openapi.yaml pins', () => {
  const spec = read('api/openapi.yaml');
  const health = spec.slice(spec.indexOf('\n  /api/health:'), spec.indexOf('\n  /api/', spec.indexOf('\n  /api/health:') + 1));
  assert.match(health, /example: \{ ok: true, writable: true \}/, 'openapi.yaml still pins {ok, writable}');

  const entry = JSON.parse(read('docs/api/endpoints.json')).endpoints
    .find(e => e.method === 'GET' && e.path === '/api/health');
  assert.equal(entry.response, '200 {ok:true, writable:true}');

  const contract = read('docs/api/FRONTEND-INTEGRATION-CONTRACT.md');
  const section = contract.slice(contract.indexOf('#### `GET /api/health`'), contract.indexOf('#### `GET /api/addons/food`'));
  assert.match(section, /- Response: 200 \{ok:true, writable:true\}/);
  assert.doesNotMatch(section, /users/);
});

// Line references drift with every edit above them; these two kinds can be checked exactly.
test('every openapi_line and server.js source in the inventory points at its operation', () => {
  const spec = read('api/openapi.yaml').split('\n');
  const server = read('api/server.js').split('\n');
  const contract = read('docs/api/FRONTEND-INTEGRATION-CONTRACT.md');
  const stale = [];
  for (const e of JSON.parse(read('docs/api/endpoints.json')).endpoints) {
    const op = `${e.method} ${e.path}`;
    if (e.in_openapi) {
      const at = spec.indexOf(`  ${e.path}:`);
      const method = spec.findIndex((l, i) => i > at && l === `    ${e.method.toLowerCase()}:`);
      if (at < 0 || method < 0 || e.openapi_line !== method + 1) stale.push(`${op}: openapi_line ${e.openapi_line}, operation at ${method + 1}`);
    }
    const src = /^api\/server\.js:(\d+)$/.exec(e.source || '');
    // The handler itself (`'OP': async (req, res) =>` or `'OP': namedHandler,`), not the throttle
    // and budget maps that name the same route with a string or null.
    const key = `'${op}':`;
    const declared = server.flatMap((l, i) => {
      const t = l.trim();
      return t.startsWith(key) && /^(async \(|(?!null,)[a-z]\w*,$)/.test(t.slice(key.length).trim()) ? [i + 1] : [];
    });
    if (src && declared.length !== 1) stale.push(`${op}: ${declared.length} handlers declared in api/server.js`);
    if (src && declared.length === 1 && Number(src[1]) !== declared[0]) stale.push(`${op}: source line ${src[1]}, declared at ${declared[0]}`);
    // The contract's section for the route repeats both references.
    const head = contract.indexOf(`#### \`${op}\``);
    if (head >= 0) {
      const line = contract.slice(head, contract.indexOf('\n- Auth', head));
      if (e.source && !line.includes(`\`${e.source}\``)) stale.push(`${op}: contract source differs from endpoints.json`);
      if (e.in_openapi && !line.includes(`api/openapi.yaml:${e.openapi_line}\``)) stale.push(`${op}: contract spec line differs from endpoints.json`);
    }
  }
  assert.deepEqual(stale, []);
});

// The trusted-proxy modes and how to run them are in docs/next/CLOUD-SERVER.md.
test('the inventory describes every TRUST_PROXY mode the server accepts', () => {
  const contract = read('docs/api/FRONTEND-INTEGRATION-CONTRACT.md');
  for (const mode of ['TRUST_PROXY=1', 'TRUST_PROXY=cloudflare', 'TRUST_PROXY_SECRET']) {
    assert.ok(contract.includes(mode), `the throttle section mentions ${mode}`);
  }
});

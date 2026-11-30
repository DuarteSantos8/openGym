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

// Section 5.1 lists csrfOk's rules in order. Each `api/server.js:N` (or `:N-M`) there must point at
// the code it describes, and every rule csrfOk applies must be in the list: the origin aliases were
// missing, so a reader of the contract thought only ORIGIN itself could write without Sec-Fetch-Site.
test('the CSRF section names every rule csrfOk applies, with current line references', () => {
  const contract = read('docs/api/FRONTEND-INTEGRATION-CONTRACT.md');
  const section = contract.slice(contract.indexOf('### 5.1 CSRF'), contract.indexOf('### 5.2'));
  const server = read('api/server.js').split('\n');
  const line = (re, from = 0) => { const i = server.findIndex((l, n) => n >= from && re.test(l)); assert.ok(i >= 0, String(re)); return i + 1; };
  const fn = line(/^function csrfOk\(req, key\) \{$/);
  const end = line(/^\}$/, fn);
  const dispatch = line(/^ {2}if \(!csrfOk\(req, key\)\) \{$/);
  const expected = {
    csrfOk: `api/server.js:${fn}`,
    dispatcher: `api/server.js:${dispatch}`,
    exempt: `api/server.js:${line(/^const CSRF_EXEMPT = /)}`,
    signIn: `api/server.js:${line(/^const PASSKEY_ROUTES = /)}-${line(/^\]\);$/, line(/^const SIGN_IN_ROUTES = /))}`,
    site: `api/server.js:${line(/const site = req\.headers\['sec-fetch-site'\]/, fn)}-${line(/if \(site\) return/, fn)}`,
    origin: `:${line(/const origin = req\.headers\.origin;/, fn)}-${line(/if \(originsMatch\(origin, ORIGIN\)\) return true;/, fn)}`,
    noOrigin: `:${line(/if \(!origin\) return true;/, fn)}`,
    aliases: `:${line(/if \(PASSKEY_ROUTES\.has\(key\) \|\| SIGN_IN_ROUTES\.has\(key\)\) return false;/, fn)}-${end - 1}`,
    refusal: `api/server.js:${line(/^ {4}if \(\(req\.headers\.authorization/, dispatch)}-${line(/cross-origin request refused', code: 'origin-mismatch'/, dispatch)}`,
  };
  // The heading, the sentence before the list, each numbered rule and the refusal paragraph after it
  // must each carry their own reference, so swapping two references or two rules fails too.
  const rules = section.split(/^(?=\d\. )/m);
  const [head, ...items] = rules;
  const last = items.pop().split(/\n\n/);
  items.push(last[0]);
  const tail = last.slice(1).join('\n\n');
  assert.deepEqual(items.map((r) => r[0]), ['1', '2', '3', '4', '5', '6', '7'], 'seven rules, in order');
  const where = {
    csrfOk: head.split('\n')[0], dispatcher: head, refusal: tail,
    exempt: items[1], signIn: items[2], site: items[3], noOrigin: items[4], origin: items[5], aliases: items[6],
  };
  for (const [what, ref] of Object.entries(expected)) assert.ok(where[what].includes(`${ref}\``), `${what}: cites ${ref}`);
  assert.match(items[1], /CSRF_EXEMPT/);
  assert.match(items[3], /Sec-Fetch-Site/);
  assert.match(items[4], /No `Origin` at all/);
  assert.match(items[5], /equals `ORIGIN`/);
  assert.match(items[6], /ORIGIN_ALIASES/, 'the alias rule is listed');
  assert.match(items[6], /never accepted on the\s+sign-in routes/, 'and its exclusion of the sign-in routes');
});

// /api/health no longer reports the number of accounts (server-health-writable.test.js), so no
// cutover step may check that count there: the data manifest's counts.users is the account check.
test('no cutover or rollback step expects an account count from /api/health', () => {
  const stale = read('docs/deployment/CUTOVER.md').split('\n')
    .flatMap((l, i) => l.split(/(?<=[.;:])\s/).filter((s) => s.includes('/api/health') && /`users`|users count|account count/.test(s) && !/not in the public health answer/.test(s)).map((s) => `${i + 1}: ${s.trim()}`));
  assert.deepEqual(stale, []);
});

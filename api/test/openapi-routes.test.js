/* openapi.yaml says of itself: "Every route the server registers is documented here; if you add
   a route there, add it here too." Sixteen of them were not — the whole AI Coach surface, user
   and admin. Nothing was checking, so this does: the route table is one `'METHOD /path':` key per
   handler in two files, and the spec is one `get:`/`post:` under one path key, both of which can
   be read without a YAML parser (there is none in this package, by design).

   Plus the trap this test was written after: the doc generator renders the tags it knows and
   drops the rest in silence, so ten documented routes rendered nowhere at all. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(API, '..');
const read = f => fs.readFileSync(f, 'utf8');
const spec = read(path.join(API, 'openapi.yaml'));

/** Every `'GET /api/x': async (req, res)` key in the route table. */
const routeKeys = src => [...src.matchAll(/^\s*'(GET|POST|PUT|PATCH|DELETE) (\/(?:api|\.well-known)\/[^']*)':/gm)].map(m => `${m[1]} ${m[2]}`);

/** Every operation under `paths:`, as "METHOD /path". */
function specOperations(yaml) {
  const out = [];
  let inPaths = false, current = null;
  for (const line of yaml.split('\n')) {
    if (/^paths:/.test(line)) { inPaths = true; continue; }
    if (inPaths && /^[a-zA-Z]/.test(line)) inPaths = false;     // the next top-level key ends it
    if (!inPaths) continue;
    const p = /^ {2}(\/[^:]*):/.exec(line);
    if (p) { current = p[1]; continue; }
    const m = /^ {4}(get|post|put|patch|delete):/.exec(line);
    if (m && current) out.push(`${m[1].toUpperCase()} ${current}`);
  }
  return out;
}

test('every route the server registers is in openapi.yaml, and nothing else is', () => {
  const routes = new Set([
    ...routeKeys(read(path.join(API, 'server.js'))),
    ...routeKeys(read(path.join(API, 'library', 'routes.js'))),
    ...routeKeys(read(path.join(API, 'library', 'moderation.js'))),
    ...routeKeys(read(path.join(API, 'coach', 'routes.js'))),
    ...routeKeys(read(path.join(API, 'integrations', 'routes.js'))),
    ...routeKeys(read(path.join(API, 'oidc', 'routes.js'))),
    ...routeKeys(read(path.join(API, 'trainers', 'routes.js'))),
    ...routeKeys(read(path.join(API, 'trainers', 'dashboard-routes.js'))),
    ...routeKeys(read(path.join(API, 'friends', 'routes.js')))
  ]);
  const ops = new Set(specOperations(spec));
  assert.ok(routes.size > 40, `only found ${routes.size} routes — the route table moved`);

  assert.deepEqual([...routes].filter(r => !ops.has(r)).sort(), [], 'undocumented routes — add them to api/openapi.yaml');
  assert.deepEqual([...ops].filter(o => !routes.has(o)).sort(), [], 'documented routes the server does not serve');
  // The Coach surface in particular: this test exists because all sixteen were missing.
  for (const r of ['GET /api/integrations', 'POST /api/integrations/connect', 'GET /api/coach/status', 'POST /api/coach/review', 'GET /api/admin/coach', 'POST /api/admin/coach/connect']) {
    assert.ok(ops.has(r), `${r} is missing from the spec`);
  }
});

test('every tag the spec uses is one the docs generator renders', () => {
  const declared = [...spec.matchAll(/^ {2}- name: (\S+)$/gm)].map(m => m[1]);
  const used = new Set([...spec.matchAll(/^ {6}tags: \[([^\]]+)\]/gm)].flatMap(m => m[1].split(',').map(s => s.trim())));
  for (const tag of used) assert.ok(declared.includes(tag), `tag "${tag}" is used but never declared under tags:`);

  // scripts/build-api-docs.mjs renders one section per entry in its own TAGS map and drops any
  // operation whose first tag is not in it — silently, which is how ten Coach routes went
  // missing from the published page while being perfectly well documented here.
  const docs = read(path.join(ROOT, 'scripts', 'build-api-docs.mjs'));
  const known = [.../const TAGS = \{([\s\S]*?)\n\}/.exec(docs)[1].matchAll(/^\s{2}(\w+):/gm)].map(m => m[1]);
  for (const tag of used) assert.ok(known.includes(tag), `tag "${tag}" renders nowhere — add it to TAGS in scripts/build-api-docs.mjs`);
});

test('every friends operation in openapi.yaml has a unique operationId', () => {
  const seen = new Set();
  let inFriends = false, current = null;
  for (const line of spec.split('\n')) {
    const p = /^ {2}(\/api\/friends[^:]*):/.exec(line);
    if (p) { inFriends = true; current = p[1]; continue; }
    if (/^ {2}\//.test(line) && !/^ {2}\/api\/friends/.test(line)) { inFriends = false; continue; }
    if (!inFriends) continue;
    const op = /^ {6}operationId:\s*(\S+)/.exec(line);
    if (op) {
      assert.ok(!seen.has(op[1]), `duplicate operationId "${op[1]}" under ${current}`);
      seen.add(op[1]);
    }
  }
  assert.equal(seen.size, 21, `expected 21 friends operationIds, found ${seen.size}`);
});

/* The e-mail routes answer with codes a client switches on. /api/register/password answered
   `400 email-invalid` for a while with the spec listing only the password policy under 400. */
test('every error code the e-mail and password signup routes return is in their spec entry', () => {
  const server = read(path.join(API, 'server.js'));
  const handler = key => {
    const start = server.indexOf(`  '${key}': async`);
    assert.ok(start >= 0, key);
    const next = server.slice(start + 1).search(/\n {2}'(GET|POST|PUT|DELETE) \//);
    return server.slice(start, next < 0 ? undefined : start + 1 + next);
  };
  const emailCodes = Object.fromEntries([...server.matchAll(/^\s{2}(\w+): \{ error: '[^']*', code: '([^']+)' \}/gm)].map(m => [m[1], m[2]]));
  const operation = (p, method) => {
    const from = spec.indexOf(`\n  ${p}:\n`);
    assert.ok(from >= 0, p);
    const rest = spec.slice(from + 1);
    const block = rest.slice(0, rest.slice(1).search(/\n {2}\/|\n[a-zA-Z]/) + 1);
    const op = block.slice(block.indexOf(`\n    ${method}:`));
    const end = op.slice(1).search(/\n {4}\w+:/);
    const text = end < 0 ? op : op.slice(0, end + 1);
    // Follow the shared responses it points at.
    const refs = [...text.matchAll(/#\/components\/responses\/(\w+)/g)].map(m => {
      const at = spec.indexOf(`\n    ${m[1]}:\n`);
      const tail = spec.slice(at + 1);
      return tail.slice(0, tail.slice(1).search(/\n {4}\w+:/) + 1);
    });
    return [text, ...refs].join('\n');
  };
  for (const [key, p, method] of [
    ['POST /api/register/password', '/api/register/password', 'post'],
    ['POST /api/account/email', '/api/account/email', 'post']
  ]) {
    const src = handler(key);
    const codes = new Set([
      ...[...src.matchAll(/code: '([^']+)'/g)].map(m => m[1]),
      ...[...src.matchAll(/EMAIL_ERRORS\.(\w+)/g)].map(m => emailCodes[m[1]])
    ]);
    assert.ok(codes.size > 1, key);
    const doc = operation(p, method);
    for (const c of codes) assert.ok(doc.includes(c), `${key} returns "${c}" but its openapi entry never mentions it`);
  }
});

/* #795: the generator kept its own copy of the website's ?v= and fell behind index.html, so
   --check went red on main. It reads index.html now; this keeps it from growing a copy again. */
test('the docs generator takes the website ?v= from index.html, and every page agrees', () => {
  const docs = read(path.join(ROOT, 'scripts', 'build-api-docs.mjs'));
  assert.doesNotMatch(docs, /\?v=\d/, 'build-api-docs.mjs hard-codes a ?v= number, read it from website/index.html');
  const web = path.join(ROOT, 'website');
  const v = /styles\.css\?v=(\d+)/.exec(read(path.join(web, 'index.html')))[1];
  for (const f of fs.readdirSync(web).filter(f => f.endsWith('.html'))) {
    for (const m of read(path.join(web, f)).matchAll(/(?:styles\.css|site\.js)\?v=(\d+)/g)) {
      assert.equal(m[1], v, `website/${f} links ${m[0]}, index.html is on ?v=${v}`);
    }
  }
});

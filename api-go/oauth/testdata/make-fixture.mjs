/* Makes testdata/node-connector.json with the Node implementation, so the Go tests can prove the
 * stored shape (client row, refresh-token hash, token row) is byte-compatible: a connection
 * registered and refreshed by api/oauth.js must open in api-go/oauth.
 *
 *   node api-go/oauth/testdata/make-fixture.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as oauth from '../../../api/oauth.js';
import { createToken } from '../../../api/tokens.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const now = 1_000_000;
const redirect = 'https://claude.ai/api/mcp/auth_callback';
const db = { users: [{ id: 'u1', name: 'Ana', sv: 0 }], apiTokens: [] };

const reg = oauth.registerClient(db, { client_name: 'Claude', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'] }, now);
const pending = new Map(), codes = new Map();
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
const q = new URLSearchParams({ client_id: reg.body.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'fx', scope: 'workouts:view offline_access' });
const a = oauth.startAuthorize(db, q, pending, now, { issuer: 'https://gym.example', resource: 'https://gym.example/mcp' });
const ok = oauth.approve(pending, codes, a.request.id, { scopes: { workouts: 'view', plans: 'apply' }, days: 90 }, (name, scopes, days) => {
  const made = createToken(db, db.users[0], { name, scopes, days });
  return { value: made.token, scopes: made.row.scopes, expiresIn: made.row.exp ? Math.round((made.row.exp - now) / 1000) : null, row: made.row };
}, now);
const code = new URL(ok.redirect).searchParams.get('code');
const tok = oauth.exchange(codes, new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.body.client_id, redirect_uri: redirect }), db, now);

fs.writeFileSync(path.join(here, 'node-connector.json'), JSON.stringify({
  now, verifier, redirect, client_id: reg.body.client_id,
  access_token: tok.body.access_token, refresh_token: tok.body.refresh_token, db,
}, null, 2) + '\n');

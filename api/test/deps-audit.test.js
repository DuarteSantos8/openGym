import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/ci/deps-audit.mjs', import.meta.url));
const severities = ['critical', 'high', 'moderate', 'low', 'info'];
function report(entries = {}) {
  const vulnerabilities = {};
  const counts = Object.fromEntries([...severities, 'total'].map(s => [s, 0]));
  for (const [name, severity] of Object.entries(entries)) {
    vulnerabilities[name] = { severity, via: [{ title: 'Fixture advisory', url: 'https://example.invalid/advisory' }], fixAvailable: false };
    counts[severity]++;
    counts.total++;
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: counts } };
}
const response = (value, status = 0) => ({ stdout: JSON.stringify(value), status });

// Exercise the real command's exit status and report, without network access or an npm install.
// Preloading the child-process stub also covers command failures consistently on every OS.
function runAudit(prod = response(report()), all = prod) {
  const preload = `
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const fixtures = ${JSON.stringify({ prod, all })};
    childProcess.execFileSync = (command, args, options) => {
      const prefix = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'npm.cmd'] : ['npm'];
      const expected = [...prefix, 'audit', '--json'];
      if (args.includes('--omit=dev')) expected.push('--omit=dev');
      if (JSON.stringify([command, ...args]) !== JSON.stringify(expected) || options.cwd !== 'fixture') {
        throw new Error('Unexpected command');
      }
      const r = fixtures[args.includes('--omit=dev') ? 'prod' : 'all'];
      if (r.status || r.signal || r.code) {
        const e = new Error('Fixture npm failure');
        Object.assign(e, r);
        throw e;
      }
      return r.stdout;
    };
    syncBuiltinESMExports();
  `;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`, script, 'fixture'], {
    encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' }, timeout: 10_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  return result;
}

test('a completed dependency audit with no advisories passes', () => {
  const result = runAudit();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No known advisories\./);
});

for (const severity of ['high', 'critical']) test(`a shipped ${severity} advisory blocks the gate`, () => {
  const result = runAudit(response(report({ shipped: severity }), 1));
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, new RegExp(`shipped\\*\\* ${severity} \\(shipped\\)`));
});

test('development advisories remain report-only', () => {
  const result = runAudit(response(report()), response(report({ tooling: 'critical' }), 1));
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /tooling\*\* critical \(dev\)/);
});

test('moderate and lower shipped advisories remain report-only even when npm exits 1', () => {
  const result = runAudit(response(report({ first: 'moderate', second: 'low', third: 'info' }), 1));
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /first\*\* moderate \(shipped\)/);
});

for (const scope of ['prod', 'all']) test(`a registry error in the ${scope} audit fails instead of reporting clean`, () => {
  const broken = response({ error: { code: 'E503', summary: 'Registry unavailable' } }, 1);
  const result = runAudit(scope === 'prod' ? broken : response(report()), scope === 'all' ? broken : response(report()));
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /audit failed/i);
  assert.doesNotMatch(result.stdout, /No known advisories/);
});

for (const [name, broken] of Object.entries({
  'invalid JSON': { stdout: '<html>Registry unavailable</html>', status: 1 },
  'no output': { stdout: '', status: 1 },
  'missing executable': { code: 'ENOENT' },
  'missing report fields': response({}),
  'null report': response(null),
  'invalid vulnerability counts': response({ ...report(), metadata: { vulnerabilities: { ...report().metadata.vulnerabilities, high: '0' } } }),
  'invalid vulnerability shape': response({ ...report(), vulnerabilities: { broken: null } }),
  'unrelated command exit': response(report(), 2),
  'terminated command': { ...response(report()), signal: 'SIGTERM' },
})) test(`${name} cannot pass the dependency gate`, () => {
  const result = runAudit(broken);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /audit failed/i);
  assert.doesNotMatch(result.stdout, /No known advisories/);
});

test('a shipped advisory still blocks when the full audit returns a different registry snapshot', () => {
  const result = runAudit(response(report({ shipped: 'high' }), 1), response(report()));
  assert.equal(result.status, 1, result.stdout);
  assert.doesNotMatch(result.stdout, /No known advisories/);
});

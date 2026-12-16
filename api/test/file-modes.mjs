import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Windows stat does not expose POSIX group/other bits. Observe the actual mode
// supplied to each successful creation and follow the temporary file on rename.
// No filesystem operation is stubbed. Keep checking the resulting bits on POSIX.
export function observeModes(mock, saved = () => {}) {
  const modes = new Map();
  function watch(name, after) {
    const original = fs[name];
    mock.method(fs, name, (...args) => {
      const result = original(...args);
      after(...args);
      return result;
    });
  }
  watch('openSync', (file, flags, mode) => {
    if (flags === 'w') modes.set(file, { created: mode });
  });
  watch('mkdirSync', (dir, options) => modes.set(dir, { created: options?.mode }));
  watch('createWriteStream', (file, options) => modes.set(file, { created: options?.mode }));
  watch('chmodSync', (file, mode) => {
    const request = modes.get(file);
    if (request) request.changed = mode;
  });
  watch('renameSync', (from, to) => {
    if (!modes.has(from)) return;
    modes.set(to, modes.get(from));
    modes.delete(from);
    saved(modes);
  });
  return modes;
}

function check(file, expected, modes) {
  const stat = fs.statSync(file);
  assert.equal(stat.isDirectory(), expected === 0o700);
  if (process.platform !== 'win32') assert.equal(stat.mode & 0o777, expected);
  if (modes) {
    const request = modes.get(file);
    assert.equal(request?.created, expected, 'creation mode for ' + path.basename(file));
    if (request.changed != null) assert.equal(request.changed, expected, 'chmod for ' + path.basename(file));
    fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK);
  }
}

export function privateFileCheck(t) {
  const modes = process.platform === 'win32' ? observeModes(t.mock) : null;
  return file => check(file, 0o600, modes);
}

export const modeProbe = process.platform === 'win32' ? ['--import', './test/record-modes.mjs'] : [];

export function checkServerMode(dir, file, expected) {
  const modes = process.platform === 'win32'
    ? new Map(JSON.parse(fs.readFileSync(path.join(dir, '.test-modes.json'), 'utf8')))
    : null;
  check(file, expected, modes);
}

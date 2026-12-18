import fs from 'node:fs';

// Exercise a real failed write, including under root and on Windows where chmod
// cannot deny writes to a directory. Occupy just the target with an empty folder.
// The caller supplies a path inside its own fresh temporary data directory.
export function blockWrite(dir, target) {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    fs.mkdirSync(target);
    return () => fs.rmdirSync(target);
  }
  fs.chmodSync(dir, 0o500);
  return () => fs.chmodSync(dir, 0o700);
}

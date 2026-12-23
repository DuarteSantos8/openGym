#!/usr/bin/env bash
# Takes a checked, encrypted copy of a running server's data directory. It only reads the server.
#
#   api/scripts/copy-data.sh <service>@ssh.<region>.render.com <new folder>
#
# Run it on your own computer (macOS, Linux or WSL) with ssh, tar, node and gpg. It asks for a
# passphrase for the copy: without it the backup cannot be opened, so keep it in a password manager.
# The new folder gets:
#   data.tgz.gpg   the encrypted backup. Keep this one
#   restored/      the same data, unpacked for restore-check.mjs. Private: delete it after the check
#   *.json         file lists used for the comparison. They hold account ids: delete them too
# Exit 0 only when the unpacked copy equals the server's data byte for byte.
set -euo pipefail
target=${1:?Pass the ssh address of the service}
out=${2:?Pass a new folder for the copy}
data=${DATA_PATH:-/data}
[[ "$data" =~ ^/[A-Za-z0-9_./-]+$ ]] || { echo "DATA_PATH must be a plain absolute path" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
for tool in $([ -n "${COPY_DATA_LOCAL:-}" ] || echo ssh) tar node gpg; do command -v "$tool" >/dev/null || { echo "Missing: $tool" >&2; exit 2; }; done
[ ! -e "$out" ] || { echo "$out already exists. Choose a new folder" >&2; exit 2; }
parent=$(cd "$(dirname "$out")" && pwd)
if git -C "$parent" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "That folder is inside a git repository. Choose one outside, so the data is never committed" >&2; exit 2
fi

# The tests replace ssh with a local shell.
remote() { if [ -n "${COPY_DATA_LOCAL:-}" ]; then sh -c "$1"; else ssh -T -o ConnectTimeout=20 "$target" "$1"; fi; }
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
manifest() { remote "node --input-type=module - $data" < "$here/data-manifest.mjs"; }

if [ -n "${PASSPHRASE_FILE:-}" ]; then pass=$(cat "$PASSPHRASE_FILE")
else
  read -rsp 'New passphrase for the backup: ' pass; echo >&2
  read -rsp 'The same again: ' again; echo >&2
  [ "$pass" = "$again" ] || { echo "The two did not match" >&2; exit 2; }
fi
[ "${#pass}" -ge 12 ] || { echo "Use at least 12 characters" >&2; exit 2; }
crypt() { gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<< "$pass"; }

umask 077
mkdir "$out"; out=$(cd "$out" && pwd)
remote "test -f $data/db.json" || { echo "Could not read $data on the server. Nothing was copied" >&2; exit 2; }

same=
for try in 1 2 3; do
  manifest > "$out/before.json"
  remote "tar -C $data -czf - ." | crypt --symmetric --cipher-algo AES256 -o "$out/data.tgz.gpg"
  manifest > "$out/after.json"
  if node "$here/data-manifest.mjs" --compare "$out/before.json" "$out/after.json" >/dev/null; then same=1; break; fi
  echo "Someone saved during copy $try. Trying again" >&2
done
[ -n "$same" ] || { echo "The data kept changing. Try again at a quiet time" >&2; exit 1; }

# From the encrypted file, not from the stream: this is the copy a real recovery would use.
mkdir "$out/restored"
crypt --decrypt "$out/data.tgz.gpg" | tar -C "$out/restored" -xzf -
node "$here/data-manifest.mjs" "$out/restored" > "$out/restored.json"
node "$here/data-manifest.mjs" --compare "$out/before.json" "$out/restored.json" >/dev/null ||
  { echo "FAIL: the unpacked copy differs from the server" >&2; exit 1; }

echo "PASS: the unpacked copy equals the server's data"
echo "Taken: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "SHA-256 of data.tgz.gpg: $(sum "$out/data.tgz.gpg")"
node -e 'console.log("Counts:", JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).counts))' "$out/restored.json"

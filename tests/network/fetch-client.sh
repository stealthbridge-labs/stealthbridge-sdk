#!/usr/bin/env bash
# Downloads the pinned proving client into <dir>/package and checks it against the hash in this SDK.
set -euo pipefail
SDK="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${1:?usage: fetch-client.sh <dir>}"
[ -d "$DIR/package" ] && exit 0
read -r VERSION INTEGRITY < <(node --input-type=module -e 'const { UPSTREAM_PIN: p } = await import(process.argv[1]); console.log(p.version, p.integrity)' "$SDK/dist/private/upstream.js")
mkdir -p "$DIR"
FILE="$(cd "$DIR" && npm pack --silent "stellar-private-payments@$VERSION")"
[ "sha512-$(openssl dgst -sha512 -binary "$DIR/$FILE" | base64 -w0)" = "$INTEGRITY" ] || { echo "the client package doesn't match its pin" >&2; exit 1; }
tar -xzf "$DIR/$FILE" -C "$DIR" && rm "$DIR/$FILE"

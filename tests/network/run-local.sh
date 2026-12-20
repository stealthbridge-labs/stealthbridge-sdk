#!/usr/bin/env bash
# Runs the private flow through the SDK on a local Stellar network: starts a
# quickstart, deploys the pinned pool, verifier and association sets with the
# contracts repo's own script, then registers, shields, sends privately,
# receives and withdraws. Throwaway keys; nothing reaches Testnet or Mainnet.
#
#   npm run build && tests/network/run-local.sh ../stealthbridge-contracts
#
# Needs docker (or podman), Stellar CLI 30.0.1, Rust, python3 and Node 22+.
set -euo pipefail
SDK="$(cd "$(dirname "$0")/../.." && pwd)"
CONTRACTS="$(cd "${1:?usage: run-local.sh <stealthbridge-contracts checkout> [work dir]}" && pwd)"
WORK="${2:-$SDK/artifacts/network}"
IMAGE="${QUICKSTART_IMAGE:-docker.io/stellar/quickstart:latest}"
mkdir -p "$WORK"
healthy() { curl -sf -m 5 -X POST http://127.0.0.1:8000/rpc -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q healthy; }
if ! healthy; then
  docker run -d --rm --name stealthbridge-sdk-local -p 127.0.0.1:8000:8000 "$IMAGE" --local --enable rpc >/dev/null
  trap 'docker stop stealthbridge-sdk-local >/dev/null' EXIT
  for _ in $(seq 90); do healthy && [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/friendbot)" = 400 ] && break; sleep 2; done
  healthy || { echo "the local network didn't start" >&2; exit 1; }
fi
bash "$CONTRACTS/scripts/spp_e2e.sh" local --work "$WORK/spp"

"$SDK/tests/network/fetch-client.sh" "$WORK/client"
node "$SDK/tests/network/node-flow.mjs" local --deployment "$WORK/spp/upstream/deployments/local/deployments.json" --client "$WORK/client/package"

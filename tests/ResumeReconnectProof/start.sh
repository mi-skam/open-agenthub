#!/bin/bash
# Starts the proof stack for #603/#604: local OIDC issuer (:8090), the REAL backend in OIDC mode
# (:8080), Vite (:5174) serving the frontend of FRONTEND (default: this checkout), and in front
# of it net-proxy.mjs on :5173 — the browser's "network", which the proof can drop.
# Needs the rig from README.md (Postgres :54329, kube-apiserver, Garage S3) and a published backend.
#   BACKEND_DLL=<AgentHub.Api.dll> PG_PASSWORD=<pw> [FRONTEND=<other checkout>/frontend] ./start.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
FRONTEND=${FRONTEND:-$REPO/frontend}
LOGS=${LOGS:-$HOME/rig/p604}
mkdir -p "$LOGS"
export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_GCHeapHardLimit=0x30000000 PATH=$HOME/.dotnet:$PATH
ulimit -c 0

PROOF_ISSUER=http://localhost:5173/__identity UI=http://localhost:5173 \
  nohup node "$REPO/tests/SessionSharingProof/identity.mjs" > "$LOGS/identity.log" 2>&1 &

# Vite from the chosen frontend, with the issuer proxied under the same origin.
cat > "$LOGS/vite.config.mjs" <<EOF
import frontend from '$FRONTEND/vite.config.js'
export default ({ mode }) => {
  const config = frontend({ mode })
  config.root = '$FRONTEND'
  // No HMR: Vite's client reloads the page when its socket comes back, and the proof is about
  // recovering without a reload.
  config.server.hmr = false
  config.server.proxy['/__identity'] = { target: 'http://127.0.0.1:8090', rewrite: path => path.replace(/^\/__identity/, '') }
  return config
}
EOF
(cd "$FRONTEND" && nohup npx vite --config "$LOGS/vite.config.mjs" --host 127.0.0.1 --port 5174 --strictPort > "$LOGS/vite.log" 2>&1 &)
nohup node "$HERE/net-proxy.mjs" > "$LOGS/net-proxy.log" 2>&1 &
# The backend validates the issuer at startup and stops when it cannot reach it.
for i in $(seq 1 60); do curl -sf -o /dev/null http://localhost:5173/__identity/.well-known/openid-configuration && break; sleep 1; done
export DataProtection__CertificatePem="$(cat "$LOGS/dp.crt")" DataProtection__PrivateKeyPem="$(cat "$LOGS/dp.key")"
# AgentPort 7699: every stand-in pod IP is this pod's loopback, and 7681 is this session's own agent.
nohup node "$REPO/tests/SessionResourcesProof/backend.mjs" "$BACKEND_DLL" "{
  \"AgentHub__AgentPort\": \"7699\",
  \"Oidc__Authority\": \"http://localhost:5173/__identity\",
  \"Oidc__RequireHttpsMetadata\": \"false\",
  \"Oidc__ClientId\": \"agenthub\",
  \"Ee__Admins\": \"alice\",
  \"ConnectionStrings__Postgres\": \"Host=127.0.0.1;Port=54329;Username=postgres;Password=$PG_PASSWORD;Database=agenthub604\"
}" > "$LOGS/backend.log" 2>&1 &

echo "started; logs in $LOGS"

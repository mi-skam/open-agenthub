#!/usr/bin/env bash
# The backend for browser.cjs: OIDC against identity.mjs behind the Vite proxy, groups from the
# ID token. Usage: start-browser-backend.sh <AgentHub.Api.dll> <work dir>   (PROOF_DB must be set)
set -euo pipefail
dll=$1; work=$(mkdir -p "$2" && cd "$2" && pwd)
mkdir -p "$work/.kube"
# The app's session list needs an API server (a rootless one is enough: KUBE_CONFIG=<its kubeconfig>);
# without one the sidebar fails and the project share button never renders.
if [ -n "${KUBE_CONFIG:-}" ]; then cp "$KUBE_CONFIG" "$work/.kube/config"; else
cat > "$work/.kube/config" <<'K'
apiVersion: v1
kind: Config
clusters: [{name: none, cluster: {server: "https://127.0.0.1:1"}}]
users: [{name: none, user: {token: unused}}]
contexts: [{name: none, context: {cluster: none, user: none}}]
current-context: none
K
fi
[ -f "$work/dp-cert.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=proof602 \
  -keyout "$work/dp-key.pem" -out "$work/dp-cert.pem" 2>/dev/null
exec env -u Auth__ApiKey -u Auth__InsecureDevMode \
  ASPNETCORE_ENVIRONMENT=Production ASPNETCORE_URLS=http://127.0.0.1:8080 HOME="$work" KUBECONFIG="$work/.kube/config" \
  Oidc__Authority=http://localhost:5173/__identity Oidc__RequireHttpsMetadata=false Oidc__ClientId=agenthub \
  FrontendOrigin=http://localhost:5173 ConnectionStrings__Postgres="$PROOF_DB" Ee__Admins=root Ee__License__ServiceUrl= \
  Ee__Groups__Source=idToken AgentHub__Namespace=agenthub-sessions AgentHub__CallbackBaseUrl=http://127.0.0.1:8080 \
  AgentHub__ClaudeAgentImage=registry.example.com/agent-claude:proof AgentHub__AgentImage=registry.example.com/agent:proof \
  Browser__Enabled=false DataProtection__CertificatePem="$(cat "$work/dp-cert.pem")" DataProtection__PrivateKeyPem="$(cat "$work/dp-key.pem")" \
  dotnet "$dll"

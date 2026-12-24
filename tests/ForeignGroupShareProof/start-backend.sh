#!/usr/bin/env bash
# The backend for browser.cjs: OIDC against identity.mjs behind the Vite proxy, groups from the
# userinfo endpoint. SHARE_VISIBILITY (all | member) is passed as Ee:Groups:ShareVisibility; unset
# leaves the backend's default.
# Usage: start-backend.sh <AgentHub.Api.dll> <work dir>   (PROOF_DB and KUBE_CONFIG must be set)
set -euo pipefail
dll=$1; work=$(mkdir -p "$2" && cd "$2" && pwd)
# The app's session list needs an API server; a rootless one without a kubelet is enough.
mkdir -p "$work/.kube"; cp "$KUBE_CONFIG" "$work/.kube/config"
[ -f "$work/dp-cert.pem" ] || openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=proof754 \
  -keyout "$work/dp-key.pem" -out "$work/dp-cert.pem" 2>/dev/null
visibility=()
[ -n "${SHARE_VISIBILITY:-}" ] && visibility=(Ee__Groups__ShareVisibility="$SHARE_VISIBILITY")
exec env -u Auth__ApiKey -u Auth__InsecureDevMode "${visibility[@]}" \
  ASPNETCORE_ENVIRONMENT=Production ASPNETCORE_URLS=http://127.0.0.1:8080 HOME="$work" KUBECONFIG="$work/.kube/config" \
  Oidc__Authority=http://localhost:5173/__identity Oidc__RequireHttpsMetadata=false Oidc__ClientId=agenthub \
  FrontendOrigin=http://localhost:5173 ConnectionStrings__Postgres="$PROOF_DB" Ee__Admins=root Ee__License__ServiceUrl= \
  Ee__Groups__Source=userinfo Ee__Groups__RefreshSeconds=10 \
  AgentHub__Namespace=agenthub-sessions AgentHub__CallbackBaseUrl=http://127.0.0.1:8080 \
  AgentHub__ClaudeAgentImage=registry.example.com/agent-claude:proof AgentHub__AgentImage=registry.example.com/agent:proof \
  Browser__Enabled=false DataProtection__CertificatePem="$(cat "$work/dp-cert.pem")" DataProtection__PrivateKeyPem="$(cat "$work/dp-key.pem")" \
  dotnet "$dll"

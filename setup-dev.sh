#!/usr/bin/env bash
set -Eeuo pipefail

release_name='agenthub-dev'
control_namespace='agenthub-dev'
sessions_namespace='agenthub-dev-sessions'
no_port_forward=false
object_storage=''
with_gitlab=false
gitlab_namespace='agenthub-dev-gitlab'
gitlab_host="gitlab.$gitlab_namespace.svc.cluster.local"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-port-forward) no_port_forward=true ;;
    --with-object-storage) object_storage=true ;;
    --without-object-storage) object_storage=false ;;
    --with-gitlab) with_gitlab=true ;;
    *)
      printf 'Usage: %s [--no-port-forward] [--with-object-storage|--without-object-storage] [--with-gitlab]\n' "$0" >&2
      exit 2
      ;;
  esac
  shift
done

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    printf 'Required command not found: %s\n' "$1" >&2
    exit 1
  }
}

for command in docker kubectl helm curl base64; do
  require_command "$command"
done

# Any context is accepted; naming it up front is what shows a run aimed at the wrong cluster.
# The images are built here and deployed as `:local` tags with IfNotPresent, so the cluster has
# to use this machine's Docker image store (Docker Desktop, OrbStack, ...).
current_context="$(kubectl config current-context)"
printf "Deploying to kubectl context '%s'.\n" "$current_context"

if [[ "$with_gitlab" == true ]]; then
  require_command openssl
fi

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
chart_path="$script_dir/helm/open-agenthub"
values_path="$chart_path/values-dev.yaml"
# Optional, gitignored personal overrides (git OAuth apps, Slack tokens, …).
local_values_path="$chart_path/values-dev.local.yaml"
if [[ ! -f "$values_path" ]]; then
  printf 'Development values file not found: %s\n' "$values_path" >&2
  exit 1
fi

printf 'Building local images...\n'
docker build --file "$script_dir/backend/Dockerfile" --tag 'open-agenthub-dev/backend:local' "$script_dir"
docker build --tag 'open-agenthub-dev/frontend:local' "$script_dir/frontend"
docker build --file "$script_dir/agent-runtime/claude/Dockerfile" --tag 'open-agenthub-dev/agent-runtime-claude:local' "$script_dir/agent-runtime"
docker build --file "$script_dir/agent-runtime/codex/Dockerfile" --tag 'open-agenthub-dev/agent-runtime-codex:local' "$script_dir/agent-runtime"
docker build --file "$script_dir/agent-runtime/cursor/Dockerfile" --tag 'open-agenthub-dev/agent-runtime-cursor:local' "$script_dir/agent-runtime"
docker build --file "$script_dir/agent-runtime/openclaw/Dockerfile" --tag 'open-agenthub-dev/agent-runtime-openclaw:local' "$script_dir/agent-runtime"
docker build --file "$script_dir/agent-runtime/opencode/Dockerfile" --tag 'open-agenthub-dev/agent-runtime-opencode:local' "$script_dir/agent-runtime"
docker build --tag 'open-agenthub-dev/browser:local' "$script_dir/browser-runtime"

decode_base64() {
  if printf '' | base64 --decode >/dev/null 2>&1; then
    printf '%s' "$1" | base64 --decode
  else
    printf '%s' "$1" | base64 -D
  fi
}

encoded_password=''
if encoded_password="$(kubectl -n "$control_namespace" get secret postgres-secret -o 'jsonpath={.data.password}' 2>/dev/null)" &&
  [[ -n "$encoded_password" ]]; then
  if ! postgres_password="$(decode_base64 "$encoded_password")" || [[ -z "$postgres_password" ]]; then
    printf 'The existing postgres-secret contains an invalid password value.\n' >&2
    exit 1
  fi
else
  if helm status "$release_name" --namespace "$control_namespace" >/dev/null 2>&1; then
    printf 'The existing Helm release is missing postgres-secret; refusing to rotate the database password.\n' >&2
    exit 1
  fi
  postgres_password="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
fi
random_hex() {
  head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
}

# Reads a value out of an existing secret; empty when the secret, the key, or the value
# itself is absent. Credentials are never regenerated on a redeploy: a new access key would
# leave every object already in the bucket unreachable, and the hub would report that as
# missing session state rather than as a credential it no longer has.
existing_secret_value() {
  local secret="$1" key="$2" encoded
  encoded="$(kubectl -n "$control_namespace" get secret "$secret" -o "jsonpath={.data.$key}" 2>/dev/null || true)"
  [[ -n "$encoded" ]] || return 0
  decode_base64 "$encoded"
}

# Object storage: offered rather than assumed. Without it the hub runs, but a session
# cannot be resumed in a fresh pod — its state archive has nowhere to live.
if [[ -z "$object_storage" ]]; then
  if kubectl -n "$control_namespace" get statefulset garage >/dev/null 2>&1; then
    object_storage=true
  elif [[ -t 0 ]]; then
    printf 'Deploy object storage (Garage) into the cluster as well?\n'
    printf 'Without it, session state, uploads and artifacts have nowhere to be stored.\n'
    read -r -p 'Deploy it? [Y/n] ' answer
    case "${answer:-y}" in
      [nN]*) object_storage=false ;;
      *)     object_storage=true ;;
    esac
  else
    printf 'Object storage not requested; pass --with-object-storage to deploy it.\n'
    object_storage=false
  fi
fi

object_storage_values=()
if [[ "$object_storage" == true ]]; then
  garage_access_key="$(existing_secret_value agenthub-secrets S3__AccessKey)"
  garage_secret_key="$(existing_secret_value agenthub-secrets S3__SecretKey)"
  garage_rpc_secret="$(existing_secret_value garage-secrets rpc_secret)"
  garage_admin_token="$(existing_secret_value garage-secrets admin_token)"
  # Garage only accepts an access key id shaped like its own: GK plus 24 hex characters.
  [[ -n "$garage_access_key" ]] || garage_access_key="GK$(random_hex 12)"
  [[ -n "$garage_secret_key" ]] || garage_secret_key="$(random_hex 32)"
  [[ -n "$garage_rpc_secret" ]] || garage_rpc_secret="$(random_hex 32)"
  [[ -n "$garage_admin_token" ]] || garage_admin_token="$(random_hex 16)"
  object_storage_values=(
    --set 'objectStorage.enabled=true'
    --set-string "objectStorage.accessKey=$garage_access_key"
    --set-string "objectStorage.secretKey=$garage_secret_key"
    --set-string "objectStorage.rpcSecret=$garage_rpc_secret"
    --set-string "objectStorage.adminToken=$garage_admin_token"
  )
fi

backend_forward_pid=''
frontend_forward_pid=''
work_dir=''

cleanup() {
  if [[ -n "$backend_forward_pid" ]] && kill -0 "$backend_forward_pid" 2>/dev/null; then
    kill "$backend_forward_pid" 2>/dev/null || true
    wait "$backend_forward_pid" 2>/dev/null || true
  fi
  if [[ -n "$frontend_forward_pid" ]] && kill -0 "$frontend_forward_pid" 2>/dev/null; then
    kill "$frontend_forward_pid" 2>/dev/null || true
    wait "$frontend_forward_pid" 2>/dev/null || true
  fi
  if [[ -n "$work_dir" ]]; then
    rm -rf "$work_dir"
  fi
}
trap cleanup EXIT INT TERM

# GitLab for testing the git provider integration (docs/dev-gitlab.md). Everything that must
# survive a redeploy lives in the cluster: the CA in gitlab-dev-ca, the passwords, the hub's
# OAuth state key and the OAuth app's credentials in gitlab-dev. Each is read back and only
# created when missing, because a new CA would invalidate GitLab's certificate and a new OAuth
# app would disconnect every account connected through the old one.
gitlab_secret_value() {
  local secret="$1" key="$2" encoded
  encoded="$(kubectl -n "$gitlab_namespace" get secret "$secret" -o "jsonpath={.data.$key}" 2>/dev/null || true)"
  [[ -n "$encoded" ]] || return 0
  decode_base64 "$encoded"
}

# Applied rather than created, so a redeploy updates in place. Values come from files in
# work_dir: a --from-literal would put each secret on the kubectl command line.
apply_manifest() { kubectl "$@" --dry-run=client -o yaml | kubectl apply -f - >/dev/null; }

setup_gitlab() {
  # Holds the CA key while a certificate is issued and the values file that hands the OAuth
  # credentials to Helm. The secrets in the cluster are the lasting copy; this directory is
  # removed by cleanup on every exit, including a failed one.
  work_dir="$(mktemp -d)"
  chmod 700 "$work_dir"
  local gitlab_existed=false cert_issued=false
  kubectl -n "$gitlab_namespace" get deployment gitlab >/dev/null 2>&1 && gitlab_existed=true

  apply_manifest create namespace "$gitlab_namespace"

  local ca_crt ca_key
  ca_crt="$(gitlab_secret_value gitlab-dev-ca 'tls\.crt')"
  ca_key="$(gitlab_secret_value gitlab-dev-ca 'tls\.key')"
  if [[ -n "$ca_crt" && -n "$ca_key" ]]; then
    printf '%s\n' "$ca_crt" > "$work_dir/ca.crt"
    printf '%s\n' "$ca_key" > "$work_dir/ca.key"
  else
    printf 'Creating the development CA for GitLab...\n'
    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=Open AgentHub dev GitLab CA' \
      -keyout "$work_dir/ca.key" -out "$work_dir/ca.crt" 2>/dev/null
    apply_manifest -n "$gitlab_namespace" create secret tls gitlab-dev-ca \
      --cert="$work_dir/ca.crt" --key="$work_dir/ca.key"
  fi

  # Reissued when missing, signed by another CA, or within 30 days of expiry. openssl verify
  # covers the first two and an already expired certificate.
  local leaf
  leaf="$(gitlab_secret_value gitlab-tls 'tls\.crt')"
  printf '%s\n' "$leaf" > "$work_dir/gitlab.crt"
  if [[ -z "$leaf" ]] ||
    ! openssl verify -CAfile "$work_dir/ca.crt" "$work_dir/gitlab.crt" >/dev/null 2>&1 ||
    ! openssl x509 -checkend 2592000 -noout -in "$work_dir/gitlab.crt" >/dev/null 2>&1; then
    printf 'Issuing the GitLab certificate for %s...\n' "$gitlab_host"
    openssl req -newkey rsa:2048 -nodes -subj "/CN=$gitlab_host" \
      -keyout "$work_dir/gitlab.key" -out "$work_dir/gitlab.csr" 2>/dev/null
    printf 'subjectAltName=DNS:%s\n' "$gitlab_host" > "$work_dir/gitlab.ext"
    openssl x509 -req -in "$work_dir/gitlab.csr" -CA "$work_dir/ca.crt" -CAkey "$work_dir/ca.key" \
      -CAcreateserial -days 825 -extfile "$work_dir/gitlab.ext" -out "$work_dir/gitlab.crt" 2>/dev/null
    apply_manifest -n "$gitlab_namespace" create secret tls gitlab-tls \
      --cert="$work_dir/gitlab.crt" --key="$work_dir/gitlab.key"
    cert_issued=true
  fi

  # The backend trusts the CA for the OAuth token exchange. Its namespace may not exist before
  # the first helm install; --create-namespace accepts one that does. The sessions namespace is
  # owned by the chart, so its copy is written after the deploy.
  apply_manifest create namespace "$control_namespace"
  apply_manifest -n "$control_namespace" create configmap gitlab-dev-ca --from-file=ca.crt="$work_dir/ca.crt"

  local key length
  for key in root_password user_password state_key client_id client_secret; do
    gitlab_secret_value gitlab-dev "$key" > "$work_dir/$key"
  done
  for key in root_password user_password state_key; do
    if [[ ! -s "$work_dir/$key" ]]; then
      length=16
      if [[ "$key" == state_key ]]; then
        length=32
      fi
      random_hex "$length" > "$work_dir/$key"
    fi
  done
  store_gitlab_secret

  kubectl apply -f "$script_dir/k8s/dev/gitlab.yaml" >/dev/null
  if [[ "$gitlab_existed" == true && "$cert_issued" == true ]]; then
    kubectl -n "$gitlab_namespace" rollout restart deployment/gitlab
  fi
  if [[ "$gitlab_existed" == false ]]; then
    printf 'Starting GitLab. The first boot takes 5 to 10 minutes.\n'
  fi
  kubectl -n "$gitlab_namespace" rollout status deployment/gitlab --timeout=1200s

  # Rendered from the same values files as the deploy, so an override in values-dev.local.yaml
  # counts, and so does the chart's fallback to https://<ingress.host>. Reading values-dev.yaml
  # alone would register the callback for an origin the hub does not use.
  local frontend_origin template_values=(--values "$values_path")
  if [[ -f "$local_values_path" ]]; then
    template_values+=(--values "$local_values_path")
  fi
  frontend_origin="$(helm template "$release_name" "$chart_path" --namespace "$control_namespace" \
    "${template_values[@]}" --set "sessionsNamespace=$sessions_namespace" \
    --set-string "postgres.password=$postgres_password" --show-only templates/configmap.yaml |
    sed -n 's/^  FrontendOrigin: "\(.*\)"$/\1/p')"
  if [[ -z "$frontend_origin" ]]; then
    printf 'Could not render FrontendOrigin from the chart; the OAuth callback cannot be registered.\n' >&2
    exit 1
  fi

  # scripts/dev-gitlab-setup.rb creates what is missing. Its inputs go in on stdin ahead of the
  # script, so the password and the client secret never appear in a process list.
  printf 'Ensuring the GitLab user, project and OAuth app...\n'
  local gitlab_pod result
  gitlab_pod="$(kubectl -n "$gitlab_namespace" get pod -l app=gitlab -o name | head -1)"
  result="$({
    printf "INPUT = { password: '%s', client_id: '%s', client_secret: '%s', redirect: '%s' }\n" \
      "$(cat "$work_dir/user_password")" "$(cat "$work_dir/client_id")" \
      "$(cat "$work_dir/client_secret")" "$frontend_origin/api/git/callback/gitlab"
    cat "$script_dir/scripts/dev-gitlab-setup.rb"
  } | kubectl -n "$gitlab_namespace" exec -i "$gitlab_pod" -- gitlab-rails runner - | tail -1)"
  case "$result" in
    existing) ;;
    renewed\ *)
      printf 'The OAuth app secret no longer matched; GitLab issued a new one.\n'
      printf '%s' "$result" | cut -d' ' -f2 > "$work_dir/client_secret"
      store_gitlab_secret
      ;;
    created\ *)
      printf '%s' "$result" | cut -d' ' -f2 > "$work_dir/client_id"
      printf '%s' "$result" | cut -d' ' -f3 > "$work_dir/client_secret"
      store_gitlab_secret
      ;;
    *)
      printf 'Could not set up the GitLab user and OAuth app.\n' >&2
      exit 1
      ;;
  esac

  # Applied before the developer's own values-dev.local.yaml, so an override there still wins:
  # --set would take precedence over every values file.
  cat > "$work_dir/gitlab-values.yaml" <<EOF
backend:
  trustedCaConfigMap: gitlab-dev-ca
agent:
  trustedCaConfigMap: gitlab-dev-ca
git:
  stateKey: "$(cat "$work_dir/state_key")"
  providers:
    - id: gitlab
      type: gitlab
      displayName: GitLab (dev)
      baseUrl: https://$gitlab_host
      scopes: api read_user
      clientId: "$(cat "$work_dir/client_id")"
      clientSecret: "$(cat "$work_dir/client_secret")"
EOF
}

store_gitlab_secret() {
  local args=() key
  for key in root_password user_password state_key client_id client_secret; do
    if [[ -s "$work_dir/$key" ]]; then
      args+=(--from-file="$key=$work_dir/$key")
    fi
  done
  apply_manifest -n "$gitlab_namespace" create secret generic gitlab-dev "${args[@]}"
}

if [[ "$with_gitlab" == true ]]; then
  setup_gitlab
fi

printf 'Deploying the development release...\n'
helm_values=(--values "$values_path")
if [[ "$with_gitlab" == true ]]; then
  helm_values+=(--values "$work_dir/gitlab-values.yaml")
fi
if [[ -f "$local_values_path" ]]; then
  printf 'Applying local overrides from %s\n' "$local_values_path"
  helm_values+=(--values "$local_values_path")
fi
helm upgrade --install "$release_name" "$chart_path" \
  --namespace "$control_namespace" \
  --create-namespace \
  "${helm_values[@]}" \
  "${object_storage_values[@]+"${object_storage_values[@]}"}" \
  --set "sessionsNamespace=$sessions_namespace" \
  --set-string "postgres.password=$postgres_password"

kubectl -n "$control_namespace" rollout status statefulset/postgres --timeout=180s

if [[ "$with_gitlab" == true ]]; then
  # Session pods mount it when they start; written now because the chart owns the namespace.
  apply_manifest -n "$sessions_namespace" create configmap gitlab-dev-ca --from-file=ca.crt="$work_dir/ca.crt"
fi

# Garage creates nothing by itself: a fresh node has no layout, no bucket and no key, and
# its image has no shell for a bootstrap job to use. Each step below is skipped when it is
# already done, so a redeploy costs nothing.
if [[ "$object_storage" == true ]]; then
  kubectl -n "$control_namespace" rollout status statefulset/garage --timeout=180s
  garage() { kubectl -n "$control_namespace" exec garage-0 -- /garage "$@"; }

  if garage bucket list 2>/dev/null | grep -qE "[[:space:]]agenthub[[:space:]]"; then
    printf 'Object storage already initialised.\n'
  else
    printf 'Initialising object storage...\n'
    layout="$(garage layout show 2>/dev/null || true)"
    current_version="$(printf '%s' "$layout" | sed -n 's/.*Current cluster layout version: \([0-9]*\).*/\1/p' | tail -1)"
    if [[ "${current_version:-0}" -lt 1 ]]; then
      node_id="$(garage node id -q 2>/dev/null | tr -d '\r' | cut -d@ -f1)"
      if [[ -z "$node_id" ]]; then
        printf 'Could not read the Garage node id; object storage is not initialised.\n' >&2
        exit 1
      fi
      garage layout assign -z dc1 -c 18GB "$node_id"
      # The version to apply is always one past the current one; parsing it out of the
      # hint Garage prints would tie this to that sentence's wording.
      garage layout apply --version "$(( ${current_version:-0} + 1 ))"
    fi
    garage bucket create agenthub
    garage key import --yes "$garage_access_key" "$garage_secret_key" -n agenthub-key
    garage bucket allow --read --write --owner agenthub --key agenthub-key
    printf 'Object storage ready: bucket agenthub on garage.%s.svc.cluster.local:3900\n' "$control_namespace"
  fi
  unset -f garage
fi
kubectl -n "$control_namespace" rollout restart deployment/agenthub-backend deployment/agenthub-frontend
kubectl -n "$control_namespace" rollout status deployment/agenthub-backend --timeout=180s
kubectl -n "$control_namespace" rollout status deployment/agenthub-frontend --timeout=180s

wait_for_url() {
  local url="$1"
  for _ in {1..30}; do
    if curl --fail --silent --show-error --max-time 2 "$url" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  printf 'Health check failed: %s\n' "$url" >&2
  return 1
}

kubectl -n "$control_namespace" port-forward svc/agenthub-backend 18080:80 >/tmp/agenthub-dev-backend-port-forward.log 2>&1 &
backend_forward_pid=$!
wait_for_url 'http://127.0.0.1:18080/healthz'
kill "$backend_forward_pid" 2>/dev/null || true
wait "$backend_forward_pid" 2>/dev/null || true
backend_forward_pid=''

kubectl -n "$control_namespace" port-forward svc/agenthub-frontend 18081:80 >/tmp/agenthub-dev-frontend-port-forward.log 2>&1 &
frontend_forward_pid=$!
wait_for_url 'http://127.0.0.1:18081/'
kill "$frontend_forward_pid" 2>/dev/null || true
wait "$frontend_forward_pid" 2>/dev/null || true
frontend_forward_pid=''

unset postgres_password
printf 'Development release is ready.\n'
printf 'Control namespace: agenthub-dev\n'
printf 'Sessions namespace: agenthub-dev-sessions\n'
printf '  Logs: kubectl -n agenthub-dev logs deployment/agenthub-backend --follow\n'
printf '  Redeploy: ./setup-dev.sh --no-port-forward\n'
printf '  Uninstall: helm uninstall agenthub-dev -n agenthub-dev\n'
printf '  Remove sessions: kubectl delete namespace agenthub-dev-sessions\n'
if [[ "$with_gitlab" == true ]]; then
  printf 'GitLab: https://%s (connect "GitLab (dev)" in the hub)\n' "$gitlab_host"
  printf '  Sign in as dev; password: kubectl -n %s get secret gitlab-dev -o jsonpath={.data.user_password} | base64 --decode\n' "$gitlab_namespace"
  printf '  The browser warns about the certificate once: it comes from the development CA in gitlab-dev-ca.\n'
  printf '  Remove GitLab: kubectl delete namespace %s\n' "$gitlab_namespace"
  # The browser must reach GitLab under the same name the backend and the pods use, because the
  # OAuth app's URLs are absolute. Some local clusters resolve service names on the host, most do
  # not; tested rather than assumed from the cluster's name. Without it, everything else is set
  # up and one manual step remains, which the script does not take itself: it needs sudo and
  # changes the machine's name resolution.
  if ! curl --silent --output /dev/null --max-time 5 --cacert "$work_dir/ca.crt" "https://$gitlab_host/-/readiness"; then
    printf '\nThis machine cannot reach https://%s yet, so the browser cannot open the GitLab sign-in.\n' "$gitlab_host"
    printf 'One manual step: point the name at this machine (needs sudo, edits /etc/hosts):\n'
    printf "  echo '127.0.0.1 %s' | sudo tee -a /etc/hosts\n" "$gitlab_host"
    # Port 443 needs root to listen on 127.0.0.1, on macOS as on Linux. It cannot move: the hub
    # writes a session's credential for the host without a port, so GitLab has to be on 443.
    printf 'and keep this running while you use GitLab (port 443 needs sudo):\n'
    printf '  sudo kubectl --kubeconfig "%s" -n %s port-forward svc/gitlab 443:443\n' "${KUBECONFIG:-$HOME/.kube/config}" "$gitlab_namespace"
  fi
fi

if [[ "$no_port_forward" == true ]]; then
  printf 'Port-forward skipped (--no-port-forward).\n'
  printf 'Run: kubectl -n agenthub-dev port-forward svc/agenthub-frontend 8080:80\n'
else
  printf 'Serving the frontend at http://localhost:8080. Press Ctrl+C to stop.\n'
  kubectl -n "$control_namespace" port-forward svc/agenthub-frontend 8080:80
fi

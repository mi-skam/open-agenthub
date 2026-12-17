#!/usr/bin/env bash
# #621: running Claude and Codex sessions survive a whole-node outage on a real k3s worker.
# Reuses the provider replacement proof's wrapper images and recording model (synthetic keys,
# real pinned CLIs, real entrypoints), runs two backend replicas, kills every process of the
# node (k3s-killall.sh: k3s, containerd, every container) and starts k3s again.
set -euo pipefail
export KUBECONFIG=${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}
if [ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ]; then
  echo 'Run through the explicit disposable-cluster outage proof: it kills the whole node.' >&2
  exit 1
fi
proof_model_url=http://provider-switch-model.agenthub.svc.cluster.local:8080
proof_native_url=https://provider-switch-model.agenthub.svc.cluster.local:8443
proof_context=$(mktemp -d /tmp/outage-proof-images.XXXXXX)
cp tests/ProviderSwitchProof/{Claude.Dockerfile,Codex.Dockerfile,Model.Dockerfile,codex-native.sh,claude-fixture-entrypoint.sh,model.mjs} "$proof_context/"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$proof_context/ca.key" -out "$proof_context/proof.crt" \
  -days 2 -subj /CN=outage-proof-ca >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout "$proof_context/server.key" -out "$proof_context/server.csr" \
  -subj /CN=provider-switch-model.agenthub.svc.cluster.local >/dev/null 2>&1
cat > "$proof_context/leaf.ext" <<'CERT'
subjectAltName=DNS:provider-switch-model.agenthub.svc.cluster.local,DNS:api.anthropic.com,DNS:claude.ai,DNS:platform.claude.com
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
CERT
openssl x509 -req -in "$proof_context/server.csr" -CA "$proof_context/proof.crt" -CAkey "$proof_context/ca.key" \
  -CAcreateserial -out "$proof_context/server.crt" -days 2 -extfile "$proof_context/leaf.ext" >/dev/null 2>&1
for provider in Claude Codex; do
  docker build --builder default --build-arg "MODEL_BASE=$proof_native_url" \
    -f "tests/ProviderSwitchProof/$provider.Dockerfile" -t "example.com/provider-switch-${provider,,}:local" "$proof_context"
done
docker build --builder default -f tests/ProviderSwitchProof/Model.Dockerfile \
  -t example.com/provider-switch-model:local "$proof_context"
docker save example.com/provider-switch-claude:local example.com/provider-switch-codex:local \
  example.com/provider-switch-model:local | sudo k3s ctr images import -
kubectl apply -f - <<'YAML'
apiVersion: apps/v1
kind: Deployment
metadata: {name: provider-switch-model, namespace: agenthub}
spec:
  replicas: 1
  selector: {matchLabels: {app: provider-switch-model}}
  template:
    metadata: {labels: {app: provider-switch-model}}
    spec:
      automountServiceAccountToken: false
      securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: {type: RuntimeDefault}}
      containers:
        - name: model
          image: example.com/provider-switch-model:local
          imagePullPolicy: IfNotPresent
          ports: [{containerPort: 8080}, {containerPort: 8443}]
          securityContext: {readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: {drop: [ALL]}}
          resources: {requests: {cpu: 100m, memory: 128Mi}, limits: {cpu: '1', memory: 512Mi}}
          readinessProbe: {tcpSocket: {port: 8080}}
          volumeMounts: [{name: tmp, mountPath: /tmp}]
      volumes: [{name: tmp, emptyDir: {}}]
---
apiVersion: v1
kind: Service
metadata: {name: provider-switch-model, namespace: agenthub}
spec: {selector: {app: provider-switch-model}, ports: [{name: http, port: 8080, targetPort: 8080}, {name: https, port: 8443, targetPort: 8443}]}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: provider-switch-model-egress, namespace: agenthub-sessions}
spec:
  podSelector: {matchLabels: {agenthub.dev/component: agent}}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: agenthub}}
          podSelector: {matchLabels: {app: provider-switch-model}}
      ports: [{protocol: TCP, port: 8080}, {protocol: TCP, port: 8443}]
YAML
kubectl -n agenthub rollout status deployment/provider-switch-model --timeout=120s
# Two replicas: both run the recovery pass against one database, and a session must still be
# restarted once. A short backoff keeps the proof inside the job's time limit.
kubectl -n agenthub set env deployment/agenthub-backend \
  AgentHub__ClaudeAgentImage=example.com/provider-switch-claude:local \
  AgentHub__CodexAgentImage=example.com/provider-switch-codex:local AgentHub__AgentImagePullPolicy=IfNotPresent \
  AgentHub__InterruptionRecovery__BaseDelaySeconds=10 AgentHub__InterruptionRecovery__MaxDelaySeconds=30
kubectl -n agenthub scale deployment/agenthub-backend --replicas=2
kubectl -n agenthub rollout status deployment/agenthub-backend --timeout=240s
# The workflow's next step upgrades the release in place with Helm's server-side apply, which
# refuses a field another manager owns: `kubectl scale` takes .spec.replicas (run 49988701316,
# "conflict with kubectl with subresource scale"). Scaling back keeps that owner, so the cleanup
# drops the scale subresource's managedFields entry and Helm owns the field again. The env the
# proof set is removed for the same reason: later steps must run the chart's own backend.
release_replicas() {
  local entries
  entries=$(kubectl -n agenthub get deployment/agenthub-backend -o json --show-managed-fields \
    | jq -r '[.metadata.managedFields | to_entries[] | select(.value.subresource == "scale") | .key] | reverse | .[]')
  for entry in $entries; do
    kubectl -n agenthub patch deployment/agenthub-backend --type=json \
      -p "[{\"op\":\"remove\",\"path\":\"/metadata/managedFields/$entry\"}]"
  done
}
cleanup() {
  kubectl -n agenthub scale deployment/agenthub-backend --replicas=1 || true
  release_replicas || true
  kubectl -n agenthub set env deployment/agenthub-backend AgentHub__ClaudeAgentImage- AgentHub__CodexAgentImage- \
    AgentHub__AgentImagePullPolicy- AgentHub__InterruptionRecovery__BaseDelaySeconds- \
    AgentHub__InterruptionRecovery__MaxDelaySeconds- || true
  kubectl -n agenthub get deployment/agenthub-backend -o json --show-managed-fields \
    | jq -c '[.metadata.managedFields[] | {manager, operation, subresource}]' || true
  kubectl -n agenthub rollout status deployment/agenthub-backend --timeout=300s || true
  kubectl -n agenthub delete deployment/provider-switch-model service/provider-switch-model --ignore-not-found --wait=false || true
  kubectl -n agenthub-sessions delete networkpolicy/provider-switch-model-egress --ignore-not-found || true
}
trap cleanup EXIT
npm install --prefix /tmp/provider-switch-tools ws@8.22.0 @xterm/headless@6.0.0 >/tmp/outage-proof-tools.log 2>&1
# The Service address survives the node restart; a port-forward would die with it. The runner
# is the node, so its ClusterIPs are reachable.
export PROOF_BACKEND_URL="http://$(kubectl -n agenthub get service agenthub-backend -o jsonpath='{.spec.clusterIP}')"
export PROOF_MODEL_HOST_URL="http://$(kubectl -n agenthub get service provider-switch-model -o jsonpath='{.spec.clusterIP}'):8080"
PROOF_MODEL_URL="$proof_model_url" node tests/OutageRecoveryProof/prove.mjs

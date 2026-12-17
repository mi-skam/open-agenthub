#!/usr/bin/env bash
# #651: the bundled speech service on a real k3s node, reached only through the real backend.
set -euo pipefail
export KUBECONFIG=${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}
ns=${RELEASE_NAMESPACE:-agenthub}
sessions=${SESSIONS_NAMESPACE:-agenthub-sessions}
if [ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ]; then
  echo 'Run only through the explicit disposable-cluster workflow.' >&2
  exit 1
fi
probe="speech-proof-${RANDOM}"
cleanup() {
  kill "${forward_pid:-0}" 2>/dev/null || true
  kubectl -n "$ns" delete pod "$probe" "${probe}-backend" --ignore-not-found --wait=false
  kubectl -n "$sessions" delete pod "$probe" --ignore-not-found --wait=false
}
trap cleanup EXIT

# --reuse-values keeps the quickstart's passwords and checkout image tag; only dictation changes.
helm upgrade agenthub "${AGENTHUB_CHART:-./helm/open-agenthub}" -n "$ns" --reuse-values \
  --set dictation.bundled.enabled=true ${SPEECH_EXTRA_VALUES:-} --wait --timeout 15m
kubectl -n "$ns" rollout status deployment/agenthub-speech --timeout=600s
kubectl -n "$ns" rollout status deployment/agenthub-backend --timeout=300s
pod=$(kubectl -n "$ns" get pods -l app=agenthub-speech -o jsonpath='{.items[0].metadata.name}')
kubectl -n "$ns" get configmap agenthub-config -o jsonpath='{.data.Dictation__Endpoint}'; echo
echo "speech pod identity: $(kubectl -n "$ns" exec "$pod" -c speech -- id)"
if kubectl -n "$ns" exec "$pod" -c speech -- touch /probe 2>/dev/null; then
  echo 'FAIL: root filesystem is writable' >&2; exit 1
fi
kubectl -n "$ns" exec "$pod" -c speech -- ls -la /models

kubectl -n "$ns" port-forward service/agenthub-backend 18881:80 >/tmp/speech-forward.log 2>&1 &
forward_pid=$!
PROOF_POD="$pod" node tests/BundledSpeechProof/prove.mjs

echo "files left in the speech pod's /tmp: $(kubectl -n "$ns" exec "$pod" -c speech -- sh -c 'ls -A /tmp | wc -l')"
test "$(kubectl -n "$ns" exec "$pod" -c speech -- sh -c 'ls -A /tmp | wc -l')" = 0
kubectl -n "$ns" top pod "$pod" --containers 2>/dev/null || true

# NetworkPolicy: a pod labelled like the backend gets in (control: the target is up), any other
# pod in the release namespace and a session-labelled pod do not.
kubectl -n "$ns" run "${probe}-backend" --image=busybox:1.37 --restart=Never --labels=app=agenthub-backend --command -- sleep 600
kubectl -n "$ns" run "$probe" --image=busybox:1.37 --restart=Never --command -- sleep 600
kubectl -n "$sessions" run "$probe" --image=busybox:1.37 --restart=Never \
  --labels="agenthub.dev/component=agent,agenthub.dev/session=$probe" --command -- sleep 600
for pair in "$ns/${probe}-backend" "$ns/$probe" "$sessions/$probe"; do
  kubectl -n "${pair%/*}" wait --for=condition=Ready "pod/${pair#*/}" --timeout=120s
done
sleep 10
target="agenthub-speech.$ns.svc.cluster.local"
kubectl -n "$ns" exec "${probe}-backend" -- nc -z -w 5 "$target" 8080
for pair in "$ns/$probe" "$sessions/$probe"; do
  if kubectl -n "${pair%/*}" exec "${pair#*/}" -- nc -z -w 5 "$target" 8080; then
    echo "FAIL: $pair reached the speech service" >&2; exit 1
  fi
done
echo 'PASS: only backend-labelled pods reach the speech service'

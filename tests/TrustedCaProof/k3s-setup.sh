#!/bin/bash
# Puts the chart's objects (RBAC, namespaces, policies — rendered from THIS branch with
# agent.trustedCaConfigMap=company-ca) into a k3s cluster, the private CA into the sessions
# namespace, and an HTTPS server + git host signed by it at https://tlssrv.proof.svc.
# Usage: k3s-setup.sh <rig-dir with ca.crt/server.crt/server.key>   (KUBECONFIG = admin)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd); rig=$1
helm template oah "$repo/helm/open-agenthub" --namespace agenthub --set postgres.password=x \
  --set agent.trustedCaConfigMap=company-ca > "$rig/chart.yaml"
kubectl create ns agenthub --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl apply -f "$rig/chart.yaml" >/dev/null 2>&1 || true
kubectl -n agenthub apply -f "$rig/chart.yaml" >/dev/null 2>&1 || true
for ns in default agenthub; do kubectl -n $ns delete deploy,statefulset --all --wait=false >/dev/null 2>&1 || true; done
kubectl -n agenthub-sessions get role agenthub-session-manager -o jsonpath='{.rules[?(@.resources[0]=="configmaps")]}'; echo
kubectl -n agenthub-sessions create configmap company-ca --from-file=ca.crt="$rig/ca.crt" --dry-run=client -o yaml | kubectl apply -f -
kubectl create ns proof --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n proof create secret generic tlssrv --from-file=SERVER_CRT="$rig/server.crt" --from-file=SERVER_KEY="$rig/server.key" \
  --from-file=PY="$here/https-server.py" --dry-run=client -o yaml | kubectl apply -f -
kubectl -n proof apply -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: { name: tlssrv, labels: { app: tlssrv } }
spec:
  containers:
    - name: srv
      image: docker.io/library/python:3.12-bookworm
      command: ["/bin/sh", "-c", "printf '%s' \"$PY\" > /tmp/s.py && exec python3 /tmp/s.py"]
      env: [{ name: PORT, value: "443" }]
      envFrom: [{ secretRef: { name: tlssrv } }]
---
apiVersion: v1
kind: Service
metadata: { name: tlssrv }
spec: { selector: { app: tlssrv }, ports: [{ port: 443, targetPort: 443 }] }
YAML
kubectl -n proof wait --for=condition=Ready pod/tlssrv --timeout=300s

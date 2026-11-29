#!/bin/bash
# #590: runs proof.mjs with the backend authenticated as the chart's own ServiceAccount, bound by the
# chart's own Role, instead of as cluster admin. A verb missing from the Role then fails the run
# exactly where it would fail in an install, and the API server's audit log lists every request the
# ServiceAccount made with its response code (audit.mjs).
#
#   RIG=<rig> KUBECTL=<kubectl> HELM=<helm> chart-rbac.sh <AgentHub.Api.dll> <chrome-headless-shell> <outdir>
# Run from the scratch directory that holds proof.mjs's node dependencies. The API server must have
# been started with an audit log at $RIG/k8s/audit.log (README).
set -euo pipefail
DLL=${1:?dll}; CHROME=${2:?chrome}; OUT=${3:?outdir}
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd)
RIG=${RIG:-$HOME/rig}; KUBECTL=${KUBECTL:-kubectl}; HELM=${HELM:-helm}
K="$KUBECTL --kubeconfig $RIG/k8s/kubeconfig"
mkdir -p "$OUT"; WORK=$(mktemp -d)

# Release namespace "agenthub", as in the install docs; the Role and the agent ServiceAccount carry
# sessionsNamespace themselves; the rest gets the release namespace below.
"$HELM" template agenthub "$REPO/helm/open-agenthub" --namespace agenthub --set-string postgres.password=proof > "$WORK/chart.yaml"
node -e '
const fs = require("fs")
const docs = fs.readFileSync(process.argv[1], "utf8").split(/^---$/m)
const keep = docs.filter(d => /^kind: (ServiceAccount|Role|RoleBinding|ClusterRole|ClusterRoleBinding)$/m.test(d))
  // helm template leaves the release namespace off namespaced objects; Helm would add it on install.
  .map(d => /^kind: (ServiceAccount|Role|RoleBinding)$/m.test(d) && !/^  namespace:/m.test(d) ? d.replace(/^metadata:$/m, "metadata:\n  namespace: agenthub") : d)
fs.writeFileSync(process.argv[2], keep.join("\n---\n"))
console.log("chart RBAC objects:", keep.map(d => d.match(/^kind: (\S+)/m)[1] + "/" + d.match(/^  name: (\S+)/m)[1]).join(", "))
' "$WORK/chart.yaml" "$WORK/rbac.yaml" | tee "$OUT/chart-rbac.txt"
$K create ns agenthub 2>/dev/null || true
$K create ns agenthub-sessions 2>/dev/null || true
$K apply -f "$WORK/rbac.yaml" | tee -a "$OUT/chart-rbac.txt"

# A TokenRequest token for the ServiceAccount, as a pod would get it projected.
TOKEN=$($K -n agenthub create token agenthub-backend --duration=6h)
SERVER=$($K config view --minify -o jsonpath='{.clusters[0].cluster.server}')
CA=$($K config view --minify -o jsonpath='{.clusters[0].cluster.certificate-authority}')
umask 077
cat > "$WORK/backend.kubeconfig" <<KC
apiVersion: v1
kind: Config
clusters: [{name: rig, cluster: {server: "$SERVER", certificate-authority: "$CA"}}]
users: [{name: backend, user: {token: "$TOKEN"}}]
contexts: [{name: rig, context: {cluster: rig, user: backend}}]
current-context: rig
KC
WHO=$($KUBECTL --kubeconfig "$WORK/backend.kubeconfig" auth whoami -o jsonpath='{.status.userInfo.username}')
echo "backend authenticates as: $WHO" | tee -a "$OUT/chart-rbac.txt"
[ "$WHO" = system:serviceaccount:agenthub:agenthub-backend ] || { echo "FAIL wrong identity"; exit 1; }
# Sanity: the token must not be able to do what the Role does not grant.
for probe in "list namespaces" "get secrets -n default" "list nodes" "create clusterroles"; do
  echo "can-i $probe: $($KUBECTL --kubeconfig "$WORK/backend.kubeconfig" auth can-i $probe 2>/dev/null || true)" | tee -a "$OUT/chart-rbac.txt"
done

SINCE=$(date -u +%Y-%m-%dT%H:%M:%S.000000Z)
rc=0
BACKEND_KUBECONFIG="$WORK/backend.kubeconfig" RIG="$RIG" KUBECTL="$KUBECTL" node "$HERE/proof.mjs" "$DLL" "$CHROME" "$OUT" || rc=$?
node "$HERE/audit.mjs" "$RIG/k8s/audit.log" system:serviceaccount:agenthub:agenthub-backend "$SINCE" | tee "$OUT/audit-summary.txt" || rc=1
rm -rf "$WORK"
exit $rc

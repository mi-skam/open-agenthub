#!/usr/bin/env bash
# Scans a published image, applies the OS package upgrade its Dockerfile now runs, and scans
# again. Needs no container runtime and no root: crane exports the filesystem, proot -0 fakes
# root for the package manager, trivy scans the directory.
#
#   ./prove.sh <component> [tag]     e.g. ./prove.sh browser main
#
# Tools are taken from $TOOLS (default ~/tools): trivy, crane, proot.
set -euo pipefail
component="$1"
tag="${2:-main}"
tools="${TOOLS:-$HOME/tools}"
work="${WORK:-$PWD/out}"
image="ghcr.io/open-agenthub/open-agenthub/$component:$tag"
root="$work/$component"
mkdir -p "$root"
[ -z "$(ls -A "$root")" ] || { echo "$root is not empty; pick another WORK" >&2; exit 1; }

"$tools/crane" export --platform linux/amd64 "$image" - | tar x -C "$root" 2>/dev/null || true

count() {
  "$tools/trivy" rootfs -q --ignore-unfixed --format json -o "$work/$component-$1.json" "$root"
  python3 - "$work/$component-$1.json" "$1" <<'PY'
import collections, json, sys
data = json.load(open(sys.argv[1]))
vulns = [v for r in data.get("Results", []) for v in (r.get("Vulnerabilities") or [])]
print(sys.argv[2], len(vulns), dict(collections.Counter(v["Severity"] for v in vulns)),
      sorted({v["PkgName"] for v in vulns if v["Severity"] in ("CRITICAL", "HIGH")}))
PY
}

count before
if [ -x "$root/sbin/apk" ]; then
  "$tools/proot" -0 -r "$root" -b /etc/resolv.conf -w / /sbin/apk upgrade --no-cache | tail -1
else
  "$tools/proot" -0 -r "$root" -b /etc/resolv.conf -w / /bin/sh -c \
    'export DEBIAN_FRONTEND=noninteractive; apt-get update -q >/dev/null && apt-get upgrade -y -q | grep upgraded'
fi
count after

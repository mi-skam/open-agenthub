#!/usr/bin/env bash
# Use the installed sessions bundle and the factory's policy script. A fresh profile per
# navigation keeps an earlier trust decision from masking a missing policy.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dotnet run --project "$here/Spec" -- "$work" "$1"
mkdir "$work/policy"
navigate() {
  docker run --rm --network host --entrypoint chromium \
    -e HOME=/tmp -v "$work/policy:/etc/chromium/policies/managed:ro" \
    "${BROWSER_IMAGE:-ghcr.io/open-agenthub/open-agenthub/browser:1.30.0}" \
    --headless --disable-gpu --disable-dev-shm-usage --disable-crash-reporter \
    --no-sandbox --user-data-dir=/tmp/profile --dump-dom "$1/.well-known/openid-configuration"
}
navigate "$2" >"$work/plain.html"
grep -q ERR_CERT_AUTHORITY_INVALID "$work/plain.html"
SOURCE="$1" OUT="$work/policy" sh "$work/browser-policy.sh"
navigate "$2" >"$work/trusted.html"
grep -q jwks_uri "$work/trusted.html"
echo 'PASS: Chromium rejected the private issuer without policy and loaded discovery with the sessions CA'

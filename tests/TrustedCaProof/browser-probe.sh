#!/bin/sh
# Runs in the browser image as a helper with an emptyDir at /etc/chromium/policies/managed.
# CA_PEM holds the private test CA; TARGET the HTTPS URL signed by it.
# 1) no policy: navigation must fail; 2) policy written by the factory's script: must load;
# 3) a public site must still load with the policy in place.
set -u
# The image's HOME (/data/home) is only writable in the browser pod, where /data is a volume.
export HOME=/tmp/home XDG_CONFIG_HOME=/tmp/home/.config XDG_CACHE_HOME=/tmp/home/.cache
mkdir -p "$HOME"
nav() { timeout 60 chromium --headless --no-sandbox --disable-gpu --user-data-dir="/tmp/p$1" \
  --no-first-run --disable-dev-shm-usage --disable-crash-reporter --dump-dom "$2" 2>/tmp/err$1 | grep -o 'TRUSTED-CA-OK\|<title>[^<]*' | head -1;
  grep -o 'net::ERR_[A-Z_]*\|ERR_CERT[A-Z_]*' /tmp/err$1 | head -1; [ -n "${DEBUG:-}" ] && tail -5 /tmp/err$1; true; }
printf '%s\n' "$CA_PEM" > /tmp/ca.crt
echo "== without policy"; nav 1 "$TARGET"
printf '%s\n' "$POLICY_SCRIPT" > /tmp/policy.sh
SOURCE=/tmp/ca.crt OUT=/etc/chromium/policies/managed sh /tmp/policy.sh
ls -la /etc/chromium/policies/managed; head -c 120 /etc/chromium/policies/managed/*.json; echo
echo "== with policy"; nav 2 "$TARGET"
echo "== public site with policy"; nav 3 "https://example.com/"
echo done
sleep 86400

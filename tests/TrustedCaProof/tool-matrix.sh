#!/bin/bash
# Runs in the real agent runtime image (or any helper image) with the bundle files in place and
# prints one line per tool and target, first with the image defaults, then with the variables
# the factory emits (ENV_FILE). T = the private-CA site, PUBLIC = a public HTTPS site.
T=${T:-https://tlssrv:8443}; PUBLIC=${PUBLIC:-https://example.com}
have() { command -v "$1" >/dev/null 2>&1; }
probe() { # label, command...
  local label=$1; shift
  if out=$("$@" 2>&1); then echo "  OK    $label"; else echo "  FAIL  $label: $(printf '%s' "$out" | grep -io 'certificate[^.]*\|ssl[^.]*\|unable to[^.]*' | head -1)"; fi
}
matrix() {
  for url in "$T" "$PUBLIC"; do
    have curl && probe "curl $url" sh -c "curl -fsS '$url' >/dev/null"
    have python3 && probe "python urllib $url" python3 -c "import urllib.request,sys; urllib.request.urlopen(sys.argv[1]).read()" "$url"
    have python3 && probe "python requests $url" python3 -c "
import sys
try: import requests
except ImportError: from pip._vendor import requests
requests.get(sys.argv[1]).raise_for_status()" "$url"
    have node && probe "node fetch $url" node -e "fetch(process.argv[1]).then(r=>{if(!r.ok)process.exit(1)},e=>{console.error(String(e.cause||e));process.exit(1)})" "$url"
  done
  have git && probe "git clone $T/repo.git" sh -c "rm -rf /tmp/gc && git clone -q '$T/repo.git' /tmp/gc"
  have git && probe "git ls-remote https://github.com/git/git" sh -c "git ls-remote https://github.com/git/git HEAD >/dev/null"
  have python3 && probe "pip index (pypi.org)" sh -c "python3 -m pip index versions pip --disable-pip-version-check >/dev/null"
}
# Without ENV_FILE the variables are already in the environment (a pod built by the factory):
# keep them aside for the second pass and run the first one without them.
if [ -z "${ENV_FILE:-}" ]; then
  ENV_FILE=/tmp/ca-env.sh; : > "$ENV_FILE"
  for v in SSL_CERT_FILE REQUESTS_CA_BUNDLE CURL_CA_BUNDLE GIT_SSL_CAINFO NODE_EXTRA_CA_CERTS; do
    [ -n "${!v:-}" ] && echo "export $v='${!v}'" >> "$ENV_FILE"; unset $v
  done
fi
echo "== image defaults (no variables)"
matrix
echo "== with the factory's variables"
cat "$ENV_FILE"
. "$ENV_FILE"
matrix
echo done

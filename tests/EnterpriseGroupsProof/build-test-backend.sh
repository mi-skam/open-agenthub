#!/usr/bin/env bash
# Builds the branch's backend with a LOCAL test licence key in place of the official one, in a
# throwaway detached worktree. Never commit the swap; never use it against the licence service.
#   build-test-backend.sh <out-dir>   → <out-dir>/licence-key.pem and <out-dir>/wt/backend/bin/...
set -euo pipefail
out=$(mkdir -p "$1" && cd "$1" && pwd)
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
openssl ecparam -name prime256v1 -genkey -noout -out "$out/licence-key.ec.pem"
openssl pkcs8 -topk8 -nocrypt -in "$out/licence-key.ec.pem" -out "$out/licence-key.pem"
openssl ec -in "$out/licence-key.pem" -pubout -out "$out/licence-pub.pem" 2>/dev/null
rm -rf "$out/wt"; git -C "$repo" worktree prune
git -C "$repo" worktree add --detach "$out/wt" HEAD >/dev/null
python3 - "$out/wt/backend/Licensing/EnterpriseLicense.cs" "$out/licence-pub.pem" <<'PY'
import re, sys
src, pub = sys.argv[1], open(sys.argv[2]).read().strip().splitlines()
s = open(src).read()
literal = ' +\n        '.join('"%s\\n"' % l for l in pub[:-1]) + ' +\n        "%s"' % pub[-1]
s, n = re.subn(r'(public const string PublicKeyPem =\n\s*)(.*?);', lambda m: m.group(1) + literal + ';', s, count=1, flags=re.S)
assert n == 1, 'PublicKeyPem not found'
open(src, 'w').write(s)
PY
(cd "$out/wt" && dotnet build backend/AgentHub.Api.csproj -v q -nologo >/dev/null)
echo "$out/wt/backend/bin/Debug/net10.0/AgentHub.Api.dll"

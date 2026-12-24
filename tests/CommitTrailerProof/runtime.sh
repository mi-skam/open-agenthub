#!/usr/bin/env bash
set -eu
# Isolate the entrypoint's fixed MCP path and mounted secrets from the hosting session.
root=$(mktemp -d "$PWD/.proof.XXXXXX")
trap 'rm -rf "$root"' EXIT
mkdir "$root"/{home,tmp,secrets}
cp -r agent-runtime/common "$root/common"
chmod +x "$root/common/"*.sh
# Node can resolve module paths outside the proot bind mount through statx.
sed -i "s|^RUNTIME=/opt/session-agent|RUNTIME=$root|" "$root/common/entrypoint-common.sh"
node -e 'require("node:http").createServer((req,res)=>res.end(req.url==="/commit-trailer" && req.headers["x-agent-token"]==="sample"?"1":"0")).listen(17670,"127.0.0.1")' &
server=$!
trap 'kill "$server" || true; rm -rf "$root"' EXIT
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:17670/ >/dev/null
env -i HOME="$root/home" PATH=/usr/local/bin:/usr/bin:/bin LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" \
  AGENTHUB_STATE_DIR=.state AGENTHUB_CALLBACK_URL=http://127.0.0.1:17670 AGENTHUB_CALLBACK_TOKEN=sample \
  "${PROOT:-proot}" -b "$root/common:/opt/session-agent/common" \
  -b "$root/tmp:/tmp" -b "$root/secrets:/secrets" bash -c '
    source /opt/session-agent/common/entrypoint-common.sh
    test "$(command -v git)" = "$RUNTIME/common/git-tools/git"
    cd "$HOME"
    git init -q
    git config user.name Tester
    git config user.email test@example.com
    git commit --allow-empty -m "test: session"
    git log -1 --format=%B | grep -Fx "Generated-with: Open AgentHub (https://open-agenthub.github.io)"
  '

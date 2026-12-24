#!/usr/bin/env bash
set -eu
cli=$1
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
node tests/CommitTrailerProof/model.mjs "$root/port" >"$root/requests" &
server=$!
trap 'kill "$server" || true; cat "$root/requests"; rm -rf "$root"' EXIT
while [[ ! -s $root/port ]]; do kill -0 "$server"; sleep .1; done
url=http://127.0.0.1:$(cat "$root/port")
cp -r agent-runtime/openclaw "$root/openclaw"
cp -r agent-runtime/common "$root/common"
# Relocate the image's writable paths so the host session never sees proof MCP configuration.
sed -i "s|^RUNTIME=/opt/session-agent|RUNTIME=$root|;s|/tmp/agenthub|$root/agenthub|g;s|/secrets/|$root/secrets/|g" "$root/common/entrypoint-common.sh"
chmod +x "$root/common/"*.sh
cd "$root"
mkdir home repo
cd repo
env -i HOME="$root/home" PATH="$PATH" AGENTHUB_STATE_DIR=.local-session AGENTHUB_CALLBACK_TOKEN=sample AGENTHUB_CALLBACK_URL="$url" \
  bash -s "$cli" "$root" "$url" <<'RUN'
source "$2/common/entrypoint-common.sh"
# Use the disposable login profile in place of the image profile directory.
sed "s|/opt/session-agent|$2|" "$2/common/git-profile.sh" >"$HOME/.profile"
url=$3
git init -q
git config user.name Tester
git config user.email test@example.com
case "$1" in
claude)
  ANTHROPIC_BASE_URL="$url" ANTHROPIC_API_KEY=sample CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 timeout 40 claude -p 'Test commit' --dangerously-skip-permissions ;;
codex)
  timeout 40 codex exec --dangerously-bypass-approvals-and-sandbox -c model_provider='"mock"' -c model_providers.mock.name='"mock"' -c "model_providers.mock.base_url=\"$url/v1\"" -c model_providers.mock.wire_api='"responses"' 'Test commit' ;;
opencode)
  echo '{"permission":"allow","provider":{"mock":{"npm":"@ai-sdk/openai-compatible","name":"mock","options":{"baseURL":"'$url'/v1","apiKey":"sample"},"models":{"m1":{"name":"m1"}}}}}' >opencode.json
  OPENCODE_DISABLE_MODELS_FETCH=1 timeout 50 opencode run -m mock/m1 'Test commit' ;;
openclaw)
  export OPENCLAW_CONFIG_PATH="$HOME/openclaw.json"
  echo '{"agents":{"defaults":{"workspace":"'$PWD'","model":{"primary":"mock/m1"}}},"tools":{"exec":{"security":"full","ask":"off","host":"gateway"}},"models":{"providers":{"mock":{"baseUrl":"'$url'/v1","apiKey":"sample","api":"openai-completions","models":[{"id":"m1","name":"m1"}]}}}}' >"$OPENCLAW_CONFIG_PATH"
  AGENTHUB_MODE=autonomous AGENTHUB_AUTO_APPROVE=1 node "$2/openclaw/exec-policy.js" "$OPENCLAW_CONFIG_PATH" "$HOME/.openclaw/exec-approvals.json"
  timeout 80 openclaw agent --local --agent main --message 'Test commit' ;;
esac </dev/null
git log -1 --format=%B
test "$(git log -1 --format=%B | grep -Fxc 'Generated-with: Open AgentHub (https://open-agenthub.github.io)')" = 1
RUN

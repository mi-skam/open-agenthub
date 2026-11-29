#!/usr/bin/env bash
# #585 proof for one agent, run by run-local.sh inside proot.
# Usage: proof.sh <checkout> <Claude|Codex|OpenCode|OpenClaw> <scenario: open|blocked>
# The runtime is laid out from the agent's Dockerfile COPY lines into /opt/agenthub/session-agent,
# where the platform injects a runtime into an image; entrypoint-common.sh switches to it.
set -uo pipefail
SRC="$(cd "${1:?checkout}" && pwd)"; AGENT="${2:?agent}"; SCENARIO="${3:?open|blocked}"
LOWER="$(echo "$AGENT" | tr '[:upper:]' '[:lower:]')"
PROOF="$(cd "$(dirname "$0")" && pwd)"
TOKEN=proof-callback-token-0585
SID=sess-585
export EXPECTED_TOKEN="$TOKEN"

RT=/opt/agenthub/session-agent
rm -rf /opt/agenthub/* && mkdir -p "$RT" /opt/agenthub/bin
grep -E '^COPY [a-z-]+(/[a-z.-]+)? /opt/session-agent/' "$SRC/agent-runtime/$LOWER/Dockerfile" \
  | while read -r _ from to; do
      dest="$RT/${to#/opt/session-agent/}"; mkdir -p "$(dirname "$dest")"; cp -r "$SRC/agent-runtime/$from" "$dest"
    done
# The pod's own node_modules: same base image and node-pty build, which does not compile here.
ln -s /opt/session-agent/node_modules "$RT/node_modules"
chmod +x "$RT"/common/*.sh "$RT/$LOWER"/*.sh

if [ "$AGENT" = OpenCode ]; then
  # An init container writes the managed config into /etc/opencode in a pod (bound here).
  node "$RT/opencode/managed-config.js" /etc/opencode/opencode.json "$RT/opencode" >/dev/null
fi
if [ "$AGENT" = OpenClaw ]; then
  # OpenClaw takes no custom endpoint; openclaw-wrapper.sh points it at the mock model right
  # before the agent turn, and changes nothing else.
  cp "$PROOF/openclaw-wrapper.sh" /opt/agenthub/bin/openclaw
  chmod +x /opt/agenthub/bin/openclaw
  AUTH=(AGENTHUB_AUTH_MODE=apikey OPENAI_API_KEY=sk-proof-not-a-real-key)
else
  AUTH=(AGENTHUB_AUTH_MODE=customendpoint AGENTHUB_MODEL_ENDPOINT_URL=http://127.0.0.1:18600/v1
        AGENTHUB_MODEL_NAME=m1 AGENTHUB_MODEL_API_KEY=mock-key)
fi
BLOCKED='[]'
[ "$SCENARIO" = blocked ] && BLOCKED='["agenthub_browser"]'

OUT=/tmp/out; rm -rf "$OUT"; mkdir -p "$OUT"
node "$SRC/tests/OpenClawBuiltinMcpProof/hub.mjs" > "$OUT/hub.log" 2>&1 &
HUB_PID=$!
node "$PROOF/model.mjs" 18600 "$OUT" > "$OUT/model.log" 2>&1 &
MODEL_PID=$!
trap 'kill $HUB_PID $MODEL_PID 2>/dev/null' EXIT
sleep 1
mkdir -p "${PROOF_WORKDIR:?}" && git -C "$PROOF_WORKDIR" init -q 2>/dev/null

# An interactive session — the default — so the CLI runs its TUI in the session agent's PTY and the
# prompt is typed into it the way a person's first message is.
env -i PATH="${PROOF_CLI_PATH:-}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" HOME=/home/agent \
  TERMINATION_MESSAGE_PATH="$OUT/termination-log" AGENTHUB_PORT="${PROOF_AGENT_PORT:-17685}" \
  AGENTHUB_SESSION_ID="$SID" AGENTHUB_NATIVE_SESSION_ID=0b8a1e6c-5850-4585-8585-000000000585 \
  AGENTHUB_CLAUDE_SESSION_ID=0b8a1e6c-5850-4585-8585-000000000585 \
  AGENTHUB_MODE="${PROOF_MODE:-interactive}" AGENTHUB_UI_MODE=terminal AGENTHUB_AUTO_APPROVE=0 \
  AGENTHUB_PROMPT="Reply with the single word done." \
  AGENTHUB_SYSTEM_PROMPT="OWNER-MARKER-585: answer in one word." \
  "${AUTH[@]}" \
  AGENTHUB_CALLBACK_URL="http://127.0.0.1:18092/internal/sessions/$SID" AGENTHUB_CALLBACK_TOKEN="$TOKEN" \
  AGENTHUB_WORKDIR="$PROOF_WORKDIR" AGENTHUB_HAS_MCP=0 AGENTHUB_HAS_REPO=1 \
  AGENTHUB_BROWSER_ENABLED=1 AGENTHUB_SPAWN_MCP_ENABLED=1 AGENTHUB_NETWORK_MCP_ENABLED=1 \
  AGENTHUB_CONTAINERS_ENABLED=1 AGENTHUB_BLOCKED_MCP_SERVERS="$BLOCKED" \
  AGENTHUB_MCP_POLICY=0 AGENTHUB_ALLOWED_TOOLS='[]' AGENTHUB_ALLOWED_MCP_TOOLS='[]' AGENTHUB_ALLOWED_COMMANDS='[]' \
  AGENTHUB_RESUME=0 AGENTHUB_STATE_RESTORED=0 AGENTHUB_SKILLS_MCP_ENABLED=0 \
  timeout --kill-after=10 "${PROOF_SECONDS:-150}" bash "$RT/$LOWER/entrypoint.sh" > "$OUT/entrypoint.log" 2>&1 &
AGENT_PID=$!
# A second turn, typed into the same PTY as a priority fleet message. A CLI that connects its MCP
# servers in the background sends the instructions of a server that was not ready for the first
# request with a later one; the second request shows what the agent has once all are connected.
if [ "${PROOF_MODE:-interactive}" = interactive ]; then
  sleep "${PROOF_SECOND_TURN_AT:-60}"
  curl -sS -o "$OUT/second-turn.json" -H "X-Agent-Token: $TOKEN" -H 'content-type: application/json' \
    -d '{"id":"m2","from":"proof","fromTitle":"Proof","body":"Second turn: reply with the single word done.","priority":true}' \
    "http://127.0.0.1:${PROOF_AGENT_PORT:-17685}/agenthub/messages" || true
fi
wait "$AGENT_PID"
echo "entrypoint exit: $? (124 = stopped by the proof's timeout, as an interactive session never ends)"
node "$PROOF/check.mjs" "$OUT" "$SCENARIO"

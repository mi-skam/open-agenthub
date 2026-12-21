#!/bin/bash
# Runs the branch's real common/server.js with the real Claude Code CLI for one rig session, on the
# agent port the backend dials (live.mjs from agenthub-real-main-ux-rig, after rig.sh). The mock
# model answers every prompt with a Bash tool that sleeps 10 s and every tool result with a short
# reply, so each turn runs long enough to sample Stop while it is visible.
# Usage: tests/ComposerStopProof/live-agent.sh <sessionId>   (stop it before starting another)
set -euo pipefail
ID=${1:?session id}
WT=$(cd "$(dirname "$0")/../.." && pwd)
RUN=$HOME/rig/run
cd $RUN
rm -rf sa && mkdir sa && tar c --exclude=node_modules -C $WT agent-runtime | tar x -C sa
ln -sfn /opt/session-agent/node_modules sa/agent-runtime/node_modules
# The pod's own session agent uses these paths; the copy must not touch them.
sed -i "s|/tmp/state.tgz|$RUN/state.tgz|g; s|/tmp/scrollback.log|$RUN/scrollback.log|g; s|/tmp/agenthub-auth-watcher.pid|$RUN/watcher.pid|" sa/agent-runtime/common/server.js
node - <<'EOF'
const fs = require('fs'); const p = process.env.HOME + '/rig/run/live.mjs'; let s = fs.readFileSync(p, 'utf8')
// Picking a scripted step by counting user turns breaks on Claude's suggestion-mode requests,
// which add turns: the rule below depends on the last message only.
const from = s.indexOf('    const steps = script.filter'), to = s.indexOf('    sse(res, step.blocks, step.stop)')
if (from > 0) s = s.slice(0, from) + `    const lastIsResult = Array.isArray(last?.content) && last.content.some(b => b.type === 'tool_result')
    const step = lastIsResult ? { blocks: [{ text: 'Done: the check passed.' }], stop: 'end_turn' }
      : { blocks: [{ text: 'Running the slow check.' }, { tool: 'Bash', input: { command: 'sleep 10; echo ok', description: 'Slow check' } }], stop: 'tool_use' }
` + s.slice(to)
s = s.replace("AGENTHUB_UI_MODE: 'terminal'", "AGENTHUB_UI_MODE: podEnv.AGENTHUB_UI_MODE || 'terminal'")
fs.writeFileSync(p, s)
EOF
exec node live.mjs "$ID"

#!/usr/bin/env bash
# First on PATH as `openclaw`. Every call goes to the real pinned CLI unchanged, except that before
# the agent's own turn (`openclaw tui` in an interactive session, `openclaw agent` in an autonomous
# one) it points the default model at the mock. That is the only deviation from a session:
# OpenClaw takes no custom endpoint, and the proof must not reach a real provider.
set -euo pipefail
REAL=/usr/local/bin/openclaw
if [ "${1:-}" = tui ] || [ "${1:-}" = agent ]; then
  node -e '
const fs = require("fs"); const p = process.env.OPENCLAW_CONFIG_PATH;
const c = JSON.parse(fs.readFileSync(p, "utf8"));
c.models = { ...(c.models || {}), providers: { ...((c.models || {}).providers || {}), mock: {
  baseUrl: "http://127.0.0.1:18600/v1", apiKey: "mock-key", api: "openai-completions",
  models: [{ id: "m1", name: "m1" }] } } };
c.agents = c.agents || {}; c.agents.defaults = c.agents.defaults || {};
c.agents.defaults.model = { primary: "mock/m1" };
fs.writeFileSync(p, JSON.stringify(c, null, 2));' >> /tmp/out/openclaw-wrapper.log 2>&1
fi
exec "$REAL" "$@"

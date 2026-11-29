#!/usr/bin/env bash
set -euo pipefail
# The runtime has no custom-endpoint setting. Route only its real local turn to the recorder.
case "${1:-}" in
  agent|tui)
    node - <<'JS'
const fs = require('node:fs');
const file = process.env.OPENCLAW_CONFIG_PATH;
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
config.models = { providers: { proof: {
  baseUrl: process.env.PROOF_MODEL_URL, apiKey: 'synthetic', api: 'openai-completions',
  models: [{ id: 'proof', name: 'Proof' }]
} } };
config.agents ??= {};
config.agents.defaults ??= {};
config.agents.defaults.model = { primary: 'proof/proof' };
fs.writeFileSync(file, JSON.stringify(config));
JS
    ;;
esac
exec /usr/local/bin/openclaw "$@"

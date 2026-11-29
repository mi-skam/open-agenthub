#!/usr/bin/env bash
# Every agent and scenario of the #585 proof against one checkout, one after the other (they share
# the mock model's and the session agent's ports). Prints only the RESULT lines.
# Usage: run-matrix.sh <checkout> <scratch dir> <npm prefix with the pinned CLIs>
set -uo pipefail
SRC="$(cd "${1:?checkout}" && pwd)"; S="${2:?scratch}"; GP="${3:?cli prefix}"
HERE="$(cd "$(dirname "$0")" && pwd)"
for agent in Claude Codex OpenCode OpenClaw; do
  for scenario in ${SCENARIOS:-open blocked}; do
    echo "=== $agent $scenario ($(basename "$SRC"))"
    "$HERE/run-local.sh" "$SRC" "$S" "$GP" "$agent" "$scenario" 2>&1 | grep -E '^(RESULT|entrypoint exit|results:)'
  done
done

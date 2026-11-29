#!/usr/bin/env bash
# Runs proof.sh in a session pod without docker or root. proot binds the image paths
# (/opt/agenthub, /home/agent, /etc/opencode) and replaces /tmp and /secrets with scratch
# directories: the session pod's own agent keeps /tmp/agenthub-mcp.json, and /secrets/claude
# holds this pod's real login, which claude/entrypoint.sh would otherwise copy into the rig.
# Usage: run-local.sh <checkout> <scratch dir> <npm prefix with the pinned CLIs> <agent> <open|blocked>
set -euo pipefail
SRC="$(cd "${1:?checkout}" && pwd)"; S="${2:?scratch}"; GP="${3:?cli prefix}"; AGENT="${4:?agent}"; SCENARIO="${5:-open}"
PROOT="${PROOT:-$S/bin/proot}"
R="$S/rig585"
rm -rf "$R"; mkdir -p "$R"/{opt,tmp,secrets/mcp,home,ws,etc-opencode}
# The CLI prefix and the workspace get neutral paths: a scratch directory under /home/agent would
# be hidden by the home bind.
BINDS=(-b "$R/opt:/opt/agenthub" -b "$R/tmp:/tmp" -b "$R/secrets:/secrets" -b "$R/home:/home/agent"
       -b "$R/etc-opencode:/etc/opencode" -b "$GP:/opt/proof-clis" -b "$R/ws:/workspace/proof585")
# The session agent starts the CLI by name from the image's PATH, so the pinned CLIs take the
# image's place in /usr/local/bin (this pod has its own, differently versioned, claude there).
# Launchers rather than binds of the packages' files, which find their siblings from their own path.
for cli in claude codex opencode; do
  [ -e "$GP/bin/$cli" ] || continue
  target="$(readlink -f "$GP/bin/$cli")"
  printf '#!/bin/sh\nexec "%s" "$@"\n' "/opt/proof-clis/${target#"$(readlink -f "$GP")/"}" > "$R/$cli"; chmod +x "$R/$cli"
  BINDS+=(-b "$R/$cli:/usr/local/bin/$cli")
done
if [ "$AGENT" = OpenClaw ]; then
  # The wrapper calls the real CLI as /usr/local/bin/openclaw. A launcher rather than a bind of the
  # bin link: node resolves a module's imports from its real path.
  printf '#!/bin/sh\nexec node /usr/local/lib/node_modules/openclaw/openclaw.mjs "$@"\n' > "$R/openclaw"
  chmod +x "$R/openclaw"
  BINDS+=(-b "$GP/lib/node_modules/openclaw:/usr/local/lib/node_modules/openclaw" -b "$R/openclaw:/usr/local/bin/openclaw")
fi
PROOT_NO_SECCOMP=1 "$PROOT" "${BINDS[@]}" \
  env PROOF_MODE="${PROOF_MODE:-interactive}" PROOF_WORKDIR=/workspace/proof585 PROOF_CLI_PATH=/opt/proof-clis/bin PROOF_SECONDS="${PROOF_SECONDS:-150}" \
  bash "$SRC/tests/AgentCapabilityPromptProof/proof.sh" "$SRC" "$AGENT" "$SCENARIO" || true
# Keep the logs and recorded requests outside the repository.
mkdir -p "$S/results585"; DEST="$S/results585/$AGENT-$SCENARIO-${PROOF_MODE:-interactive}-$(basename "$SRC")"
rm -rf "$DEST"; cp -r "$R/tmp/out" "$DEST"; echo "results: $DEST"

#!/bin/bash
# Browser proof for one runtime build: rig.cjs (HOLD=1) resumes the converted session in the
# runtime at $R/rt, then the proof host (real backend conversation path), hub.mjs, Vite and
# browser.mjs run against it. Everything started here is stopped by pid at the end.
set -u
: "${R:?set R to the rig dir (with rt/ from build.sh)}"
: "${TAG:?set TAG, e.g. main or fix}"
P=$(cd "$(dirname "$0")" && pwd)
HOST_BIN=${HOST_BIN:?set HOST_BIN to the output of: dotnet build tests/CodexLiveProof/Host -o <dir>}
export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 AGENT_PORT=47691 STORED_FILE=$R/stored.jsonl
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null; done
  # The resumed session agent saves its state on SIGTERM; the next run needs its ports back.
  for _ in $(seq 30); do kill -0 "${pids[0]}" 2>/dev/null || break; sleep 1; done
}
trap cleanup EXIT

(cd "$R" && exec setsid env HOLD=1 TOKEN=rig-token AUTO_WORKDIR="${AUTO_WORKDIR:-parent}" GENERATION=0 R="$R" node "$P/rig.cjs" > "$R/rig-$TAG.out" 2>&1) & pids+=($!)
for _ in $(seq 120); do grep -q HOLD "$R/rig-$TAG.out" 2>/dev/null && break; sleep 1; done
grep -q HOLD "$R/rig-$TAG.out" || { echo "rig did not reach HOLD"; cat "$R/rig-$TAG.out"; exit 1; }
(exec setsid dotnet "$HOST_BIN/Host.dll" > "$R/host-$TAG.out" 2>&1) & pids+=($!)
(cd "$R" && exec setsid node "$P/hub.mjs" > "$R/hub-$TAG.out" 2>&1) & pids+=($!)
(cd "$P/../../frontend" && exec setsid npx vite --port 5173 --strictPort > "$R/vite-$TAG.out" 2>&1) & pids+=($!)
sleep 8
RIG_HOME=$R TAG=$TAG node "$P/browser.mjs"

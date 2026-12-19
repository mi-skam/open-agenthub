#!/bin/bash
# Lays out the session agent as the image does (/opt/session-agent) from an agent-runtime
# checkout. Re-run after every runtime change; run it once per checkout (main and branch).
set -e
R=${R:?set R to the rig dir}; WT=${WT:?set WT to <checkout>/agent-runtime}
rm -rf "$R/rt" && mkdir -p "$R/rt"
cp "$WT/session-agent/server.js" "$WT/session-agent/package.json" "$R/rt/"
cp -r "$WT/common" "$WT/claude" "$WT/codex" "$WT/files" "$WT/browser" "$WT/sessions" "$R/rt/"
cp -r "$WT/session-agent/node_modules" "$R/rt/node_modules"
rm -rf "$R/rt/node_modules/node-pty" && cp -r /opt/session-agent/node_modules/node-pty "$R/rt/node_modules/node-pty"

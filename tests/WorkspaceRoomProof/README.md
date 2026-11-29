# Workspace room proof (#579)

`browser-proof.mjs` measures how much conversation the Workspace shows, main against this branch,
and drives the moved controls in real Chromium. See the header of the script for what it checks;
`docs/workspace-room.md` records the numbers.

What is real: the web app of both builds (two Vite servers), `SessionsController` (pending
approvals, decisions, `PATCH autoApprove` with its "allow what is pending" step) and
`SessionModelsController` + `SessionModelSwitch` on Postgres (`host/`), the session agent
(`agent-runtime/common/server.js` + Codex driver) with the pinned Codex CLI against the mock model of
`../ModelSwitchProof/fixtures.mjs`. What is not: Kubernetes (the pod is 127.0.0.1, PATCH stores the
flag on the row as the Kubernetes service does for a running session), the hub's other routes
(canned), the conversation (a fixed long one, so both builds show the same text), and how an
approval is raised (the host creates it in the real `PermissionStore`, as `InternalController` does
when a hook asks).

## Run

```bash
# rootless Postgres on 127.0.0.1:54329, dotnet 10, chromium-headless-shell, Codex 0.167.0 in $CLIS
# (skills: rootless-postgres-backend-tests, rootless-chromium-dotnet-proof)
dotnet build host/host.csproj -o <host-bin>
ConnectionStrings__Postgres="Host=127.0.0.1;Port=54329;Username=postgres;Database=postgres;Pooling=false" \
  AGENT_PORT=27691 HOST_PORT=8081 dotnet <host-bin>/host.dll &
(cd ../../frontend && npx vite --port 5173 --strictPort) &                 # this branch
(cd <worktree of main>/frontend && npx vite --port 5174 --strictPort) &     # before
CLIS=<clis> PLAYWRIGHT_CORE=<browser-runtime>/node_modules/playwright-core CHROME=<chrome-headless-shell> \
  node browser-proof.mjs <out dir>
```

The session agent loads `node-pty` from `/opt/session-agent/node_modules` (`SESSION_AGENT_MODULES`
overrides it). Screenshots and logs go to the out dir; keep them out of the repository.

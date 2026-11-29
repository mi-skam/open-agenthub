# Agent capability prompt proof (#585)

Shows what a fresh session's agent is told about AgentHub's built-in tools, by recording the model
requests the real pinned CLIs send. Everything on the path is real — the runtime's `entrypoint.sh`
with the MCP startup policy, `common/server.js` with the agent's driver, the pinned CLI in the
session agent's PTY (an interactive session, the default) and the in-pod MCP servers — except the
hub (`../OpenClawBuiltinMcpProof/hub.mjs`, a stand-in for the `/internal/sessions/{id}` callback
API) and the model (`model.mjs`, which answers "done" and writes every request body to disk).

Claude, Codex and OpenCode reach the mock as a custom model endpoint, the way a session on a
self-hosted model does. OpenClaw takes no custom endpoint, so `openclaw-wrapper.sh` points its
default model at the mock right before the agent turn and changes nothing else.

Each run sends two turns: the session's prompt, and 60 s later a priority fleet message that the
session agent types into the same PTY. The second shows what the agent has once every MCP server
has connected; the first is what a session starts with.

## Run

In a session pod (no docker, no root), with the pinned CLIs (versions from each Dockerfile)
installed into one prefix:

```bash
npm install -g --prefix "$S/gp" @anthropic-ai/claude-code@<v> @openai/codex@<v> opencode-ai@<v> openclaw@<v>
curl -fsSL -o "$S/bin/proot" https://proot.gitlab.io/proot/bin/proot && chmod +x "$S/bin/proot"
tests/AgentCapabilityPromptProof/run-matrix.sh . "$S" "$S/gp"            # all agents, open + blocked
tests/AgentCapabilityPromptProof/run-local.sh . "$S" "$S/gp" Codex blocked  # one run
```

For the baseline, copy this directory into a checkout of the older revision and run it there
(`SCENARIOS=open`). Logs and the recorded requests land in `$S/results585/`, outside the
repository. `PROOF_MODE=autonomous` runs the non-interactive path instead.

`run-local.sh` binds the image paths with proot and replaces `/tmp` and `/secrets` with scratch
directories: the session pod's own agent keeps `/tmp/agenthub-mcp.json`, and `/secrets/claude`
holds the pod's real login, which `claude/entrypoint.sh` would otherwise copy into the rig.

## Scenarios

- `open`: browser, sessions (with containers), files and network enabled, nothing blocked.
- `blocked`: the same with `AGENTHUB_BLOCKED_MCP_SERVERS=["agenthub_browser"]`, as the MCP
  sharing policy (#516) sets it.

Both carry the owner system prompt `OWNER-MARKER-585: answer in one word.`

## What to look for

`check.mjs` prints one `RESULT` line for the first and the last agent turn (the requests that
carry the owner's prompt):

- `capabilityBlock`, `blockSecretRequest`: the `# AgentHub session` block is in the request.
- `ownerPrompt`: the owner's own system prompt is still there.
- `instructionsBrowser` … `instructionsNetwork`: that server's MCP `instructions` reached the model.
- `blockBrowserLine` / `instructionsBrowser` false in `blocked`: a blocked server is not mentioned.

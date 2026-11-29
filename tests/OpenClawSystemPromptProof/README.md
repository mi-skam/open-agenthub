# OpenClaw system prompt proof

Run in an AgentHub session pod with Node, npm, proot and the runtime's native
`node-pty` under `/opt/session-agent/node_modules`. Use a scratch directory
outside the repository for the mock's archives and entrypoint logs.

```sh
npm install -g --prefix "$scratch/oc" --ignore-scripts openclaw@2026.7.1-2
git archive v1.28.1 | tar -x -C "$released"
PROOT="$proot" node tests/OpenClawSystemPromptProof/proof.mjs "$released" "$scratch" "$scratch/oc" before
PROOT="$proot" node tests/OpenClawSystemPromptProof/proof.mjs . "$scratch" "$scratch/oc" after
```

The runner lays out each revision using the runtime Dockerfile, runs its real entrypoint
and checks the system and user messages received by a loopback model. The launcher changes
the selected model immediately before the real CLI runs. Interactive mode goes through the
session agent's PTY and autonomous mode uses its ordinary child process. The synthetic key
and isolated home and secrets directory keep provider credentials out of both runs.

The release must omit the owner marker in both modes. The fix must send it once in the
system message alongside OpenClaw's own tool instructions and the enabled Files guidance.
The Browser guidance must be absent when startup policy blocks that server. For the removal
case, the runner serves a state archive containing a stale managed prompt and environment overrides.
It verifies that the entrypoint restored the state, removed the obsolete file, and sent neither
owner marker.

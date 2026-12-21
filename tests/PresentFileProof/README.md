# present_file by path — real-path proof (#695)

`present.mjs` starts one copy of the in-pod `agent-runtime/files/server.mjs` over stdio, exactly
as an agent CLI does, and calls `present_file` against the backend the session itself talks to:
it inherits `AGENTHUB_CALLBACK_URL` and `AGENTHUB_CALLBACK_TOKEN` from a running session pod. No
stand-in backend, no fake client. It never prints the token or a url, only the tool results.

Run it inside a session pod (it adds a handful of small files to that session's Files):

```bash
# baseline: the runtime on unchanged main
git archive origin/main agent-runtime/files | tar x -C <scratch>/main-rt
node tests/PresentFileProof/present.mjs <scratch>/main-rt/agent-runtime/files/server.mjs \
  /workspace/.agenthub/files/proof695-main main695
# candidate: this checkout
node tests/PresentFileProof/present.mjs "$PWD/agent-runtime/files/server.mjs" \
  /workspace/.agenthub/files/proof695-fix fix695
```

The sample directory must be under `AGENTHUB_WORKDIR` or the managed files root
(`/workspace/.agenthub/files`); the server refuses any other source. `RUNTIME` defaults to
`/opt/session-agent`, where the image keeps the MCP SDK.

Cases: PNG, PDF and HTML by path; the same PNG twice; by id twice; display names with `:` and
with `"|<>?*`; a display name without an extension; one with the wrong extension; an unknown id.
The last line lists the names and types the backend stored, which is where an extensionless
name shows up as `application/octet-stream` — presented, but with nothing to preview.

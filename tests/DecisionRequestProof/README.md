# decision_request end to end (#613)

A real pinned CLI calls `decision_request` through the real in-pod `agenthub_sessions` MCP server.
The calls go to the real backend controllers on a real Postgres. People answer over the real HTTP
API with roles taken from real session shares.

| Piece | What runs |
|---|---|
| Hub | `Host/`: `InternalController` (callback-token auth) and `DecisionsController`, `PostgresDecisionRequestStore`, `PostgresSessionStore`, `SessionShareStore` + `SessionAccessService` (licence stubbed on), `DecisionRequestService`. The sign-in is a stand-in: the `X-Proof-User` header names the user. Relays are a recording notifier and observer that print to the host log. |
| Sessions | `s-claude` and `s-codex`, owned by `alice`. `carol` is a Collaborator and `victor` a Viewer (direct shares). `mallory` has no access. |
| MCP | `agent-runtime/sessions/server.mjs` of the checkout under test, over stdio. Codex gets the block that `codex/mcp-config.js` (`MCP_CONFIG_JS`) generates. |
| CLI | the pinned Claude Code (`claude -p`) or Codex (`codex exec`) |
| Model | `model.mjs`: a scripted mock. It loads the deferred tool (Claude: `ToolSearch`, Codex: `tool_search`), calls `decision_request`, and then repeats the tool result. |

`proof.mjs` checks the following:
- the request reaches the owner's inbox with its options, urgency and multi-line context;
- the session is flagged as waiting;
- a viewer sees the request but gets 403 when answering;
- a stranger gets 404 and does not have it in their inbox;
- the collaborator answers after `ANSWER_AFTER` seconds, and the owner's later answer gets 409;
- the CLI's tool result carries the collaborator's answer and name;
- the history records who answered, where and when;
- the waiting flag is cleared.

## Run

```sh
# dotnet 10 and Postgres 15 rootless: see the rootless-postgres-backend-tests skill
createdb -h 127.0.0.1 -p 54329 -U postgres proof613
dotnet build tests/DecisionRequestProof/Host -o $S/host
ConnectionStrings__Postgres="Host=127.0.0.1;Port=54329;Username=postgres;Database=proof613" dotnet $S/host/Host.dll &
npm i --prefix $S/clis @anthropic-ai/claude-code@<claude/Dockerfile pin> @openai/codex@<codex/Dockerfile pin>
mkdir -p $S/rt && cp -r agent-runtime/sessions $S/rt/ && ln -s $PWD/agent-runtime/session-agent/node_modules $S/rt/node_modules
node tests/DecisionRequestProof/model.mjs 18613 $S/out &      # restart with a fresh out dir per run
AGENT=claude RUNTIME=$S/rt CLI_BIN=$S/clis/node_modules/.bin OUT=$S/out ANSWER_AFTER=75 node tests/DecisionRequestProof/proof.mjs
AGENT=codex  RUNTIME=$S/rt CLI_BIN=$S/clis/node_modules/.bin OUT=$S/out MCP_CONFIG_JS=agent-runtime/codex/mcp-config.js \
  ANSWER_AFTER=75 node tests/DecisionRequestProof/proof.mjs
```

## In Chromium (#613 part B)

`browser.mjs` answers from the real web app while the CLI waits (`proof.mjs` with
`ANSWER_BY=browser ANSWER_AFTER=0`). The host listens on `PROOF_URL` (8081: a session pod already
has its own server on 8080). Vite runs with `vite.proof.config.mjs` from this directory so `/api` reaches it.
Requests without `X-Proof-User` act as the user last chosen with `POST /__as/{user}`. The script
seeds a tool approval on the other session, then:
- a viewer gets the decision without controls and is not shown the approval;
- the owner sees the question, context, urgency, deadline and order, and the sidebar count;
- on a phone the answer buttons are full-width 44 px targets;
- keyboard only: `a` allows the approval and `2` answers the decision;
- afterwards the list and the count are empty, and the page has no errors.

```sh
cd frontend && npx vite --config ../tests/DecisionRequestProof/vite.proof.config.mjs --host 0.0.0.0 --port 5173 --strictPort &
CDP=http://<browser pod>:9222 APP=http://<this pod>:5173 HOST=http://127.0.0.1:8081 OUT=$S/out \
  NODE_PATH=<dir>/node_modules node tests/DecisionRequestProof/browser.mjs   # playwright-core there
```

`WAIT_MINUTES` (model) sets the tool's `waitMinutes`. `EXIT_WAIT_MS` (proof) sets how long the
script waits for the CLI after the answer. The script prints one `RESULT {...}` line.

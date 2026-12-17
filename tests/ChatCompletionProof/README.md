# Owner chat completions

Use an isolated empty Postgres database, .NET 10 and the pinned Claude and Codex
executables on PATH. The Codex installation must include the runtime's managed
requirements.toml and hooks. Install agent-runtime/session-agent dependencies first.
Run from the repository root in separate shells.

```sh
COMPLETION_PROOF=1 ConnectionStrings__Postgres='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof656' dotnet run --project tests/DecisionRequestProof/RelayHost
node tests/DecisionRequestProof/model.mjs 18613 /tmp/model656
node tests/ChatCompletionProof/proof.mjs
```

The relay host runs real authenticated controllers, stores, poller, Socket Mode,
outbound clients and completion worker. The chat APIs, identity, terminal WebSocket
and model are local stand-ins. The terminal input is passed to the pinned CLIs in
print/exec mode with interactive hooks enabled. A separate question callback models
a successful relay answer. For unattended runs the real session runtime starts the CLI,
uploads the native transcript and reports its exit. An invalid option exercises startup
failure after success. The proof also replays terminal callbacks concurrently with a masking sentinel and sends a delayed idle after each turn.
No live chat accounts, model credentials or cluster are needed.

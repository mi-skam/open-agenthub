# Notify hook transcript root proof (#748)

The chat-relay hooks (`agent-runtime/common/turn-notify-hook.mjs` for Codex and Cursor,
`agent-runtime/claude/hooks/notify-hook.sh` for Claude) read the last assistant message from the
`transcript_path` in their payload and post it to the owner's chat. This proof checks which files
they will read.

It runs the real pinned Codex and Claude Code once each against a mock model, so their own
transcripts exist where the CLIs really put them, then runs each hook as a process against a
callback server with five `transcript_path` values: the real transcript, a file outside the home,
the same file through `<home>/../`, a file symlink inside the home, and a directory symlink inside
the home. The real transcript must be relayed; the other four must not.

```bash
mkdir clis && (cd clis && npm init -y && npm i @openai/codex@<pinned> @anthropic-ai/claude-code@<pinned>)
# before: main's copies of the two hooks; after: the branch's
node proof.mjs agent-runtime/common/turn-notify-hook.mjs agent-runtime/claude/hooks/notify-hook.sh clis/node_modules/.bin
```

The pinned versions are the `ARG`s in `agent-runtime/{codex,claude}/Dockerfile`. Nothing is
written outside a temporary directory, which the script removes.

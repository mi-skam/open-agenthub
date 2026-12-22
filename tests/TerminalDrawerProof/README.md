# Inline terminal and shell (#726)

Use the local identity, real backend and HTTPS Vite setup from
[ComposerStopProof](../ComposerStopProof/rig.sh). Create an interactive terminal session
and an interactive chat session as alice, as in [ConversationFindProof](../ConversationFindProof/README.md).
Start [live-agent.sh](../ComposerStopProof/live-agent.sh) for the corresponding session
with the pinned CLI on PATH. Run the two modes separately if only one agent can listen
on the local agent port. Use a disposable Chromium profile and install playwright-core
on NODE_PATH. Keep OUT outside the checkout.

```sh
export CDP=http://localhost:9222 UI_HOST=127.0.0.1 OUT="$HOME/drawer-shots"
mkdir -p "$OUT"
SIDE=before SESSION="$terminal_id" node tests/TerminalDrawerProof/drawer.cjs
SIDE=before CHAT="$chat_id" node tests/TerminalDrawerProof/drawer.cjs
```

Serve main for before, then the branch for after and repeat with SIDE=after.
The script captures the open drawer in both themes at 1440 and 390. It compares
conversation and composer positions, uses mouse or emulated touch, and checks
keyboard focus and Escape input on the live terminal socket.

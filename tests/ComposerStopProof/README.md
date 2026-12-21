# Stop only while a turn runs (#686)

Proves, against a real backend and a live agent turn, that the composer's Stop button:

- is not visible at an idle prompt, and is out of the tab order and the accessibility tree;
- appears right after a message is sent (the turn starts) and is hit-testable;
- disappears when the turn ends;
- never moves any other control in the row, the row itself or the text field (left, top, width),
  in either direction;
- hands keyboard focus to the text field when it hides while focused (`FOCUS=end|space`).

The same run checks that Send is the up-arrow with its accessible name and that every row control
passes the hit test from `../WorkspaceFrameProof/composer-controls.cjs` (44 px on touch, 24 px
with a mouse). Both composers are covered: the Workspace of a terminal session
(`WorkspaceComposer`) and a chat-mode session (`WorkspaceStream`).

## Rig

```bash
tests/ComposerStopProof/rig.sh <pod-ip>          # Postgres, kube-apiserver, backend (OIDC), Vite over https
node ~/rig/run/api.mjs alice POST /api/sessions '{"agent":"claude","mode":"interactive","autoApprove":true,"uiMode":"terminal"}'
tests/ComposerStopProof/live-agent.sh <sessionId> # real server.js + real Claude CLI, mock model
```

The backend dials the session's pod at 127.0.0.1:7699, where `live-agent.sh` runs the branch's
`common/server.js` with the pinned Claude Code CLI and its real hooks. The mock model answers each
prompt with a Bash tool that sleeps 10 s, so each turn lasts about 11 s. Auto-approve is on, so
the Bash call doesn't wait for approval. A chat-mode session (`"uiMode":"chat"`) runs the same
CLI in stream-json mode. Only one live agent can run at a time.

## Run

```bash
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> KIND=terminal OUT=<dir> SIDE=after \
  node tests/ComposerStopProof/stop-lifecycle.cjs
```

`WIDTHS=1440` or `SCHEMES=dark` narrow the run. `FOCUS=end` sends with Enter, Tabs to Stop and
waits for the turn's end; `FOCUS=space` then presses Space on Stop to interrupt. Both require focus
in the text field afterwards. For each of 1440×900 (mouse) and 390×844 (touch)
in light and dark, the script writes three screenshots (idle, running, ended) and a JSON report
with the time from send to Stop visible and to Stop hidden, Stop's attributes, and the row
positions. With `SIDE=before` against main, it reports the disabled Stop at idle as a failure.
The script exits non-zero when any check fails.

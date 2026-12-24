# JavaScript dialogs through the viewer and agent

Follow steps 1–3 of [BrowserPopoutProof](../BrowserPopoutProof/README.md).
Install the session-agent dependencies too. Use a fresh runtime and keep other
automation clients disconnected because a client without a dialog listener can
answer on its own.

- Set SHOTS to an existing directory outside the repository. Run
  `node tests/BrowserDialogProof/viewer.mjs`. With the original supervisor and
  viewer run the same script with `--before` to check automatic dismissal.
  VIEWER and ORIGIN optionally select the viewer CDP endpoint and Vite origin.
  The script mounts BrowserPane over VNC, opens dialogs from the remote page,
  answers from the pane and checks page results, focus and control sizes.
- Run `node tests/BrowserDialogProof/agent.mjs`. It launches the browser MCP
  over stdio with the normal image directory layout, drives a loopback page,
  checks all four dialog types and rejects previous IDs.

The local proof host uses the real callback controller with a fixed session and
test token in place of pod authentication. It does not exercise a deployed cluster.

The viewer intercepts the example host locally. It checks the full accessible
name of a nested frame's dialog, visual truncation on a narrow screen, and
the host in the leave-site question. The agent checks the loopback origin
including the fixture port on every dialog.

# Clipboard targeting with playwright-core 1.66 (#740)

playwright-core 1.66 enables `Emulation.setFocusEmulationEnabled` on every tab it attaches to,
`noDefaults` or not. The agent runtime moved to 1.66.1 (#721), so in a pod the browser MCP's
connection made every tab report focus, and the supervisor's clipboard paste and copy went to the
initial blank tab. The decision is in `docs/browser-reliability.md`.

## Setup

Rootless Chromium and Xvfb as in the `browser-test-load-flake-proof` skill. Then
`npm ci` in `browser-runtime` and in `agent-runtime/session-agent` (locally `--ignore-scripts` is
enough for these tests), `npx playwright-core install chromium` in `browser-runtime`, and set
`DISPLAY` and `AGENTHUB_TEST_BROWSER_EXECUTABLE` (Playwright's full Chrome, as CI does).

## What to run, from `browser-runtime/`

- `node ../tests/ClipboardFocusProof/emulation.mjs`: raw CDP, no Playwright. Focus follows the
  last `setFocusEmulationEnabled` from any session; visibility stays with the session that
  enabled it until that session detaches. This is why the supervisor switches focus emulation
  off before each read, and why it cannot rely on visibility.
- `node ../tests/ClipboardFocusProof/active-order.mjs`: with a 1.66 client attached every tab is
  `visible`, while `/json/list` keeps the last-activated tab first. That is the fallback order.
- `node --test test/clipboard-real.test.mjs`: the regression test, with the agent side on
  `agent-runtime/session-agent`'s own playwright-core.

## Before/after (Chromium 161, chromium-1260)

| Supervisor | Agent client | Result |
|---|---|---|
| main: browser-runtime 1.65.2 | session-agent 1.66.1 | first paste fine; after the agent connects the paste reads back `''` |
| main: browser-runtime 1.65.2 | browser-runtime 1.65.2 (main's test) | passes: the blind spot |
| #740: 1.66.1, unchanged supervisor | session-agent 1.66.1 | first paste reads back `''` |
| this change: 1.66.1 | session-agent 1.66.1 | both real tests pass, 5 of 5 runs |

To reproduce the "main" row, copy this branch's `test/clipboard-real.test.mjs` into a detached
main worktree and run its first test there.

## Not covered

A viewer's real tab click through VNC: the tests activate tabs over CDP (`bringToFront`), which
updates the same last-activation time the fallback reads.

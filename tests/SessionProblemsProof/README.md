# Session problems (#666)

Use the local OIDC backend and signed-in owner tab from ../WorkspaceFrameProof. Start a running
interactive terminal session with the kubelet stand-in. In the disposable proof database set
`UPDATE sessions SET provider_switch_pending=true WHERE id='<session id>'` to hold the pending
state still for comparison. This tests the status read, not the replacement worker.

Run `WS=<path to ws> node agent.cjs` instead of the live agent on port 7699. The real backend
proxies the fixture's persistence and failed handover frames. No live credentials are needed.
With the owner signed in and Workspace selected, serve the baseline and then the branch on the
same port. Run from this directory for each, changing SIDE to after for the second pass.

```sh
CDP=<endpoint> UI_HOST=<host> SESSION=<id> OUT=<existing-directory> SIDE=before node shots.cjs
```

The script measures the conversation, bar and button targets in both themes and widths. The
second pass also opens the problems with Enter, checks Escape and focus return, then opens and
cancels the pause confirmation after cycling focus in both directions. Keep captures outside git.

For the final write check, set the same database flag back to false, then run
`node pause.cjs` with the same CDP, UI_HOST and SESSION. This cancels once, confirms once,
and expects exactly one successful pause request. It leaves the disposable session paused.

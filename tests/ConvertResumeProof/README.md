# Convert-and-resume proof (#669)

An autonomous Claude session converted to interactive: does the Workspace follow the resumed
conversation, and do composer messages show up as turns? `rig.cjs` runs the real
`common/server.js` with the pinned Claude Code twice on one home directory, as two pods would:

1. `AGENTHUB_MODE=autonomous` until the run ends; the state archive it uploads is captured by a
   stand-in hub.
2. The home is emptied and the archive unpacked the way `entrypoint-common.sh` does. An
   interactive server resumes (`AGENTHUB_RESUME=1`, `AGENTHUB_STATE_RESTORED=1`) and two
   messages are sent as the Workspace composer sends them (bracketed paste, then Enter).

It follows `/agenthub/transcript` as `LiveTranscriptReader` does and prints one `RESULT` line:
the transcript ids the pod reported, whether a `Conversation cleared` record appeared, the
user/agent rows the Workspace would render, and the turns the mock model was asked for.

The pod's hooks (`mcp-policy-hook.sh --settings`) and the agenthub-fleet mod are loaded as the
entrypoint loads them. Substitutions: a mock Messages API (API-key mode, no login), a stand-in hub
that answers policy and status callbacks and returns 404 for the stored transcript.

```sh
S=<scratch dir outside the repository>
(cd agent-runtime/session-agent && npm ci --ignore-scripts)
R=$S/rig WT=$PWD/agent-runtime tests/ConvertResumeProof/build.sh   # again after every change
cd $S/rig && R=$PWD node <repo>/tests/ConvertResumeProof/rig.cjs
```

Options: `RT_AUTO=<rt dir>` runs the autonomous pod on another runtime build (a release's
`agent-runtime`, laid out by `build.sh`); `GENERATION=0` resumes without the native checkpoint
requirement, as a session that was never provider-switched does; `BEFORE=/compact` types a
command before the two messages; `UI_MODE=chat` resumes in chat mode.
`AUTO_WORKDIR=parent` starts the autonomous pod one directory above the converted one, as
`/workspace` and `/workspace/repo`: the layout that reproduces #669. `HOLD=1` stops after the
resume and leaves the converted session agent running for the browser.

## Browser: the Workspace after the conversion

`browser.sh` resumes the session with `HOLD=1`, then starts the proof host from
`tests/CodexLiveProof/Host` (the real `LiveTranscriptReader` + `SessionTranscripts.PageAsync`),
`hub.mjs` (canned answers, conversation forwarded to the host, terminal socket proxied to the
session agent) and Vite, and runs `browser.mjs`: two messages from the Workspace composer, then
the conversation rows, the pending rows and screenshots at 1440 and 390 px into `$R/shots`.

```sh
dotnet build tests/CodexLiveProof/Host -o $S/host-bin
R=$S/rig TAG=fix HOST_BIN=$S/host-bin tests/ConvertResumeProof/browser.sh
```

Chromium needs the libraries from the rootless Chromium setup (`LD_LIBRARY_PATH`,
`FONTCONFIG_FILE`, `LANG=C.UTF-8`).

## Measured (Claude Code 2.1.319, 2026-12-19)

| Runtime | Directories | Workspace |
|---|---|---|
| main / v1.33.0 | same | both messages and replies shown |
| v1.30.0 or v1.32.0 run, v1.33.0 resume | same | both messages and replies shown |
| main | `parent` | old turns, **Conversation cleared**, nothing after; both messages stay "sent, waiting for the agent to take it"; the CLI's file has both turns and replies |
| branch | `parent` | both messages and replies, no divider, pending rows gone |
| branch, main's driver | `parent` | the same (the session agent's wait alone covers it) |
| branch | same, `BEFORE=/clear` | one divider, then the new conversation |

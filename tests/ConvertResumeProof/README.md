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

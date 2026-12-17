# Long-history proof (#620)

Before/after measurements of opening long sessions, and a resume of a long session, against
the real backend. Results are in `docs/transcripts.md` and in the pull requests. Generated
output (JSON, screenshots) is not committed.

| Piece | What runs |
|---|---|
| Backend | the real `AgentHub.Api` (insecure dev auth), held to the chart's limits: one CPU (`taskset -c 0`, `DOTNET_PROCESSOR_COUNT=1`) and `DOTNET_GCHeapHardLimit=0x18000000` (384 MiB, what .NET takes from a 512 Mi container) |
| Database, object storage, Kubernetes | real Postgres, a real S3-compatible server, a real kube-apiserver; `tests/SessionResourcesProof/kubelet.mjs` stands in for the kubelet |
| Pod | the branch's real `agent-runtime/common/server.js` with the real Claude driver (`live.mjs`); the CLI is a stand-in that sleeps |
| Browser | Chromium (Playwright headless shell) on the built web app served by `vite preview`, which proxies `/api` |

The rig setup (Postgres, object storage, kube-apiserver, Chromium libraries) is the one in
`tests/SessionResourcesProof/README.md`. Start the backend with `AgentHub__AgentPort=7699`,
because this session's own agent listens on 7681.

1. `node generate.mjs claude 2400 claude2400.jsonl` (and `codex`, other turn counts). This writes
   a transcript in the pinned CLIs' line shapes. Six tool calls with 6 KB of output per turn
   gives about 80 KB per turn, so 2,400 turns is 190 MB.
2. `node seed.mjs Claude claude2400.jsonl` creates a session and stores the file exactly as a
   pod does: whole to object storage through the pod's presigned URL, tail and scrollback
   through the callback endpoints. It then pauses the session. Needs `KUBECTL` and
   `KUBECONFIG_ADMIN`.
3. For a running session, create one, then `node live.mjs <repo> <id> claude2400.jsonl`.
4. `node measure.mjs <backend-pid> <label> name=id ...` reads with a fresh backend per build:
   three first pages per session, the resume endpoint, and eight concurrent viewers. It also
   reports the backend's peak RSS.
5. `node browser.mjs <chrome-headless-shell> workspace <id>... --earlier 2 --shots <dir>` reports
   time to the newest message, bytes fetched, rendered entries and "Load earlier" timings.
6. `node resume.mjs <repo> <id> claude2400.jsonl 0.9` resumes the session through the API. It
   starts its pod with 90 % of the file restored, and checks that the agent's catch-up (#146)
   produces the original file byte for byte.

7. `node render.mjs <chrome-headless-shell> <id> <transcript-file-of-live.mjs> <clicks>` follows a live
   session with N "Load earlier" clicks done first. It appends a turn per second and reports when
   each turn is on screen and the main-thread long tasks meanwhile.

**Stored history bound and trim (#620, second part).**

- Trim pass: start two backends on one database, the second with
  `'{"ASPNETCORE_URLS":"http://127.0.0.1:8081"}'`, and leave `AgentHub__HistoryTrimExisting` on.
  About two minutes later one log has "Trimmed the stored transcript of session …" and the pass
  counts, and the other has "another replica is running one". A session whose pod exists, such as
  one followed by `live.mjs`, is counted as busy and is not touched. Restart for a second pass:
  everything is within the window.
- Pod upload: `UPLOADS=1 node live.mjs …` hands the stand-in the pod's own presigned transcript
  URL. After the first 30-second tick, the object is the window, starting with
  `{"type":"agenthub_history_trimmed"}`.
- Resume of a trimmed session: `resume.mjs … 0.98` with the branch's repo (catch-up appends,
  file identical). With an older runtime's repo the verdict is "archive is current". With
  `0.9` on a 190 MB file, more is missing than the window holds, and the archive is kept.

`pg` and `playwright-core` are resolved from this directory (`npm i pg playwright-core`).

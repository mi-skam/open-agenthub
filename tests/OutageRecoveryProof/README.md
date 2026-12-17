# Outage recovery proof (#621)

Run the `install-smoke` workflow by hand with `prove_outage_recovery=true` on the feature branch. It
builds the branch's backend and the pinned Claude/Codex runtimes, installs the chart on a disposable
k3s worker, and runs `prove.sh`. That script reuses the provider replacement proof's wrapper images and
recording model (`tests/ProviderSwitchProof`). The keys are synthetic. The CLIs, entrypoints, backend,
Postgres, object storage, Kubernetes API and kubelet are real.

Two backend replicas run against one database. Then:

1. A Claude session and a Codex session each answer a first turn. A third Claude session has its CLI
   killed with SIGKILL, and its session agent reports `Failed` (#535). The kill runs on the node,
   so the failure injection also works on older runtimes that deny in-pod signals. The
   script finds the agent container's PID 1 (the session agent) through `crictl inspect` and
   signals only its `claude` child, by exact host pid. A scheduled session runs every minute.
2. After a periodic state archive, `k3s-killall.sh` kills k3s, containerd and every container on
   the node. Backends and the database go down too. k3s starts again 200 s later.
3. Checks:
   - Both sessions are `Running` again in a new pod, and the API never showed them `Failed`.
   - A new owner turn, sent as a plain inbox message (`POST /api/sessions/{id}/messages`), reaches
     the model together with the turn from before the outage. Should a resumed session hold the
     message (the behaviour #643 fixed), the log says `PLAIN MESSAGE NOT DELIVERED` and the turn is
     typed into the terminal instead, so the recovery is still checked; the final line names it.
   - The self-failing session stays `Failed`, without a pod or an interruption row.
   - Each restored session has exactly one recorded attempt, and one restart log line across both
     replicas.
   - The every-minute schedule starts no burst of missed runs.

The runner must have `kernel.apparmor_restrict_unprivileged_unconfined=1` before installation
and after restart. The workflow never writes it. Compare the same checkout with `installer_ref`
set to the website revision before the k3s update and then to the candidate revision. Set
`block_k3s_channel=true` on both runs to exercise the pin. The replacement Postgres container
must be ready and out of recovery within the 90-second polling window. A 15-second SQL timeout
bounds a forced checkpoint so a missed signal cannot hide behind the periodic checkpoint.
On failure inspect the kernel journal for denied signals to the stacked peer (#642).

The script kills the whole node, so it refuses to run outside a `workflow_dispatch`. Record the run
link and its numbers in the PR. Do not commit generated logs.

# Outage recovery proof (#621)

Run the `install-smoke` workflow by hand with `prove_outage_recovery=true` on the feature branch. It
builds the branch's backend and the pinned Claude/Codex runtimes, installs the chart on a disposable
k3s worker, and runs `prove.sh`. That script reuses the provider replacement proof's wrapper images and
recording model (`tests/ProviderSwitchProof`). The keys are synthetic. The CLIs, entrypoints, backend,
Postgres, object storage, Kubernetes API and kubelet are real.

Two backend replicas run against one database. Then:

1. A Claude session and a Codex session each answer a first turn. A third Claude session has its CLI
   killed with SIGKILL, and its session agent reports `Failed` (#535). The kill runs on the node,
   not inside the pod: a signal from a process exec'd into the pod is refused with EACCES. The
   script finds the agent container's PID 1 (the session agent) through `crictl inspect` and
   signals only its `claude` child, by exact host pid. A scheduled session runs every minute.
2. After a periodic state archive, `k3s-killall.sh` kills k3s, containerd and every container on
   the node. Backends and the database go down too. k3s starts again 200 s later.
3. Checks:
   - Both sessions are `Running` again in a new pod, and the API never showed them `Failed`.
   - A new owner turn reaches the model together with the turn from before the outage.
   - The self-failing session stays `Failed`, without a pod or an interruption row.
   - Each restored session has exactly one recorded attempt, and one restart log line across both
     replicas.
   - The every-minute schedule starts no burst of missed runs.

The script kills the whole node, so it refuses to run outside a `workflow_dispatch`. Record the run
link and its numbers in the PR. Do not commit generated logs.

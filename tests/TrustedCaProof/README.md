# Trusted CA in agent, helper and browser containers (#593)

Proves that `agent.trustedCaConfigMap` makes the organisation's CA trusted in the agent container
(curl, git, Python urllib/requests, pip, Node), in the git-clone init container, in helper
containers and in the browser's Chromium — and that public HTTPS keeps working. Generated output
is not committed; the PR has the numbers.

| File | What |
|---|---|
| `make-ca.sh` | throwaway private CA + server certificate for the given DNS names |
| `https-server.py` | HTTPS page (`TRUSTED-CA-OK`) and a dumb-HTTP git repository (`/repo.git`) |
| `Spec/` | runs the REAL factories with the setting on and writes their scripts, variables and the browser pod (with and without the policy) |
| `tool-matrix.sh` | inside a container: every tool against the private-CA site and a public one, without and then with the variables |
| `cabuild.sh`, `browser-probe.sh` | the same checks as helper containers (`container_run`) in a session, without a cluster of your own |
| `k3s-setup.sh`, `proof.mjs` | end to end on a real kubelet with the branch's backend |

## End to end on k3s

1. k3s in a rootless QEMU guest and Postgres on 127.0.0.1:54329 with a database `agenthub593`
   (skills `agenthub-real-kubelet-backend-rig`, `rootless-postgres-backend-tests`). Pre-pull
   `alpine/git:2.45.2`, `python:3.12-bookworm`, the agent runtime and the browser image in the guest.
2. `./make-ca.sh <rig> tlssrv.proof.svc tlssrv.proof.svc.cluster.local` then
   `KUBECONFIG=<admin> ./k3s-setup.sh <rig>`: the chart's objects rendered from this branch with
   `agent.trustedCaConfigMap=company-ca` (prints the name-scoped ConfigMap rule), the ConfigMap,
   and the HTTPS server as `tlssrv.proof.svc:443`.
3. `BROWSER_IMAGE=<browser image> dotnet run --project Spec -- <spec-dir> <rig>/ca.crt`.
4. Backend token kubeconfig in `~/.kube/config` (`kubectl -n agenthub create token agenthub-backend`),
   backend started with `Auth__InsecureDevMode=true`, `AgentHub__ClaudeAgentImage=<runtime image>`,
   `AgentHub__TrustedCaConfigMap=company-ca`, `Browser__Enabled=false`, session containers on
   (`HubId=agenthub`, `ClusterRoleName=agenthub-session-containers`).
5. `NODE_PATH=<dir with pg> node proof.mjs with <admin-kubeconfig> <spec-dir>`; restart the backend
   with `AgentHub__TrustedCaConfigMap=` and run `proof.mjs without …`.

The browser pods run in a namespace of their own: the backend's browser reconciler deletes a
browser pod in the sessions namespace that has no lease.

## Without a cluster

Start `https-server.py` as a helper (`python:3.12-bookworm`, port 8443, `SERVER_CRT`/`SERVER_KEY`/`PY`
in env) and a small file server helper; upload `Spec` output, `ca.crt` and the scripts; run
`cabuild.sh` in `alpine/git:2.45.2` (volumes at `/etc/agenthub/ca` and `/etc/agenthub/ca-bundle`),
then `tool-matrix.sh` with `ENV_FILE=agent-env.sh` in the agent runtime image and with
`helper-env.sh` in any helper image; `browser-probe.sh` in the browser image with an emptyDir at
`/etc/chromium/policies/managed`. A new helper may not reach another for its first second or two:
retry the first download.

## Inline bundle

Dispatch Quickstart install with `prove_backend_private_ca=true`. After the external map
upgrade, the OIDC proof switches to `trustedCa.pem`, compares the sessions map and backend
mount with the generated root, and checks both session settings. It runs `inline-browser.sh`
on the runner with Docker, the released browser image and the branch's policy generator.
Chromium must reject the private issuer before the policy and load discovery afterwards.

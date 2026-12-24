# Multi-line value for file secrets (#758)

What it shows, in real Chromium against the real backend: a secret delivered as a file reaches
the session's Kubernetes Secret with exactly the bytes the owner pasted or loaded, and an
environment-variable secret is unchanged.

| Piece | What runs |
|---|---|
| Backend | the branch's `AgentHub.Api` with `Auth__InsecureDevMode=true` on 127.0.0.1:8080 (`backend.mjs`) |
| Kubernetes | rootless kube-apiserver + etcd + controller-manager (skill `rootless-kube-apiserver-admission-proof`) with the chart's RBAC; the backend uses a TokenRequest token of `agenthub-backend` |
| Database | rootless Postgres 15 on 127.0.0.1:54329, database `agenthub758` |
| Browser | Playwright chromium-headless-shell, real clipboard (`Ctrl+V`) and the real file input |

Steps, with `S` as a scratch directory outside the checkout:

1. Start the API server rig into `$S/k8s`, apply the chart's RBAC objects, copy a kubeconfig with
   the backend token to `~/.kube/config`.
2. Start Postgres and `createdb agenthub758`.
3. `dotnet build backend -c Release -o $S/api`, then `node backend.mjs $S/api/AgentHub.Api.dll $S`.
4. `npx vite --port 5173` in a `main` worktree's `frontend/`, `npx vite --port 5174` in the branch.
5. Make `playwright-core` resolvable next to `browser.mjs`, set `KUBECTL`, then
   `node browser.mjs <chrome-headless-shell> <out> base <admin-kubeconfig>` and the same with `branch`.

`branch` stores, through the UI: a PEM pasted into Settings → Secrets, a CRLF file with a byte
order mark and non-ASCII text loaded with **Load from file…**, a CRLF text pasted, an
environment variable typed, and a second PEM pasted into **+ New secret** in New session. It
starts the session with all five and compares sha256 of each value in the request body and in
`sessionsecrets-<id>` / `sessionenv-<id>` with the original. It checks the pod mounts the whole
file Secret at `~/.secrets` and reads the variable from `sessionenv-<id>`, touch targets
(24 px desktop, 44 px phone), the field and its primary action in one viewport, the tab order
after the field, and that no value is left in the page or in web storage. No value is printed.

Not shown here: the kubelet projecting the Secret into the running container as a file. That
step is unchanged by #758 and was proven with a real kubelet in ../InlineSecretProof (#691).

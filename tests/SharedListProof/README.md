# Recipient session list proof (#601)

Proves what a person sees after a session or a project is shared with them: the sidebar's
"Shared with me" group, Home, the Sessions page (grouped by project and by repository), the
Ctrl+K search, the desktop notification, and that both sharing and revocation reach an open page
without a reload.

`Program.cs` runs the production `SessionsController`, `SharingController`,
`SharedSessionsController`, `ProjectsController` and `ProjectSharingController` with the real
session, project, share, user and group stores on Postgres and `KubernetesSessionService` against
a rootless kube-apiserver (no kubelet: the seeded sessions are paused). Only the licence is a
stand-in, because sharing is Enterprise. The identity fixture from `tests/SessionSharingProof`
signs Bob in through the app's real OIDC client with PKCE; Alice acts through a host-only cookie
so the script can share while Bob's page stays open.

`proof.cjs` reads only Bob's rendered page. The desktop notification needs a hidden tab and a
granted permission, which a visible remote browser cannot produce, so those two browser facts are
stood in for; whether a notification is raised and what it says is the app's own code.

## Run

Prerequisites: .NET 10, Postgres on 127.0.0.1:54329 with a database `proof601`, the rootless
kube-apiserver with a namespace `sharing-proof`, `frontend` dependencies, `playwright-core`.
The session browser runs in another pod and needs a secure context for PKCE, so serve Vite over
HTTPS with a throwaway certificate for this pod's address.

```sh
IP=<this pod's address>
export PROOF_ISSUER=https://$IP:5173/__identity UI=https://$IP:5173
export PROOF_KUBECONFIG=<kubeconfig> SSL_CERT_FILE=<system bundle + throwaway CA>
export PROOF_TLS_KEY=<key> PROOF_TLS_CERT=<cert>
node tests/SessionSharingProof/identity.mjs &
dotnet run --project tests/SharedListProof/Host.csproj &      # prints the Platform project id
./frontend/node_modules/.bin/vite --config tests/SharedListProof/vite.config.mjs --host 0.0.0.0 --port 5173 &
CDP=<browser CDP endpoint> PW_MODULE=<playwright-core> PROJECT=<project id> SHOTS=<dir> \
  node tests/SharedListProof/proof.cjs
```

For a baseline, run the same script with Vite serving another worktree's `frontend`; the backend
is unchanged by #601.

Screenshots and logs are not committed; the PR records the results.

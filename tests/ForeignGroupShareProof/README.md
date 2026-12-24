# Sharing with a group you are not in — proof (#754)

`browser.cjs` drives the real app in Chromium against the branch's real backend in OIDC mode, with
identity-provider groups from the userinfo endpoint. Nothing on the request path is mocked:

| Piece | What runs |
|---|---|
| Backend | the real `AgentHub.Api` dll on 127.0.0.1:8080, built by `../EnterpriseGroupsProof/build-test-backend.sh` with a local test licence key (throwaway worktree, never committed); `start-backend.sh`, with `SHARE_VISIBILITY=member` for the restricted phase |
| Login | `identity.mjs`: real PKCE, RS256 tokens, userinfo with each user's groups |
| Frontend | the branch's Vite dev server (`../EnterpriseGroupsProof/vite.config.mjs`) |
| Database | real Postgres, a fresh database per phase; `psql` inserts the session rows (no pods start) |
| Kubernetes | the rootless API server from the `rootless-kube-apiserver-admission-proof` skill, namespace `agenthub-sessions`, because the sidebar's session list needs one |

```bash
createdb -h 127.0.0.1 -p 54329 -U postgres proof754
dll=$(tests/EnterpriseGroupsProof/build-test-backend.sh ~/p754)
export PROOF_DB='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof754'
PROOF_ISSUER=http://localhost:5173/__identity node tests/ForeignGroupShareProof/identity.mjs &
./frontend/node_modules/.bin/vite --config tests/EnterpriseGroupsProof/vite.config.mjs --host 127.0.0.1 --port 5173 &
KUBE_CONFIG=<rig kubeconfig> [SHARE_VISIBILITY=member] tests/ForeignGroupShareProof/start-backend.sh "$dll" ~/p754/bwork &
PHASE=all CDP=<browser_start cdpEndpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 \
  LICENSE_KEY=~/p754/licence-key.pem PSQL=<psql> OUT=<screenshot dir> PW_MODULE=<playwright-core> \
  node tests/ForeignGroupShareProof/browser.cjs
```

Users: alice shares and is in the identity-provider group "release" only. bob and erin are in
"ops". carol is in the AgentHub group "finance" (added by root in the run). dave is in no group.
root is the admin (`Ee:Admins`).

`PHASE=all` (backend default):

1. The group search: alice finds every group, her own first (`release`, `agenthub:finance`,
   `ops`); the answer is a list of names only; typing filters; dave and bob get 404 on alice's
   session; a name only mapped to a role is not offered; a group that does not exist and a share by
   a non-owner are refused.
2. In Chromium alice picks "ops · identity provider" by keyboard and shares as Viewer; the row is
   `ops:Viewer`; alice's memberships are unchanged.
3. bob sees the session via group ops as Viewer (`canWrite` false) and gets 403 on a
   Collaborator-only action (model switch); erin opens it; dave and carol do not; alice gains no
   access to bob's session. bob's "Shared with me" in Chromium shows "via group ops · identity
   provider".
4. alice shares another session with "finance · AgentHub" as Collaborator: carol gets exactly
   Collaborator, bob nothing.
5. Option rows are 44 px on a coarse pointer (390 px, touch emulation) and 29 px with a mouse; at
   both widths the list spans the whole recipient row (field, role, Add) and no suggestion text is
   cut (on a phone the group's kind is on its own line).

`PHASE=member` (`SHARE_VISIBILITY=member`): alice finds only "release", a share with "ops" is
refused (400) and bob gets nothing; root, an admin, still finds every group and can share with
"ops". `PHASE=before` against main only takes screenshots: the dialog offers alice's own group only.

Screenshots: `754-{before,after,after-typed}-{1440,390}-{light,dark}.png`, `754-owner-grant-*`,
`754-recipient-bob-*`, `754-member-1440-dark.png`.

# Sharing a session with a group — proof (#630)

`browser.cjs` drives the real app in Chromium against the branch's real backend in OIDC mode.
Groups come from the userinfo endpoint, so the proof can change a user's identity-provider groups
and take the provider down while that user is signed in. Nothing on the request path is mocked:

| Piece | What runs |
|---|---|
| Backend | the real `AgentHub.Api` dll on 127.0.0.1:8080, built by `../EnterpriseGroupsProof/build-test-backend.sh` with a local test licence key (throwaway worktree, never committed); `start-backend.sh` sets `Ee:Groups:Source=userinfo`, `RefreshSeconds=10`, `MaxStaleMinutes=0.5` |
| Login | `identity.mjs`: real PKCE, RS256 tokens, discovery with `userinfo_endpoint`; `POST /control` changes a user's userinfo groups or takes the endpoint down |
| Frontend | the branch's Vite dev server (`../EnterpriseGroupsProof/vite.config.mjs`, proxying `/api` to the backend and `/__identity` to the fixture) |
| Database | real Postgres; `psql` inserts three session rows for alice (no pods are started) |
| Kubernetes | the rootless API server from the `rootless-kube-apiserver-admission-proof` skill, namespace `agenthub-sessions`, because the sidebar's session list needs one |

```bash
createdb -h 127.0.0.1 -p 54329 -U postgres proof630                     # empty database per run
dll=$(tests/EnterpriseGroupsProof/build-test-backend.sh ~/p630)
export PROOF_DB='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof630'
PROOF_ISSUER=http://localhost:5173/__identity node tests/GroupSessionShareProof/identity.mjs &
./frontend/node_modules/.bin/vite --config tests/EnterpriseGroupsProof/vite.config.mjs --host 127.0.0.1 --port 5173 &
KUBE_CONFIG=<rig kubeconfig> tests/GroupSessionShareProof/start-backend.sh "$dll" ~/p630/bwork &
CDP=<browser_start cdpEndpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=~/p630/licence-key.pem \
  PSQL=<psql> OUT=<screenshot dir> PW_MODULE=<playwright-core> node tests/GroupSessionShareProof/browser.cjs
```

Users: alice owns the sessions and is in "ops · AgentHub" and the IdP groups "ops" and "release".
bob and carol are members of "ops · AgentHub". dave is in the IdP "ops" only. erin is in the IdP
"release".

What it shows, in order:

1. alice's share dialog offers "ops · AgentHub", "ops · identity provider" and
   "release · identity provider"; picking the first stores exactly the key `agenthub:ops`, and the
   owner sees the grant with its source.
2. dave, in the IdP group of the same name, sees nothing and gets 404 on the session; carol, a
   member, sees it in "Shared with me" ("via group ops · AgentHub") and opens it.
3. bob is signed in when alice shares a second session: it appears without a reload, and the
   desktop alert (#601, recorded in place of `Notification`) fires exactly once over three polls.
4. root removes bob from the group: both sessions leave his list live; carol keeps them.
5. A share with the IdP "release": erin loses it after the next refresh once the provider drops
   her, gets it back when re-added, keeps it through a provider outage until `MaxStaleMinutes`,
   then loses it (fail closed), and gets it back with the provider.
6. Deleting "ops · AgentHub" revokes its shares (no row left); a group created again under the name
   inherits nothing.
7. alice removes the IdP group share in the dialog; erin is out at once.

Access is checked twice: through the list (`/api/sessions/shared`) and through a per-session
endpoint that resolves `ISessionAccessService` (`/api/sessions/{id}/models`, 404 without access).

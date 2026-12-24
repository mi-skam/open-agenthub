# Add member type-ahead — proof (#753)

`browser.cjs` drives the real app in Chromium against the branch's real backend in OIDC mode.
Nothing on the request path is mocked:

| Piece | What runs |
|---|---|
| Backend | the real `AgentHub.Api` dll on 127.0.0.1:8080, built by `../EnterpriseGroupsProof/build-test-backend.sh` with a local test licence key (throwaway worktree, never committed); `start-backend.sh` |
| Login | `identity.mjs`: real PKCE, RS256 tokens; display names and emails differ from usernames ("Robert Jones", `r.jones@example.com` for `bob`), so a match by name or email shows as such |
| Frontend | the branch's Vite dev server (`../EnterpriseGroupsProof/vite.config.mjs`) |
| Database | real Postgres, a fresh database per run |
| Kubernetes | the rootless API server from the `rootless-kube-apiserver-admission-proof` skill, namespace `agenthub-sessions`, because the sidebar's session list needs one |

```bash
createdb -h 127.0.0.1 -p 54329 -U postgres proof753
dll=$(tests/EnterpriseGroupsProof/build-test-backend.sh ~/p753)
export PROOF_DB='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof753'
PROOF_ISSUER=http://localhost:5173/__identity node tests/GroupMemberPickerProof/identity.mjs &
./frontend/node_modules/.bin/vite --config tests/EnterpriseGroupsProof/vite.config.mjs --host 127.0.0.1 --port 5173 &
KUBE_CONFIG=<rig kubeconfig> tests/GroupMemberPickerProof/start-backend.sh "$dll" ~/p753/bwork &
PHASE=after CDP=<browser_start cdpEndpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 \
  LICENSE_KEY=~/p753/licence-key.pem PSQL=<psql> OUT=<screenshot dir> PW_MODULE=<playwright-core> \
  node tests/GroupMemberPickerProof/browser.cjs
```

`PHASE=before` against a main checkout only takes the screenshots of the old plain field.

What it shows (`PHASE=after`):

1. The candidate API: a non-admin gets 403, an identity-provider group 404; "JONES" finds Robert
   Jones and David Jonesson by display name, "r.jones@" finds bob by email, an existing member
   comes back marked, `%` matches literally.
2. In Chromium as root: suggestions on focus, the existing member listed as "already a member" and
   not pickable by click; typing narrows; ArrowDown and Enter pick Robert Jones, a second Enter adds
   him (checked in `managed_group_members`); he is then listed as a member.
3. On a coarse pointer (390 px, touch emulation) option rows, the field, Add member and Remove are
   44 px; with a mouse at 1440 px rows stay 29 px. Add member stays next to the field, the list
   spans that row and stays inside the members panel, and no name is cut (on a phone the name is
   on the first line, username · email on the second).
4. No page errors.

Screenshots: `753-{before,after,after-typed}-{1440,390}-{light,dark}.png`, `753-added-1440-dark.png`.

# Enterprise groups — proof (#602)

`proof.mjs` runs the real backend in OIDC mode three times against one database, once per group
source. Nothing on the request path is mocked:

| Piece | What runs |
|---|---|
| Backend | the real `AgentHub.Api` dll on 127.0.0.1:8602, built by `build-test-backend.sh` with a local test licence key in place of the official one (throwaway worktree, never committed) |
| Login | real JWT bearer validation against a local issuer in the script (127.0.0.1:9602): discovery, JWKS, RS256 tokens from a key that exists only in memory |
| ID token | signed by the same issuer, sent in `X-AgentHub-Id-Token` the way the app sends it |
| Userinfo | served by the same issuer; it can answer normally, hang (10 s), fail (500) or answer for another subject |
| Database | real Postgres; `psql` inserts one session row into the shared project (the backend cannot start pods without a cluster) |
| Kubernetes | none; the backend gets its own `HOME` with a kubeconfig that points nowhere |

```bash
createdb -h 127.0.0.1 -p 54329 -U postgres proof602            # empty database
dll=$(tests/EnterpriseGroupsProof/build-test-backend.sh ~/proof602)
PROOF_DB='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof602' PSQL=<psql> \
  LICENSE_KEY=~/proof602/licence-key.pem node tests/EnterpriseGroupsProof/proof.mjs "$dll"
```

What it shows, in order:

1. **accessToken** (default): no licence → 402 and no sync; with the licence the access token's
   groups are synced, and IdP groups named `agenthub:…` are dropped. An AgentHub group "finance"
   and the IdP "finance" are listed separately; an admin role and a project share on the AgentHub
   group reach its members and not the IdP group's; adding or removing a member takes effect on
   the next request; deleting the group revokes role and share, and a group created again under the
   name inherits neither.
2. **idToken**: `/api/config` asks for the ID token; its groups win over the access token's; another
   user's ID token, one for another client, or none at all give no groups (no fallback); a failure
   is not retried before the backoff.
3. **userinfo**: one call for five requests; a foreign `sub` is refused; a hanging endpoint holds a
   request for the timeout only and not again during the backoff, keeping the last groups; past
   `MaxStaleMinutes` the IdP groups are dropped while AgentHub groups stay; they return with the endpoint.

## Chromium

`browser.cjs` drives the real app in the session browser against the same test backend, now in
`idToken` mode: `identity.mjs` is a PKCE fixture whose access and ID tokens carry different
groups, Vite proxies `/api` to the backend and `/__identity` to the fixture, and the backend's
session list needs an API server (the rootless one from the `rootless-kube-apiserver-admission-proof`
skill; no kubelet). The browser runs in another pod, so the script relays its loopback origin
to this host (unchanged requests and responses) for the secure context PKCE needs.

```bash
export PROOF_ISSUER=http://localhost:5173/__identity PROOF_DB='Host=127.0.0.1;Port=54329;Username=postgres;Database=proof602b'
node tests/EnterpriseGroupsProof/identity.mjs &
./frontend/node_modules/.bin/vite --config tests/EnterpriseGroupsProof/vite.config.mjs --host 127.0.0.1 --port 5173 &
KUBE_CONFIG=<rig kubeconfig> tests/EnterpriseGroupsProof/start-browser-backend.sh "$dll" ~/proof602/bwork &
CDP=<browser_start cdpEndpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=~/proof602/licence-key.pem \
  PSQL=<psql> OUT=<screenshot dir> PW_MODULE=<playwright-core> node tests/EnterpriseGroupsProof/browser.cjs
```

It checks that every authenticated request of the app carries the ID token and that the backend
synced the ID token's groups rather than the access token's; that root creates an AgentHub group
and adds a member in *Admin → Usage limits & groups*, with the IdP group of the same name listed
separately and not deletable; and that alice's project share picker offers "finance · AgentHub"
(not the IdP "finance" she is not in) and stores the share under the group's key. Use an empty
database per run.

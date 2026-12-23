# Scheduled OAuth clone proof (#747)

Use an isolated rootless control plane with the job and cronjob controllers enabled,
its admin kubeconfig at both `$R/k/kubeconfig` and `~/.kube/config`, namespace
`agenthub-sessions` and service account `agenthub-agent`. Start Postgres on loopback
port 54329. Run from the checkout with dotnet, kubectl and createdb on PATH.
Use a fresh database and mock process for each build.

```bash
export R=/tmp/scheduled-proof
bash tests/GitOAuthRefreshProof/setup.sh "$R/mock"
kubectl -n agenthub-sessions create secret generic creds-u-$(printf dev | sha256sum | cut -c1-16) --from-literal=anthropic_api_key=sk-test-proof
export DataProtection__CertificatePem="$(cat "$R/mock/certs/server.crt")"
export DataProtection__PrivateKeyPem="$(cat "$R/mock/certs/server.key")"
createdb -h 127.0.0.1 -p 54329 -U postgres "$DB"
ACCESS_TTL=22 node tests/GitOAuthRefreshProof/mock-gitlab.mjs "$R/mock" >"$R/mock.log" &
node tests/GitOAuthRefreshProof/backend.mjs "$DLL" "$R" "$DB" \
  '{"AgentHub__GitOAuthRefresh__Margin":"00:00:08","AgentHub__GitOAuthRefresh__Interval":"00:00:02","Auth__InsecureDevMode":"true"}' >"$R/backend.log" 2>&1 &
# Once /api/config responds, use before for the baseline or after for the fix.
NODE_EXTRA_CA_CERTS="$R/mock/certs/ca.crt" node tests/ScheduledGitProof/proof.mjs "$R" "$PHASE"
```

The controller creates the Job and Pod. With no kubelet the script resolves the
Pod's volume, redirects mount paths to a private directory and executes its clone
script with local Git and the test CA. A short token lifetime puts the first run
past expiry. The test checks the mock's expiry diagnosis on the baseline, and
checks rotation, revocation and reconnection on the fixed build. Stop the backend
and mock and discard the isolated rig after testing.

For the GitHub variant export `PROOF_PROVIDER=github` before starting the mock
and proof. Add `"Git__Providers__0__Type":"github","Git__Providers__0__Id":"github"`
to the backend settings JSON. This exercises the alternate endpoints, Git
username and a refused refresh returned in a successful HTTP response.
Run `npm test -- src/components/git-sign-in.test.js` in frontend to check how
the session problems menu renders the refused provider and offers sign-in.

For the live delivery check, start the stand-in from the session runtime image
(with its dependencies under /opt/session-agent/node_modules) before the proof.

```bash
node tests/GitOAuthRefreshProof/kubelet.mjs "$R" "$PWD" "$R/k/kubeconfig" &
PROOF_LIVE=1 NODE_EXTRA_CA_CERTS="$R/mock/certs/ca.crt" node tests/ScheduledGitProof/proof.mjs "$R" after
```

It marks the generated pod Running and starts the real session agent. The proof
waits through another rotation after sign-in, compares the agent's writable copy
with the Secret and runs Git against the private remote using that copy.

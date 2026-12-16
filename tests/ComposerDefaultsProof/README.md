# Composer and session defaults proof

Use a disposable loopback Kubernetes API server with a controller manager, a
fresh local Postgres database and a dedicated Chromium session. The proof makes
a temporary namespace with two synthetic provider logins. It patches a pod's
status to Running to exercise the switch confirmation without a kubelet.
It verifies the pod environment, not provider execution or a live restart.

Build the backend, start the frontend dev server on port 5173 and make
`playwright-core` available to this script. Install `openssl` and `kubectl`.
Set these environment variables before running the script from the repo root.

- `PROOF_DB` is the connection string of an empty database for this run.
- `PROOF_KUBECONFIG` points to the disposable API server's admin kubeconfig.
- `CDP` is the debugging endpoint of the dedicated browser. Its first tab is reused.
- `UI` is the dev server origin as reached by that browser, without a trailing slash.
- Optional `OUT` is an existing screenshot directory outside the checkout.

Run `node tests/ComposerDefaultsProof/proof.mjs "$PWD/backend/bin/Debug/net10.0/AgentHub.Api.dll"`.
Ports 8080 and 9492 must be free. The local issuer signs short-lived tokens.
A fresh certificate protects each run, so reuse of a previous database will fail.
The proof checks owner UI and non-admin writes. The role tests in
`frontend/src/components/provider-accounts.test.js` cover named shares and links.

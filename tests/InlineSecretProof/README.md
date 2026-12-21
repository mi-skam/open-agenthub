# Inline secrets (#688)

Use a disposable local dev backend with Postgres and a Kubernetes API server as in
../SessionResourcesProof, with dev authentication enabled and a local data protection
certificate. Start the frontend on port 5173. Make playwright-core available to the script,
put kubectl on PATH with the isolated cluster selected, and create an output directory.

Run `node browser.mjs <chromium> <output-directory> before` against the base frontend,
then omit `before` on the branch. This creates synthetic secrets and sessions and leaves them
in the disposable installation. The script compares bytes in memory and prints no values.

For the live check, run against a real kubelet with a disposable agent image containing
`cat` and a long-running process (no provider login needed). Use `live` as the last argument
to verify PID 1 and the mounted file. Set PROOF_BACKEND_LOG to check the local backend log.
A stand-in process need not listen on the terminal port, so the proof waits for Running.

For the access check, start ../ProjectSharingProof with its own empty database and
PROOF_URL=http://127.0.0.1:8089. Run `node viewer.mjs` to verify a project Viewer can read
the session but cannot change its grants or the project selection.

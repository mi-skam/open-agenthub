# Inline secrets (#688)

Use a disposable local dev backend with Postgres and a Kubernetes API server as in
../SessionResourcesProof, with dev authentication enabled and a local data protection
certificate. Start the frontend on port 5173. Make playwright-core available to the script,
put kubectl on PATH with the isolated cluster selected, and create an output directory.

Run `node browser.mjs <chromium> <output-directory> before` against the base frontend,
then omit `before` on the branch. This creates synthetic secrets and sessions and leaves them
in the disposable installation. The script compares bytes in memory and prints no values.

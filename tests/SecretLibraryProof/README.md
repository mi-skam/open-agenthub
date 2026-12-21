# Session secret library (#698)

Use an empty disposable dev backend on loopback port 8080 with its own Postgres database,
data protection certificate and Kubernetes API server as in ../InlineSecretProof. No kubelet,
provider login or object storage is needed. The seed leaves 15 synthetic secrets, one project
selecting two of them and an interactive session in the installation.

Run the base frontend on 127.0.0.1:5173 and the branch on 127.0.0.1:5174. Use a disposable
Chromium profile with a single blank tab and set CDP to its debugging endpoint. Make
playwright-core resolvable, disable tracing and set OUT to an existing output directory
outside the checkout. The driver intercepts the example origin in the browser and forwards
requests to the local frontend so dev authentication stays on loopback.

```sh
node seed.mjs
node browser.mjs before "$OUT"
node browser.mjs after "$OUT"
```

The driver opens each dialog at desktop width, resizes for the phone checks and captures
both themes. It checks the sticky action, row count, nine hit points per target, keyboard
focus, grant changes and revocation. It checks web storage writes and both stores with
an unsaved synthetic name and value, a search term and secret IDs. It does not submit
the changes or inspect other storage APIs.

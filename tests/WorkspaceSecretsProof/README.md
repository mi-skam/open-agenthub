# Workspace secrets row and notices proof (#684)

Before/after screenshots and measurements of the Workspace with a session that has granted
secrets, a secret change waiting for a restart and a refused git sign-in, plus a session that
could not start. `actions.cjs` then uses the new places for real against the backend. Generated
screenshots and result JSON are not committed; they go to the session's Files and the numbers into
the PR.

## What it needs

The rig from the `agenthub-real-main-ux-rig` skill (backend in OIDC mode with the proof issuer,
Postgres, S3, kube-apiserver, HTTPS Vite, `tests/SessionResourcesProof/kubelet.mjs`), with a
local test licence for sharing and a git provider in the backend's configuration:
`Git__Providers__0__Id=gitlab`, `Type=gitlab`, `BaseUrl=https://gitlab.example.com`, any client id/secret.

Seed as alice (`api.mjs` from the skill):

1. Three stored secrets (`POST /api/secrets`), one `env` secret selected by a project.
2. A `gitauth-u-<first 16 hex of sha256(owner)>` secret in the sessions namespace with
   `gitlab.access`, so a repository on `gitlab.example.com` with `providerId: gitlab` is accepted.
3. An interactive session in the project with that repository and two grants; share it with bob
   as Viewer.
4. Change the project secret's value: its variable copy changes and the hub reports
   `secretsPendingRestart`. Add `gitlab.rejected` to the gitauth secret: `needsSignIn`.
5. A second interactive session whose pod is patched to `Failed` with a terminated init container
   message: `failureReason`.
6. For `actions.cjs`, a scheduled session (`authMode: ApiKey`, `creds-u-…` secret with a test key).

## Running it

Serve main on the port and run `SIDE=before`, then the branch on the same port and `SIDE=after`:

```bash
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> FAILED=<failed id> OUT=<dir> SIDE=before node shots.cjs
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> FAILED=<failed id> OUT=<dir> SIDE=after node shots.cjs
CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> SCHEDULED=<scheduled id> SECRET=<secret to grant> OUT=<dir> node actions.cjs
```

`shots.cjs` signs in as alice (owner) and bob (Viewer) at 1440×900 and 390×844 (touch), light
and dark. It captures the Workspace, the open ⚠ panel, the ⋯ details with the secrets list, Edit
session, and the failed session with its details. For each view it records which rows stand
above the conversation (the old Secrets row, restart note, git sign-in note and failure panel)
and the conversation's height. It also records targets in the open panel, dialog, bar or stopped
notice that are below 44 px on a phone or 24 px on desktop, and whether the page scrolls sideways.

It also records, per view, whether the secrets list and the failure details exist at all (a
Viewer's shared record carries neither, so both must be absent for bob), the height of each grant
control in Edit session, and whether Save is in view.

`actions.cjs` first drives the ⋯ details with the keyboard. ↓ reaches the Secrets summary and
Space opens it. Tab and Shift+Tab come back to it and cycle inside the panel. Escape returns
focus to ⋯. It then checks that closing the ⚠ panel disarms an armed restart. After that it checks
what the hub stores, not only what the page shows. The first click on
*Restart now* arms the button. The second sends exactly one `apply-resources`, shows a toast,
and afterwards the hub reports no pending restart and the entry is gone. A grant chosen in Edit
session for the scheduled session is in its `secretGrants` after Save.

## Limits

The progress-warning dialog on the restart path (recent state not saved) is covered by unit tests
only: in this rig no runtime reports a withheld save. No real git host is involved; the refusal is
the stored flag the refresher writes.

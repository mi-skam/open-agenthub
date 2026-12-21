# Getting-started guide on the real backend (#692)

Walks every step of the guide in Chromium against the branch's real backend in OIDC mode, with a
real Postgres and a rootless kube-apiserver, so that the demo sessions are really created (their
pods stay Pending: there is no kubelet) and the assistant demo's question reaches Needs you.

| Piece | What runs |
|---|---|
| Sign-in | `identity.mjs`: local OIDC issuer with alice/bob/carol, real PKCE |
| Backend | `backend.mjs`: the branch's `AgentHub.Api.dll`, OIDC, Postgres, kube-apiserver, no object storage, browser runtime off |
| Frontend | the branch's Vite dev server over HTTPS on the pod IP (`vite.config.mjs`) |
| Browser | the session browser over CDP (`shots.cjs`) |

`shots.cjs` signs in as a fresh user, records whether the guide opened by itself, then for each
theme and width walks the three paths, opening the demo confirmation on every demo step. With
`DEMOS=1` it starts both demos once (light, 1440), posts the assistant's `decision_request` to
`/internal/sessions/{id}/decisions` with the session's callback token (as the in-pod MCP server
does), screenshots Home, and removes the demos from the last screen. For every screen it checks
horizontal overflow and controls under 44 px (phone) or 24 px (desktop).

## Run

```sh
# Rootless Postgres + dotnet: rootless-postgres-backend-tests skill; kube-apiserver:
# rootless-kube-apiserver-admission-proof (start-rig.sh), then
#   kubectl create ns agenthub-sessions; kubectl -n agenthub-sessions create sa agenthub-agent
#   cp <rig>/kubeconfig ~/.kube/config
IP=$(hostname -i); RIG=$HOME/rig/ux   # ui.key/ui.crt (SAN IP:$IP), bundle.crt (system CAs + rig CA), dp.crt/dp.key
createdb -h 127.0.0.1 -p 54329 -U postgres onboarding692
dotnet build backend -o $S/be
cd tests/OnboardingProof
UI=https://$IP:5173 PROOF_ISSUER=https://$IP:5173/__identity node identity.mjs &
(cd ../../frontend && npx vite --config ../tests/OnboardingProof/vite.config.mjs &)
sleep 10   # the backend validates the OIDC metadata at start, through Vite
UI=https://$IP:5173 node backend.mjs $S/be/AgentHub.Api.dll &
KUBE_URL=https://127.0.0.1:16443 KUBE_TOKEN=admintoken NODE_EXTRA_CA_CERTS=<k8s rig>/ca.crt \
NODE_PATH=/opt/session-agent/node_modules CDP=http://<browser-pod>:9222 UI=https://$IP:5173 \
OUT=$HOME/rig/shots/final USER_NAME=carol DEMOS=1 node shots.cjs
```

To repeat the first-visit check for a user, delete their row: `delete from user_onboarding where owner='carol'`.

Reviewers who only want to click through: after the four services are up, open
`https://<pod-ip>:5173/` in the session browser (accept the rig certificate), sign in as alice,
bob or carol, and go to `/getting-started`.

## Not covered

- The live browser in the browser demo: the rig has no browser runtime and no kubelet, so the demo
  session shows "Session starting". The session is created with the real payload.
- A real agent answering: the assistant's question is posted with the session's callback token
  rather than by a running CLI calling `decision_request`.
- Telegram/Slack: the relays are off in the rig, which is the "not set up" branch of that step.

## #700: ready-made tasks, glossary, "Where to find my answer tomorrow"

`templates.cjs` runs on the same rig (start the kube-controller-manager with the `job,cronjob`
controllers so the CronJob exists, as `rootless-kube-apiserver-admission-proof` describes). With the
browser's time zone pinned to `TZ_NAME` (default Europe/Berlin) it records:

- keyboard: Tab reaches the first glossary word, Enter opens it, Escape closes it and leaves the
  guide open, a second Escape skips the guide from the first screen;
- mouse: hover opens the card, the pointer can move onto it, leaving closes it;
- a ready-made task with "Every weekday": the "no saved sign-in" note for a user without
  credentials, then — after storing a fake Anthropic key through the app's API module — New session
  in Scheduled mode with the converted cron and the local-time hint, the real session it creates
  (phase, title) and its CronJob on the kube-apiserver (`schedule`, `timeZone: Etc/UTC`);
- the card's *Started* after a reload (server-side state), and "Open Home" listing the task by title;
- every theme and width: the first screen, a template, each glossary card (inside the window), the
  assistant's example row, the schedule step's answer box and New session's schedule hint, with
  the same overflow and 44/24 px checks as `shots.cjs`.

```sh
KUBE_URL=https://127.0.0.1:16443 KUBE_TOKEN=admintoken NODE_EXTRA_CA_CERTS=<k8s rig>/ca.crt \
NODE_PATH=/opt/session-agent/node_modules CDP=http://<browser-pod>:9222 UI=https://$IP:5173 \
OUT=$HOME/rig/shots700 USER_NAME=bob node templates.cjs
```

Not covered: a scheduled run actually executing (no kubelet, so the Job's pod stays Pending) and
the note's daylight-saving shift, which is arithmetic covered by the unit tests.

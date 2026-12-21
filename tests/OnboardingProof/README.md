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
CALLBACK_TOKEN_CMD="psql -h 127.0.0.1 -p 54329 -U postgres onboarding692 -At -c \"select id||'|'||callback_token||'|'||title from sessions where owner='carol'\"" \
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

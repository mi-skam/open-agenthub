# Toasts and reconnect after resume (#603, #604)

Real backend in OIDC mode (real PKCE sign-in through a local issuer, real JWT validation),
real Postgres and kube-apiserver, real Chromium. The scripts play the kubelet and a session
agent; nothing in the frontend is mocked.

| File | What it does |
|---|---|
| `start.sh` | Starts the issuer (:8090), the backend (:8080), Vite (:5174, no HMR) and `net-proxy.mjs` (:5173) in front of it. `FRONTEND=` picks the checkout to serve, for before/after. |
| `net-proxy.mjs` | The browser's network. `POST /drop` makes every open connection go silent without closing it, as a real network drop does; `POST /restore` lets new connections through. |
| `backend-control.mjs` | Stops the backend and starts it again from its own `/proc` command line and environment. |
| `signin.mjs` | #603: signs in, records what the page shows (top bar, banners, toasts, error paragraphs) while the backend is stopped and started again. `VIEWPORT=390x844` for a phone. |
| `proof.mjs` | #604: a live terminal through network drop, backend restart, and hidden tab (see its header for the scenarios). |

## Run

Rig: `rootless-postgres-backend-tests` (Postgres on :54329, database `agenthub604`),
`rootless-kube-apiserver-admission-proof` (namespace `agenthub-sessions` with the
`agenthub-agent` ServiceAccount), Chromium headless shell as in `rootless-chromium-dotnet-proof`.
`ws` from `agent-runtime/session-agent` (`npm ci --ignore-scripts`, then `NODE_PATH`).

```sh
dotnet publish backend/AgentHub.Api.csproj -c Release -o <out>
BACKEND_DLL=<out>/AgentHub.Api.dll PG_PASSWORD=<pw> [FRONTEND=<main checkout>/frontend] ./start.sh
CHROME=<chrome-headless-shell> PW_MODULE=<playwright-core> OUT=<dir> LABEL=branch \
  VIEWPORT=390x844 STOP_S=20 WATCH_S=40 node signin.mjs
NODE_PATH=<session-agent>/node_modules KUBECONFIG=<admin> KUBECTL=<kubectl> \
  CHROME=... PW_MODULE=... OUT=<dir> LABEL=branch node proof.mjs
```

## Results (2026-12-17)

#603, backend stopped 3 s after sign-in and started again 12–20 s later:

| Frontend | What the page shows |
|---|---|
| main | a bare red `502` under the session list, at the top of the screen on a phone; still there 18 s after the backend was back, i.e. until the next reload |
| branch | one toast: "Sessions could not be refreshed: The server is not responding right now (HTTP 502). The page keeps trying." with a close button; gone after 6 s, not reopened by the following failed polls, nothing left once the backend is back |

A clean sign-in shows no error on either.

#604, seconds from "recovery possible" until live output reaches the terminal again (budget 15 s,
observed up to 60 s), and whether the history is on screen once:

| Scenario | main | branch |
|---|---|---|
| network drop 20 s (offline/online, connections silent) | **stuck**: "connected", counter frozen 60 s later | 0.5 s |
| backend restart, tab visible | 0.8 s | 0.5 s |
| backend restart, tab hidden | 1.0 s, **history twice** | 0.8 s |
| hidden 65 s, network dropped and back without an event | **stuck**, **history twice** | 1.0 s |

No scenario reloaded the page on either frontend.

## Not shown

- A page that Chrome itself hides, throttles or freezes. Hidden is simulated (the visibility is
  overridden and a real `visibilitychange` event dispatched): headless-shell never hides a page
  and ignores `Page.setWebLifecycleState`, and the integrated browser kept a page "visible"
  behind a second tab, in a minimised window and when frozen over CDP, without firing an event.
  Freeze/resume and the back/forward cache are covered by `frontend/src/lib/reconnect.test.js`.
- The browser view (noVNC) and the Files event socket: same resume handling, unit tests only.
- A production nginx in front of a restarting backend (Vite's proxy answers `502` with an empty
  body; nginx sends an HTML page, which `readableError` turns into the same sentence, unit-tested).

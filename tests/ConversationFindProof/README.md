# Find from the session bar (#712)

Before/after proof that the Workspace has no toolbar above the conversation and that find works
from the session bar, against a real backend in the session browser. Screenshots and the result
JSON are not committed; they go to the session's Files and the numbers into the PR.

## Rig

`tests/ComposerStopProof/rig.sh <pod-ip>` (Postgres, kube-apiserver, the backend in OIDC mode,
HTTPS Vite). Sharing needs an Enterprise licence: build the backend of a throwaway checkout with a
local ES256 public key in `EnterpriseLicense.PublicKeyPem` and activate a token signed with the
matching private key (`POST /api/admin/license`; the claim shape is in
`tests/McpPolicyProof/proof.mjs`). Never commit that change.

```bash
node ~/rig/run/api.mjs alice POST /api/sessions '{"agent":"claude","mode":"interactive","uiMode":"terminal","title":"Refactor the billing module"}'
node ~/rig/run/api.mjs alice POST /api/sessions '{"agent":"claude","mode":"interactive","uiMode":"chat","title":"Chat session"}'
node ~/rig/run/api.mjs bob GET /api/sessions      # makes bob known
node ~/rig/run/api.mjs alice POST /api/ee/sessions/$SESSION/shares/users '{"recipient":"bob","role":"viewer"}'
node ~/rig/run/api.mjs alice POST /api/ee/sessions/$CHAT/shares/users '{"recipient":"bob","role":"viewer"}'
node ~/rig/run/api.mjs alice POST /api/ee/sessions/$SESSION/shares/links '{"role":"viewer"}'   # → /shared/<token>
tests/ComposerStopProof/live-agent.sh $SESSION     # real server.js + Claude CLI, mock model
```

## Run

```bash
export CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> CHAT=<chat id> SHARE=/shared/<token> OUT=<dir>
SEED=1 node find.cjs                 # six prompts from alice's composer (turn auto approve on)
SIDE=before node find.cjs            # Vite serving main
SIDE=after node find.cjs             # Vite serving this branch, same port
```

For alice (owner), bob (Viewer) and the share link at 1440×900 (mouse) and 390×844 (touch), light
and dark, it captures the terminal-mode Workspace and the chat-mode session and records the top and
height of the conversation, the composer and the bar, the bar's number of rows, sideways scroll and
whether the toolbar exists. With `SIDE=after` it also, in the terminal-mode Workspace:

- opens find from the bar (a mouse click at 1440, a CDP touch tap at 390) and requires that the
  conversation, composer and bar keep their top, left and height, that the bar keeps its rows and
  that the find row lies inside the conversation;
- types a word and requires a count ("n of m"), steps to the previous and next match (Enter and
  Shift+Enter, or taps on the arrows on a phone), and requires the current match to be outlined
  and scrolled into view;
- hit-tests every find control and the bar button over the promised square (44 px with touch,
  24 px with a mouse), the rule of `../WorkspaceFrameProof/composer-controls.cjs`;
- closes with Escape and requires focus back on the bar button, then opens find again with Ctrl+F;
- opens ⋯ and requires the "Terminal below conversation" toggle there;
- presses Tab then Enter on ↑, ↓ and ✕ (one step each, then closed), and steps through "zebra",
  whose hits include line 97 of a 100-line tool log, requiring each word inside every scroller
  around it and above the find row.

With `STOPPED=<id>` (a stopped session of alice's, ideally with a long model name) it also checks the
bar at 521 and 600 px with a mouse and at 390 px by touch for alice, bob and the link: one row,
nothing past its right edge, and, when compact, find and the model and account in ⋯ (44 px high on
touch). `ONLY_BAR=1` runs these alone.

The script exits non-zero on any failed check with `SIDE=after`.

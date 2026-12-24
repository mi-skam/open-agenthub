# Project shortcut in Chromium

Use the real OIDC rig in tests/ComposerStopProof with a local test licence. As Alice share
a session with Bob. Give Bob one empty project with a long name and sign into the session
browser as Bob. Set CDP to its debugging endpoint, UI to the HTTPS origin and OUT to an
existing screenshot directory. Make playwright-core available through NODE_PATH.

Run `SIDE=before node start.cjs` on main and `SIDE=after node start.cjs` on the branch.
The script checks row geometry, keyboard focus, touch and mouse activation, and the actual
form value in both themes. Keep the output outside the checkout.

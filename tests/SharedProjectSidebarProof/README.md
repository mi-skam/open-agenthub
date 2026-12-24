# Shared project sidebar

Use the OIDC rig in tests/ComposerStopProof with a local test licence. Create two projects as
Alice. Share two sessions in Release planning directly with Bob, share Design review with one
session through the project, and share a fourth session outside any project. Sign in as Bob.

Set CDP to the session browser endpoint, UI to the HTTPS origin, OUT to a screenshot directory
outside the checkout and NODE_PATH to the directory containing playwright-core. Run
`SIDE=before node sidebar.cjs` on main and `SIDE=after node sidebar.cjs` on the branch.
The script checks groups, owners, keyboard and touch interaction, and collapse across reloads.

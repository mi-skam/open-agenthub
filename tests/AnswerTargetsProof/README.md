# Answer controls (#687)

Use the local Host and Vite config in ../DecisionRequestProof with a fresh Postgres database
and PROOF_URL=http://127.0.0.1:8081. POST /__as/alice and
/__seed/approval/s-codex/p687?tool=Bash&summary=npm%20test to that host.
With the local proof runtime for s-claude call decision_request with two short options,
allowText true and waitMinutes 0. Leave both requests pending.

With playwright-core available, point CDP at a disposable session browser, ORIGIN at Vite
(no trailing slash) and OUT at an existing evidence directory outside git. Run
`SIDE=before node tests/AnswerTargetsProof/check.cjs` on the baseline and repeat with
SIDE=after on the change. Use the same requests. The script fills the field to enable Send
without submitting. It samples a centred square inset one pixel, checks the page width and
control heights, and saves each viewport and a JSON report. Only the after run requires
all views to pass. The narrow mouse case guards against width-based touch sizing.

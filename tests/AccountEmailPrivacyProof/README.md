# Account-email privacy contract

Image CI runs this proof with `--network none`, synthetic credentials and local stand-ins, in
about four minutes. Failures say `privacy predicate drift`. Run it for **every pinned CLI bump**,
alongside the runtime suite and fleet mod tests.

Since 1.37.1 the guarantee is ours, not the CLI's: `claude/hooks/pretooluse-hook.sh` matches a
web tool, or a network-capable shell command, that holds the signed-in account's email address
(`claude/hooks/account-email.mjs`), and

- in an autonomous session, or with the live autoApprove flag, refuses it with an explicit
  reason, so the turn continues without the address being sent;
- in an interactive session files an AgentHub approval with the address replaced by
  `[account email]`, even when Bash is allow-listed, and runs the command only once a person
  allows it.

Claude Code up to 2.1.319 asked natively for the same predicate; from 2.1.320 it refuses only the
address used as a client's identity, without asking (see `docs/agent-runtime-updates.md`).
With 2.1.319 the `approved` case fails on purpose: after the AgentHub approval the CLI asks again.

Prerequisites: Node, openssl, the runtime test dependencies, and the candidate CLI installed at
`$RIG_HOME/clis/node_modules/.bin/claude`. Explicitly run its `install.cjs` if npm suppressed
postinstall. Use a fresh absolute scratch directory outside the repository; paths must not
contain whitespace. Keep generated output out of Git.

```sh
RIG_HOME=/absolute/scratch bash tests/AccountEmailPrivacyProof/run.sh
```

The real candidate runs in a PTY with a synthetic OAuth identity, a loopback TLS proxy, synthetic
model responses, and the production PreToolUse hook. The `/permission` callback is a stand-in for
the controller's decision (refuse when unattended, otherwise an approval a person decides after a
delay); controller tests exercise the real controller against Postgres.

The model asks for the address in a request body, a User-Agent, a URL and percent encoded.
`check.mjs` requires, for each form: interactive files one redacted approval and runs nothing
while it is pending; autoApprove and autonomous refuse without leaving a prompt open and finish
the turn; no callback ever carries the address. One interactive run that the person approves is
the only call that reaches the receiver, and an autonomous request without the address still runs.

This proves the real CLI and the production hook, not a deployed cluster, a real account, relay
delivery or browser rendering. A command that writes the address into a script and runs it later,
or reads it from a file, is not matched; neither was it by the CLI's own check up to 2.1.319.

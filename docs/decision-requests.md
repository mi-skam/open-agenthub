# Decision requests: how an agent asks a person to decide, and who may answer

An agent that needed a person to choose — approve a plan, pick between two designs, confirm an
irreversible step — had two ways to ask: write the question into its output, where nobody may be
watching, or stop and hope the owner opens the session. Neither reached the owner on their phone,
neither left a record of who decided, and an autonomous session had no way at all. `decision_request`
(#613) gives every agent one tool for it. This file records how it works and what each choice
rejected.

## The tool: in the per-session `agenthub_sessions` server

`decision_request {question, options?, allowText?, context?, urgency?, deadlineMinutes?, waitMinutes?}`
opens a request and waits for the answer; `decision_wait {id, waitMinutes?}` waits again;
`decision_cancel {id}` withdraws it. The answer comes back as the option's text and index, or the
typed text, with who answered and where (`web`, a relay's name).

- *Rejected: the hub's remote MCP server (`/mcp`, personal token).* Its caller is a person's
  token, not a session, so there is nothing to attach the question to, nobody whose collaborators
  may answer, and no session to show as waiting. The per-session server is in every runtime —
  Claude, Codex, Cursor, OpenCode and OpenClaw — which is what "works for all agents" needs.
- *Rejected: one blocking call with no id.* A person may answer an hour later. A tool call cannot
  wait that long in every CLI, and a lost call would lose the question. The request is a row with
  an id; the call only waits for it, up to 30 minutes, and a wait that ends without an answer
  returns `pending` and leaves the request open. Ending the wait does not end the request — unlike
  `secret_request`, whose timeout closes it, because a decision given late is still the decision.
- **Codex ends an MCP call after 60 seconds** unless the server sets `tool_timeout_sec`. The
  generated config gives `agenthub_sessions` 1860 seconds (the 30-minute wait plus a margin). The
  same limit cut `secret_request`'s ten-minute wait short in Codex; it is fixed by the same line.
- The three tools are built-in self-service tools (docs/builtin-session-tools-policy.md): a
  session's allow list does not have to name them. Asking a person is what an approval would do;
  requiring an approval first would put the same person in front of two prompts for one decision.
- The capability block (#585) and the server's MCP `instructions` both name the tool, because CLIs
  that defer tool schemas otherwise show the model little more than the server's name.

## Who may answer

The owner and the session's **collaborators**; a **viewer** sees the request and cannot answer.
Collaborators can already type into the terminal, where they could answer the same question in the
conversation, so letting them answer here adds no power. Access is resolved by
`ISessionAccessService`, the same rule the terminal, files and model switch use, so a share revoked
a second ago cannot answer. Somebody who cannot see the session gets 404, not 403, so request ids
do not reveal which sessions exist.

- *Rejected: owner only*, as tool approvals were. A team sharing a session wants the person on
  duty to unblock it.

## One answer, everywhere

`DecisionRequestService` holds the flow for the agent's callback, the web API and the chat relays:
validation, who may answer, and closing the request. Closing is one conditional `UPDATE … WHERE
status = 'pending' RETURNING …` in Postgres, so of two people, two relays, or an answer and the
deadline, exactly one wins on every replica, and the loser gets 409. Every close — answered,
expired, withdrawn — goes to the registered `IDecisionObserver`s. The chat relays implement it to
defuse their buttons once the request is closed elsewhere; a new relay (Teams, #99) plugs in by
registering one more observer, without touching the flow.

- *Rejected: an in-memory wait handle.* The agent polls through one replica while the answer
  arrives through another, as with secret and permission requests.
- Deadlines are checked on every read instead of by a timer. The waiting agent reads its request
  every three seconds, so it sees the expiry as promptly as a sweeper would make it, and there is
  no background job to coordinate across replicas.

## What reaches a chat relay

The question and the options are posted; each is cleaned to one bounded line first, so an agent's
text cannot pose as the hub on a line of its own. The context stays in the web app. The session
is flagged as waiting for its owner (`questionPending`) until nothing it asked — no decision, no
secret — is open.

## Audit

The answered row is the record: question, options, the answer, `answered_by` (the principal),
`answered_via` and `resolved_at`. `GET /api/sessions/{id}/decisions` lists a session's requests of
every state to anybody who can see the session. Rows are deleted with their session and with the
owner's account, and move with an owner handover.

## Limits

Five open requests per session (an agent in a loop must not flood the owner's phone); a question
of 500 characters, up to 10 options of 100, context and typed answers of 4000; a deadline of at most
a week. Asking the same question with the same options again returns the open request instead of
posting it twice — a retried tool call or a resumed turn does exactly that.

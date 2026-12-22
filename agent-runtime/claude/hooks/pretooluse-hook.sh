#!/usr/bin/env bash
# Claude Code PreToolUse hook. Asks the backend whether the tool may run; the backend
# may prompt the user via Slack (interactive buttons). Falls back to the normal
# permission flow ("ask") when there is no out-of-band approver, or after the poll
# window (default 29 min) expires — in which case the backend defuses the chat prompt.
payload="$(cat)"

emit() {
  case "$1" in allow|allowAlways) pd=allow ;; deny) pd=deny ;; *) pd=ask ;; esac
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":"Open AgentHub"}}\n' "$pd"
  exit 0
}
field() { # extract a top-level string field from JSON on stdin
  node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{let p={};try{p=JSON.parse(d)}catch{};process.stdout.write((p["'"$1"'"]||"")+"")})'
}

# AskUserQuestion asks the person something; it needs no one's permission (#252). Sent to the
# hub, it became an approval request ("Allow AskUserQuestion?") the person had to grant before
# the question itself appeared. "allow" still shows the CLI's question screen (2.1.287).
# Decided on the parsed top-level tool_name only: a text match on the payload would also allow
# any tool whose input happens to contain "tool_name":"AskUserQuestion", without approval.
[ "$(printf '%s' "$payload" | field tool_name)" = AskUserQuestion ] && emit allow

# The account-email check (account-email.mjs) runs here, before Claude Code's own privacy
# plugin and before any allow rule: 2.1.320 narrowed that plugin to the address used as a
# client's identity and stopped asking, so an allow-listed or auto-approved `curl --data` with
# the owner's address would otherwise send it. Permission to work unattended does not
# authorize publishing an identity (docs/agent-runtime-updates.md).
email_module="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/account-email.mjs"
req="$(printf '%s' "$payload" | node "$email_module")"
account_email=
case "$req" in *'"kind":"account-email"'*) account_email=1 ;; esac
unattended=
{ [ "${AGENTHUB_MODE:-interactive}" != interactive ] || [ "${AGENTHUB_AUTO_APPROVE:-0}" = 1 ]; } && unattended=1

deny_email() {
  reason="$(node --input-type=module -e 'const { MESSAGE } = await import(process.argv[1]); process.stdout.write(JSON.stringify(MESSAGE))' "file://$email_module")"
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":%s}}\n' "$reason"
  exit 0
}
# The backend reads the live mode and auto-approve flag; these are the values the pod started
# with, so a missing callback still refuses in a session that started unattended.
email_fallback() { [ -n "$unattended" ] && deny_email; emit ask; }

if [ -z "${AGENTHUB_CALLBACK_URL:-}" ]; then [ -n "$account_email" ] && email_fallback; emit ask; fi

resp="$(curl -fsS --connect-timeout 2 --max-time 5 -X POST -H "X-Agent-Token: $AGENTHUB_CALLBACK_TOKEN" \
  -H "Content-Type: application/json" -d "$req" "$AGENTHUB_CALLBACK_URL/permission" 2>/dev/null)"
if [ -z "$resp" ]; then [ -n "$account_email" ] && email_fallback; emit ask; fi

dec="$(printf '%s' "$resp" | field decision)"
if [ -n "$account_email" ]; then
  [ "$dec" = deny ] && deny_email
  # "ask" is what a backend before 1.37.1 answers in an interactive session.
  [ "$dec" = ask ] && email_fallback
fi
[ -n "$dec" ] && [ "$dec" != "pending" ] && emit "$dec"
id="$(printf '%s' "$resp" | field id)"
[ -z "$id" ] && emit ask

# Poll for the decision on the wall clock (bash $SECONDS counts since script start, so
# curl/node spawn time is included). Configurable window, default 29 min — a margin
# below the 1900s hook 'timeout' in settings.json, which is the hard cap.
poll="${AGENTHUB_PERMISSION_POLL_SECONDS:-1740}"
case "$poll" in ''|*[!0-9]*) poll=1740;; esac
while [ "$SECONDS" -lt "$poll" ]; do
  if [ "$SECONDS" -lt 60 ]; then sleep 2; else sleep 5; fi
  dec="$(curl -fsS --connect-timeout 2 --max-time 5 -H "X-Agent-Token: $AGENTHUB_CALLBACK_TOKEN" \
    "$AGENTHUB_CALLBACK_URL/permission/$id" 2>/dev/null | field decision)"
  [ -n "$dec" ] && [ "$dec" != "pending" ] && emit "$dec"
done
# Gave up: tell the backend so it defuses the chat buttons. It answers with the final
# decision — if a click won the race against this expire, honor it ("expired" → ask).
dec="$(curl -fsS --connect-timeout 2 --max-time 5 -X POST -H "X-Agent-Token: $AGENTHUB_CALLBACK_TOKEN" \
  "$AGENTHUB_CALLBACK_URL/permission/$id/expire" 2>/dev/null | field decision)"
[ -n "$dec" ] && emit "$dec"
emit ask

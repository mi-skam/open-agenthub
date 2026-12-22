# Room for the conversation (#579)

At a 1366×768 window the Workspace showed nine lines of conversation. The rest went to a session
bar two text lines high, a model chip in that bar, an auto-approve banner across the session for as
long as the flag was on, full-width approval cards above the conversation, a strip holding two
drawer buttons, a three-line composer and a standing hint under it. The owner asked for the model
picker at the bottom, like a chat app, and for the banners to go.

## What moved where

- **Model picker** → the composer's bar, next to Stop and Send, opening upwards. It is the same
  component as before (#478 live switch, #461 account list, refusals while a turn, question or
  approval is open). Where there is no composer — a viewer, a stopped or autonomous session — it sits
  in the conversation's toolbar, read-only for a viewer. The terminal tabs show none: the CLI's own
  `/model` is right there.
- **Auto approve** → a badge in the composer's bar. Off it is a quiet "Auto-approve" toggle; on it
  reads "⚠ Auto-approve on" in the warning colour, with the banner's sentence (root warning
  included) in its tooltip. Turning it on asks first with that sentence; turning it off does not ask.
  The terminal tabs carry the same badge in the session bar, because the flag lets tools run
  unattended and must stay in sight on every tab. A collaborator sees the badge while the flag is on,
  without the toggle; a shared link sees neither.
- **"Allow everything"** on an approval turns on the same flag, so it asks the same question first.
  A button that skipped the root warning would have made the warning on the toggle pointless.
- **Pending approvals** → one row each between the conversation and the composer, in the warning
  colour with a left rule: tool, the summary cut to one line (click opens it), Allow / Always allow /
  Allow everything / Deny. That is where the person's attention already is when the agent stops.
- **Decided approvals** → one muted line in the conversation ("Allowed · … — npm test"). Only the
  view that decided knows: the hub keeps no record of who answered, so a reload does not show them.
  Inventing a persisted record for this was out of scope.
- **Session bar** → title and details on one line, smaller paddings; it stays one row as in #551.
- **Drawer toggles** → the conversation toolbar, which already had a row for "Conversation" and the
  search field. A streaming session, which has no such toolbar, keeps its strip.
- **Composer** → two lines, growing with the text up to the old cap; the keyboard hint moved into
  the placeholder; the line under it appears only when it says something different from sending
  normally (queued while starting, an error, a slash command that changes conversation).
- **"The agent is asking" banner** → terminal tab and streaming sessions only. In the Workspace the
  activity line and the question notice next to the composer already say it.

## Alternatives rejected

- **Hiding auto approve in the "⋯" menu.** Smallest, but the flag is a security state: someone
  glancing at a session must see that tools run unasked. A badge costs width, not height.
- **Approvals as a toast or a modal.** A toast can be missed and goes away on its own; a modal blocks
  reading the conversation that explains why the agent asks.
- **Keeping the drawer strip and merging the buttons into the composer.** With the model and auto
  approve there too, the composer's one row no longer held at 390 px.

## Measured

Real Chromium, this branch against main, same stand-in conversation, the real `SessionsController`
and `SessionModelsController` on Postgres and the real pinned Codex in the real session agent
(`tests/WorkspaceRoomProof`). Fully visible conversation text lines:

| Window | State | main | #579 |
|---|---|---|---|
| 1366×768 | idle | 9 | 14 |
| 1366×768 | pending approval | 7 | 12 |
| 1366×768 | auto approve on | 8 | 14 |
| 1440×900 | idle | 14 | 18 |
| 1440×900 | pending approval | 10 | 16 |
| 1440×900 | auto approve on | 11 | 18 |

Session bar 58 → 41 px; composer 188 → 138 px.

## Inline console dismissal (#726)

The close button belongs inside the drawer's existing height. A permanent toolbar would
take space from every conversation, and an overlay would hide terminal cells. The header
handles Escape locally because a page-level shortcut could swallow a key intended for the
running program. Keyboard activation from the session menu focuses the close button first.
Once focus enters the terminal, the program can consume both Tab and Shift+Tab.

The chat stream owns its composer. Rendering the drawer after the stream moved the entire
composer by the drawer height. A slot above the composer receives the existing console
through Teleport, so only the scroll area shrinks. A second shell component there would
create another connection and lose the current terminal buffer on view changes.

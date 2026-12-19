# Workspace without a header (#648, #649)

The Workspace had two rows of chrome above the conversation: the app's top bar (search,
Settings, sign-out, avatar; 56 px) and the session header (title, details, view switch, Pause,
Share, "⋯"; one row since #551). The sidebar already lists the session with its status, so the
height went to repeating it. In the Terminal view an input line under the CLI ("Message the
agent…") took another row, although the person types into the CLI itself.

## Decision

- **No top bar on any page.** Search moves to the top of the sidebar, keeping ⌘K / Ctrl+K. The
  profile (avatar and name, opening Settings › Profile), Settings and Sign out sit at the foot of
  the sidebar, where account controls are usually looked for. The admin and licence banners stay
  at the top of the content; they are rare and must be seen.
- **A collapsed sidebar is a rail, not nothing.** The top bar held the button that brought the
  sidebar back; without it, a collapsed sidebar would leave no way to Home, search, Settings or
  the profile. The 48 px rail has exactly those, with the Needs-you count on Home.
- **The session's controls are one bar at the bottom,** under the composer, where the hands
  already are. It spans the Files/Browser split, so a phone showing Files still has the view
  switch and the menu. Popovers from it (⋯, Share, Continue locally, Switch provider) open
  upwards.
- **The title is shown in the bar only where no sidebar shows it**: collapsed to the rail, on a
  phone, behind a share link. The details that stood next to the title (status, mode, converted
  from, agent and billing, repository, schedule, expiry, shared by and role) are the first block
  of the "⋯" menu.
- **Phones get the navigation from the bar** (☰, `aria-controls="app-sidebar"`), replacing the
  top bar's "Sessions" button. Below a 520 px view Pause, Resume and Share move into "⋯", so an
  owner's bar is one row at 390 px; anything that still does not fit wraps rather than scrolling
  the page sideways, and the title, sized from zero, gives way first.
- **Files and Browser stay one click away** on a wide view: toggles in the bar, pressed while the
  pane is shown. Below 520 px they join Pause and Share in "⋯"; a phone shows a pane full-screen
  and switches back with the pane tabs above it.
- **The bar stays above an on-screen keyboard.** `interactive-widget=resizes-content` makes
  Chromium resize the page for the keyboard; browsers that overlay it instead (iOS Safari) are
  covered by `--keyboard-inset`, read from `visualViewport` (`lib/viewport-keyboard.js`), which
  pads the bottom of the Workspace so the composer and the bar sit on the keyboard and the
  conversation shrinks. The home-indicator inset is dropped while the keyboard covers it.
- **Keyboard order follows the screen:** banners, conversation, composer, bar. The popovers that
  open upwards from the bar (⋯, Share, Continue locally, Switch provider) take focus when they
  open, keep Tab inside (`lib/focus-trap.js`) and close on Escape, returning focus to the button
  that opened them. Targets are at least 24 px high with a pointer and 44 px on a phone.
- **The Terminal view has no input line.** An Attach button in the bar takes a file from disk by
  the same path as pasting an image into the terminal: uploaded, materialized in the pod, its
  path pasted into the CLI's input without Enter. Voice input stays a Workspace feature — the
  Terminal had none before.
- **Banners keep their place above the view** — decisions (#640), approvals, account notices,
  messages — and toasts (#614) sit at the top right, 12 px from the edge instead of under the
  removed bar, above every pane and popover so the Files or Browser pane never covers one.

## After the UX council (#655)

A multi-model UX review of the first version changed these:

- **The ⋯ menu's keyboard uses one list**: whatever is rendered and enabled right now. Phone-only
  items are `display:none` on a desktop. Counted as first or last, they let Shift+Tab leave the
  menu and sent the arrow keys to an item nobody could see. A menu with nothing to focus (a
  Viewer's details) focuses its labelled panel instead.
- **A key row for the terminal on touch screens** (Esc, Tab, Ctrl-C, ↑, ↓). A phone keyboard has
  none of these. Without the input line (#649) a person on a phone could not leave a CLI menu,
  complete a path or interrupt a command. The buttons prevent `pointerdown`, so a tap does not
  take focus from the terminal and close the keyboard. Below 520 px the row also holds Auto approve
  and Attach, which keeps the bar in one row.
- **The connection state is words, not a colour.** A healthy connection shows nothing.
  "Connecting…" and "Disconnected" show with an icon, which on a phone replaces the status dot in
  the ☰ button. The element stays a live region either way.
- **Which session:** at 1100 px and wider the bar starts with "● Running · title". On a phone the
  ☰ button carries the title.
- **Decision: below 520 px Share stays in ⋯, and the title has a 30 % minimum width.** The council
  asked both for the title to stay readable (S1) and for Share as a 44 px icon in the phone bar
  (S9); at 390 px the bar cannot hold both in one row. Measured in Chromium with the owner's bar
  (☰ + title, view switch, ⋯): with the Share icon the title showed "R…", without it "Refact…".
  The name is what tells the person which session the controls act on, and Share is one tap away
  in ⋯, so the title won. From 520 px Share is back in the bar.
- **The phone's navigation is a drawer on every page.** Stacked above Home or Settings it left the
  sessions list about one row high. Pages without a session get a bottom bar with the same ☰.
- **Short labels on a phone:** Auto approve reads "Auto"; Send, Queue and Stop show their mark;
  the placeholder is "Message the agent…". The full words stay in each accessible name. The
  account chip lives in ⋯, which has the switch and the billing line. Stop keeps its word wherever
  Send does: a bare grey square read as an empty checkbox.

## Rejected alternatives

- *Hide the header only while a session is open, keep the top bar elsewhere.* Search would then
  move between two places depending on the page, and a collapsed sidebar on the Home page would
  still need the bar for its expand button. One place for each control was simpler to learn.
- *Merge the session controls into the composer's own control row.* That row already holds
  attach, voice, model, account, auto approve, Stop and Send; adding the view switch, Pause,
  Share and the menu wrapped it to three lines at 390 px, and a viewer, a stopped session or the
  Terminal view has no composer at all — the controls would have needed a second home anyway.
- *Keep the Terminal's input line on phones only.* It was added when xterm.js could not take
  input on a phone keyboard; the hidden textarea it uses now does, and keeping the line on one
  width would mean two ways to type that behave differently (the line had no bracketed paste,
  attachments or queue).
- *Show the title in the bar always.* With the sidebar open it duplicates the highlighted entry
  next to it and costs the bar the room it needs at 1024 px with the Files pane open. From
  1100 px the room is there, and the bar shows it.
- *Keep Share as an icon in the phone bar.* It is a primary action, but with it the title fell to
  its first letter (see above). One tap into ⋯ was the smaller cost.
- *A terminal key row on every device.* With a hardware keyboard it is a row of buttons for keys
  the person already has. It shows on a touch screen and where the view is narrower than 520 px.

## Verification

Vitest pins the positions per role (`session-header.test.js`, `workspace-frame.test.js`,
`session-menu-focus.test.js`). `tests/WorkspaceFrameProof` runs against the real backend in
Chromium:

- the screenshots and target measurements (1440 and 390 px, light and dark, every role);
- the on-screen keyboard check (Android and iOS behaviour);
- the ⋯ menu keyboard and contrast check;
- typing into the terminal on a touch screen through a live session agent.

The numbers are in the pull request.

## Session problems (#666)

A counted disclosure beside ⋯ uses the same keyboard handling and shows only current problems.
Inline status paragraphs took conversation height even when the person could do nothing about
them. A toast alone would disappear while the problem persisted. Provider replacement and
handover status explain waiting input to shared readers, while the save warning and replacement
controls stay with the people who manage the session.

The last persistence frame is kept per session in the app so a pause from the sidebar or a
conversion from the list gets the same confirmation as the Workspace. A component-local flag
would disappear on navigation. Persisting it to browser storage could resurrect a warning for
a different login or an old run. This remains a client-side precaution, limited to status
received in this tab. The runtime reports recovery on the same socket.

The native modal starts on Cancel and keeps the rest of the app inert, including when opened
over a project move dialog. Live model changes keep the current conversation and skip the
prompt. A restart-mode pick stores a choice for later, so its confirmation says Save anyway.

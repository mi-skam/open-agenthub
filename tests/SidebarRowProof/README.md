# Sidebar row proof (#675)

On a touch screen the selected session row in the sidebar showed only its action icons. Its title
and status were not visible. `rows.cjs` measures this in the real frontend against the real
backend, at 1440×900 with a mouse, at 768×1024 with touch, and at 390×844 with touch and the drawer
open, in the light and dark themes. Generated screenshots and JSON go to the session's Files, not
into the repository.

For every sidebar row it records:

- `titleCovered`, `statusCovered`: the share of the title's rendered text and of the status line
  that a visible action strip covers.
- `titleTappable`: whether a tap on the title's first and last characters reaches the row rather
  than one of its actions.
- `buttons`: each action's size, and whether every sampled pixel of the promised square (44 px
  with a coarse pointer, 24 px with a fine one, 1 px inset) hits that button. Rounded corners are
  not hit-tested, so a plain `border-radius` fails this check.
- With a mouse, `layoutShiftOnHover`: whether any row moves when the pointer rests on another row.

## What it needs

The real-backend rig from the `agenthub-real-main-ux-rig` skill: the backend in OIDC mode,
Postgres, a kube-apiserver with a stand-in kubelet that reports session pods as Running, and an
HTTPS Vite on 5173 reached by the session browser over CDP. Seed real sessions as alice, including
one with a long title and a description. Then sign the browser in as alice.

```bash
node api.mjs alice POST /api/projects '{"name":"Website relaunch"}'
node api.mjs alice POST /api/sessions '{"title":"Migrate the billing service from the legacy queue to the new event bus and update every consumer","description":"Long-running refactor","agent":"Claude","mode":"Interactive","projectId":"<project>"}'
```

## Running it

Serve main on 5173 and run `SIDE=before`. Then serve this branch on 5173 and run `SIDE=after`.
Close any other CDP client that emulates touch first: emulation set by another client stays active
in the tab.

```bash
CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 SELECT=<long-titled session id> OUT=<dir> SIDE=after node rows.cjs
```

## Keyboard (`keyboard.cjs`)

This script starts without a selection, at 1440 with a mouse, at 768 with touch and at 390 with
the drawer open. It tabs from the session search through the sidebar and checks:

- Every row is exactly one Tab stop, and the stop shows a focus ring.
- With touch, no unselected row's actions are in the tab order.
- Shift+Tab goes back to the previous row.
- Enter selects the bottom row and Space switches to the one above.
- After each selection, Tab reaches the selected row's actions.
- The selected row and its actions are fully inside the scrolled sidebar. On the phone this is
  checked after closing the drawer with Escape and opening it again.

```bash
CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 OUT=<dir> SIDE=after node keyboard.cjs
```

For #678 select a long title **without a description** so the status is directly below it.
The desktop run measures the same selected row at rest, under the mouse and with keyboard
focus. It compares all row, title button and metadata rectangles and samples every interior
pixel of each target. With the new disclosure it also captures the open menu and its hit tests.

Use running sessions you own. With SIDE=after the keyboard walk opens More on the last row,
checks that each item can be hit inside the scroll area, wraps in both directions with Tab and
the arrow keys, and checks visible focus and Escape returning to More.

Use the same OUT directory and session order for both runs. The after run compares each idle
title box with its width on main, then checks the first unselected row under hover and focus.
The text can truncate sooner while the actions show. Every row must stay put and the title
must recover its original width when both pointer and focus leave.

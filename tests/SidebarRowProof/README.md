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
  than a button.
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

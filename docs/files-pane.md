# Files visibility belongs to the viewer

A presentation is shared session state. Replaying it on mount used to undo a local close.
Store explicit open and closed choices in browser storage by viewer and session, leaving
the initial presentation behavior intact until the viewer chooses. Link visitors share
a browser-local preference for the session so no access token becomes a storage key.
If storage is unavailable, the mounted pane still honors the choice.

Keeping only a component flag loses it on navigation. Dismissing the presentation on
close would change what other viewers see and would require write access. A revision
marker would let the next file interrupt someone who closed the pane.

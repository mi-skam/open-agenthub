# Reconnecting after resume, and notices for transient errors

#604 and #603. The page's sockets (agent terminal, shell, Workspace chat stream, session events,
browser view) come back on their own after the tab was away; short-lived errors are shown as
toasts. `frontend/src/lib/reconnect.js` and `frontend/src/lib/toasts.js`; proof in
`tests/ResumeReconnectProof/`.

## Why a close event was not enough

Every pane already reconnected from its socket's `close`. Three cases never produced one, or
produced it far too late:

- **A dropped network.** A WebSocket whose packets stop arriving stays `OPEN` until TCP gives
  up, many minutes later. Measured against the real backend: after a 20 s network drop the
  terminal still said "connected" 60 s later, with its output frozen.
- **A hidden tab.** Chrome throttles a hidden tab's timers (once a minute after five minutes
  hidden), so a retry scheduled while hidden ran long after the person had come back.
- **A suspended page** (frozen tab, back/forward cache): its sockets are gone without a close
  the panes would act on.

So the panes also listen for the moments the page can reconnect: `visibilitychange` to visible,
`online`, `pageshow` with `persisted`, and the lifecycle `resume`. A pane waiting out its retry
timer tries at once. A socket that still looks open is replaced only when the event says it
cannot be trusted ("stale"): after an `offline`, a freeze, a back/forward restore, or 60 s or
more hidden. That covers a laptop that slept on the same Wi-Fi, where the browser fires no
network event at all. A socket still in its handshake is left alone, because `limitHandshake`
already bounds it (#520). Events that arrive together (`online` right after `visible`) are folded
into one call, so a pane does not throw away the socket its first reconnect just opened.

**Rejected: an application-level ping.** A heartbeat would also catch a dead socket while the tab
stays in front, but it needs a reply from every endpoint behind the terminal proxy, including
the agent images, so the backend, the session agent and the browser runtime would all have to
change and roll together (`image.tag` moves every component). The events cover what the issue
reported, which is coming back to the tab, with a frontend-only change. A network change that
happens while the tab stays visible, and that the browser does not notice, is still detected
only when TCP gives up; reloading or switching tabs for a minute recovers it.

**Rejected: always replacing sockets on `visible`.** Every replacement redraws the terminal from
the agent's scrollback. Doing that on every tab switch flickers for no gain; 60 s is long enough
to skip quick switches and short enough for a sleeping laptop.

## Replays

The session agent sends its whole scrollback to every socket that attaches. Before, a reconnect
wrote that replay on top of what the previous socket had drawn, so the history appeared twice in
the terminal and every message twice in the chat stream. A pane now resets its terminal (or chat
log) when a socket for the same session opens again. The shell terminal is not reset: every shell
socket starts a new `bash` and gets no replay (`handleShell` in `common/server.js`), so the old
output stays above the new prompt.

## Backoff

The terminal and chat panes retried every 2 s, forever. They now back off from 1 s to 5 s with
±20 % jitter, so tabs left open across a backend restart do not all hit it in the same instant.
The cap is low because a starting session pod is the common case and the person is waiting for
it. The browser view and the events socket keep their existing 0.75 s to 10 s backoff. Fetching
the terminal URL needs a token; a failure there used to end the retries for good, and is now
retried like any other failure.

## Notices instead of raw error text

The session-list poll runs every 5 s, and its error went into a paragraph under the session list
as the raw `status body`: a bare `502` during a backend restart, a whole HTML page behind some
proxies. Nothing cleared it when the next poll succeeded, and on a phone that paragraph sits at
the top of the screen. That was the "endless unformatted error after sign-in" of #603: a real
transient failure, displayed badly and never removed.

Transient errors now go to one toast host. A toast says what happened in words
(`readableError`: the server's own `{ error }` sentence where there is one, otherwise the kind of
failure and the status), closes after 6 s, stays open while pointed at or focused, and has a
close button. A keyed toast (the session-list poll) appears once per outage: neither its timeout
nor the person closing it lets the next failed poll reopen it, until a successful poll clears the
key. Without that, a long outage showed it, closed it and showed it again every few seconds.
Errors that need action (a license that could not be activated) are sticky.

**Rejected: keeping the paragraph and clearing it on success.** It would still show raw text,
still in different places per layout, and every other component that reports a transient error
would need the same handling again.

The condition banners (insecure development mode, no administrator, data from API-key mode) stay
banners: they describe the installation, last until an operator acts, and are not errors of a
request.

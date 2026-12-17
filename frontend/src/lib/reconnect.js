// Bringing the page's sockets back after the tab was away (#604).
//
// Every pane already retried from its socket's close event, but that alone left a Workspace
// dead for minutes after the tab came back:
// - A hidden tab's timers are throttled (Chrome: once a minute after five minutes hidden), so a
//   retry scheduled while hidden fired long after the person had returned.
// - A socket whose network went away (laptop asleep, Wi-Fi switched, VPN dropped) stays OPEN
//   until TCP gives up, which takes many minutes; nothing closes it, so nothing retried.
// - A page restored from the back/forward cache, or a frozen tab that resumes, has lost its
//   sockets without the panes having seen a close they would act on.
// So the panes also listen here: on "visible again", "online", a back/forward restore and a
// lifecycle resume they retry at once instead of waiting out their timer, and when the event
// says the old socket cannot be trusted ("stale") they replace one that still looks open.

// Hidden this long and an open socket is replaced rather than trusted. Long enough that
// switching tabs for a moment does not redraw the terminal; short enough that a laptop that
// slept with the tab in front (the page is hidden while the lid is closed) comes back live.
export const STALE_AFTER_HIDDEN_MS = 60_000

// Several of these events arrive together ("online" right after "visible", "pageshow" with
// "visibilitychange"); they are folded into one call so a pane does not reconnect twice and
// throw away the socket its first reconnect just opened.
const COALESCE_MS = 200

/**
 * Calls `handler({ reason, stale })` whenever the page is in a position to reconnect.
 * Returns the function that stops listening.
 */
export function watchResume(handler, { win = globalThis.window, doc = globalThis.document, now = () => Date.now() } = {}) {
  if (!win || !doc) return () => {}
  let hiddenAt = doc.visibilityState === 'hidden' ? now() : null
  let offline = false
  let frozen = false
  let pending = null
  let timer

  function fire(reason, stale) {
    pending = { reason: pending?.reason || reason, stale: Boolean(pending?.stale || stale) }
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      const event = pending
      pending = null
      handler(event)
    }, COALESCE_MS)
  }

  function onVisibility() {
    if (doc.visibilityState === 'hidden') {
      hiddenAt = now()
      return
    }
    const away = hiddenAt === null ? 0 : now() - hiddenAt
    hiddenAt = null
    const stale = offline || frozen || away >= STALE_AFTER_HIDDEN_MS
    offline = false
    frozen = false
    fire('visible', stale)
  }
  function onOffline() { offline = true }
  // A connection made before the network went away is presumed dead, whatever its readyState.
  function onOnline() { offline = false; fire('online', true) }
  function onPageShow(event) { if (event?.persisted) fire('pageshow', true) }
  function onFreeze() { frozen = true }
  function onLifecycleResume() { frozen = false; fire('resume', true) }

  doc.addEventListener('visibilitychange', onVisibility)
  doc.addEventListener('freeze', onFreeze)
  doc.addEventListener('resume', onLifecycleResume)
  win.addEventListener('online', onOnline)
  win.addEventListener('offline', onOffline)
  win.addEventListener('pageshow', onPageShow)
  return () => {
    clearTimeout(timer)
    doc.removeEventListener('visibilitychange', onVisibility)
    doc.removeEventListener('freeze', onFreeze)
    doc.removeEventListener('resume', onLifecycleResume)
    win.removeEventListener('online', onOnline)
    win.removeEventListener('offline', onOffline)
    win.removeEventListener('pageshow', onPageShow)
  }
}

// Retry delay for the n-th consecutive failure (0-based): 1 s, 2 s, 4 s, then 5 s. Capped low
// because a session pod that is still starting is the common case, and the person is waiting
// for it; a resume event short-circuits the wait anyway. The jitter keeps every open tab from
// hitting a backend that just restarted in the same instant.
export const RECONNECT_BASE_MS = 1000
export const RECONNECT_MAX_MS = 5000
export function reconnectDelay(attempt, random = Math.random) {
  const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt))
  return Math.round(base * (0.8 + 0.4 * random()))
}

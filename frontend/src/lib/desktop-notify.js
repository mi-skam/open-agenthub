// Desktop notifications for session events (unit-tested transition detector +
// thin browser-Notification helpers). Sessions carry the shape stored by
// App.vue's refresh(): { id, title, phase, questionPending, questionOpen, questionTitle, ... }.

/** Phases a session can end in — entering one of them triggers an alert. */
const TERMINAL = { Succeeded: 'finished', Failed: 'failed' }

/**
 * Detects sessions that newly need attention between two polling snapshots.
 * State changes alert only for sessions present in BOTH snapshots. A session that is new in
 * `next` alerts only when someone else shared it with the caller (#601): the list is the one
 * place a recipient learns about a share, and a tab in the background would otherwise never
 * hear of it. The caller must not pass the empty snapshot before its first load as `prev`, or
 * every existing share would alert on page load.
 * Returns [{ id, title, kind: 'question'|'finished'|'failed'|'shared'|'shared-project', question?, by? }]:
 * a question dialog that opens (#361) alerts once with its question, even when questionPending
 * turns on in the same poll; a share alert carries who shared it as `by`, and for a project the
 * project's name as `title`.
 */
export function detectAlerts(prev, next) {
  const before = new Map(prev.map(s => [s.id, s]))
  const alerts = [...detectShares(prev, next)]
  for (const s of next) {
    const old = before.get(s.id)
    if (!old) continue
    // A viewer cannot answer, so a question alert would ask them for something they cannot do.
    if (s.accessRole === 'Viewer' && !(old.phase !== s.phase && Object.hasOwn(TERMINAL, s.phase))) continue
    if (!old.questionOpen && s.questionOpen) alerts.push({ id: s.id, title: s.title, kind: 'question', ...(s.questionTitle ? { question: s.questionTitle } : {}) })
    else if (!old.questionPending && s.questionPending && !s.questionOpen) alerts.push({ id: s.id, title: s.title, kind: 'question' })
    else if (old.phase !== s.phase && Object.hasOwn(TERMINAL, s.phase)) alerts.push({ id: s.id, title: s.title, kind: TERMINAL[s.phase] })
  }
  return alerts
}

const isShared = s => !!s.accessRole && s.accessRole !== 'Owner'
const projectKey = s => `${s.sharedBy || ''}\u0000${s.sharedViaProject}`

/**
 * Shares that are new in `next`. A project share opens every session in the project at once, so
 * it alerts once per project rather than once per session, and a new session in a project that
 * was already shared does not alert at all. A child reached through its parent's share
 * (`inheritedFrom`) is covered by the parent's alert, or arrived later under a known share.
 */
function detectShares(prev, next) {
  const known = new Set(prev.map(s => s.id))
  const knownProjects = new Set(prev.filter(s => isShared(s) && s.sharedViaProject).map(projectKey))
  const alerts = []
  for (const s of next) {
    if (known.has(s.id) || !isShared(s) || s.inheritedFrom) continue
    if (s.sharedViaProject) {
      const key = projectKey(s)
      if (knownProjects.has(key)) continue
      knownProjects.add(key)
      alerts.push({ id: s.id, title: s.sharedViaProject, kind: 'shared-project', ...(s.sharedBy ? { by: s.sharedBy } : {}) })
    } else {
      alerts.push({ id: s.id, title: s.title, kind: 'shared', ...(s.sharedBy ? { by: s.sharedBy } : {}) })
    }
  }
  return alerts
}

const KEY = 'desktopNotify'

/** Whether this browser supports desktop notifications at all. */
export const desktopNotifySupported = () => typeof Notification !== 'undefined'

/** Whether the user opted in to desktop notifications. */
export const desktopNotifyEnabled = () => localStorage.getItem(KEY) === '1'

/**
 * Persists the opt-in and asks the browser for permission when needed.
 * Resolves false when enabling failed because the browser denied permission
 * (or does not support notifications at all).
 */
export async function setDesktopNotify(on) {
  let permission = desktopNotifySupported() ? Notification.permission : 'denied'
  if (on && permission === 'default') permission = await Notification.requestPermission()
  localStorage.setItem(KEY, on ? '1' : '0')
  return !on || permission === 'granted'
}

/** Shows a desktop notification for one alert — only when enabled, permitted,
 *  and the tab is hidden (the in-app badge covers the visible case). */
export function showAlert(alert, onOpen) {
  if (!desktopNotifyEnabled()) return
  if (!desktopNotifySupported() || Notification.permission !== 'granted') return
  if (!document.hidden) return
  const body = {
    question: 'is waiting for your reply',
    finished: 'finished',
    failed: 'failed',
    shared: 'shared',
    'shared-project': 'shared'
  }[alert.kind]
  if (!body) return
  const sharer = alert.by || 'Someone'
  // Never throw: on some platforms (Chrome on Android, webviews) the page-context
  // constructor throws despite granted permission — the poll loop must survive that.
  try {
    // tag dedupes per session: a newer notification replaces the older one.
    const text = alert.kind === 'shared' ? `${sharer} shared session ${alert.title || alert.id} with you.`
      : alert.kind === 'shared-project' ? `${sharer} shared project ${alert.title} with you.`
        : alert.question ? `Session ${alert.title || alert.id} asks: ${alert.question}` : `Session ${alert.title || alert.id} ${body}.`
    const n = new Notification('Open AgentHub', { body: text, tag: `agenthub-${alert.id}` })
    n.onclick = () => { window.focus(); onOpen?.(alert.id); n.close() }
  } catch { /* notifications unavailable here — skip silently */ }
}

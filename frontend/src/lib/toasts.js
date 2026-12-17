// One place for short-lived messages (#603). Errors used to be written into whatever paragraph
// was nearest: the sidebar printed a failed session-list poll as raw "status body" (a bare "502"
// during a backend restart, a whole HTML page behind some proxies) and kept it there after the
// next poll had succeeded; on a phone that sidebar is the top of the screen. A toast is
// readable, can be closed, and goes on its own; one that needs the person to do something is
// `sticky` and stays until closed.
import { reactive } from 'vue'

export const TOAST_TIMEOUT_MS = 6000

export const toasts = reactive([])
const timers = new Map()
// Keys whose toast was closed, by the person or by its timeout: a poll that keeps failing must
// not reopen it every few seconds for as long as an outage lasts (seen in Chromium: shown, gone
// after six seconds, back with the next failed poll). Forgotten once the caller reports the
// condition is over (clearToast).
const dismissedKeys = new Set()
let nextId = 1

/**
 * @param {{ text: string, kind?: 'error'|'warn'|'ok'|'info', key?: string, sticky?: boolean, timeout?: number }} toast
 *   `key` makes repeated reports of one condition update a single toast instead of stacking.
 * @returns the toast's id, or null when the person already dismissed this key.
 */
export function notify({ text, kind = 'error', key, sticky = false, timeout = TOAST_TIMEOUT_MS }) {
  if (!text) return null
  if (key && dismissedKeys.has(key)) return null
  const existing = key ? toasts.find(toast => toast.key === key) : null
  if (existing) {
    existing.text = text
    existing.kind = kind
    existing.sticky = sticky
    return existing.id
  }
  const toast = { id: nextId++, key: key || null, text, kind, sticky }
  toasts.push(toast)
  if (!sticky) schedule(toast.id, timeout)
  return toast.id
}

function schedule(id, timeout) {
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => dismissToast(id), timeout))
}

function remove(id) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  const index = toasts.findIndex(toast => toast.id === id)
  if (index >= 0) toasts.splice(index, 1)
}

// Closed by the person or by its timeout.
export function dismissToast(id) {
  const toast = toasts.find(item => item.id === id)
  if (toast?.key) dismissedKeys.add(toast.key)
  remove(id)
}

// The condition behind a keyed toast is over: it goes, and the next failure may report again.
export function clearToast(key) {
  dismissedKeys.delete(key)
  const toast = toasts.find(item => item.key === key)
  if (toast) remove(toast.id)
}

// Hovering or focusing a toast holds it, so it does not vanish mid-sentence; leaving restarts
// the full timeout rather than the remainder, which is simpler and errs on the side of reading.
export function holdToast(id) {
  clearTimeout(timers.get(id))
  timers.delete(id)
}
export function releaseToast(id) {
  const toast = toasts.find(item => item.id === id)
  if (toast && !toast.sticky) schedule(id, TOAST_TIMEOUT_MS)
}

// Tests only.
export function resetToasts() {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  dismissedKeys.clear()
  toasts.splice(0, toasts.length)
}

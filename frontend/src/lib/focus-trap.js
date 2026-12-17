// Keyboard handling for the popovers that open upwards from the session bar (#648): Tab and
// Shift+Tab stay inside the open popover, and Escape closes it. Without the trap, Tab from the last
// field of the Share panel moved focus back into the conversation behind an open panel, and the
// person lost where they were.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function focusableIn(container) {
  return [...(container?.querySelectorAll(FOCUSABLE) || [])].filter(el => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true')
}

// Returns true when it handled the key.
export function trapKeydown(event, container, close) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return true
  }
  if (event.key !== 'Tab') return false
  const items = focusableIn(container)
  if (!items.length) return false
  const first = items[0]
  const last = items[items.length - 1]
  const active = container.ownerDocument.activeElement
  if (event.shiftKey && (active === first || !container.contains(active))) { event.preventDefault(); last.focus(); return true }
  if (!event.shiftKey && (active === last || !container.contains(active))) { event.preventDefault(); first.focus(); return true }
  return false
}

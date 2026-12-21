// Keyboard handling for the popovers that open upwards from the session bar (#648): Tab and
// Shift+Tab stay inside the open popover, and Escape closes it. Without the trap, Tab from the last
// field of the Share panel moved focus back into the conversation behind an open panel, and the
// person lost where they were.
// A <details> summary is focusable natively; left out, Tab and the arrow keys skipped the ⋯
// menu's Secrets list (#684 review) and the wrap-around jumped past it.
const FOCUSABLE = 'details > summary:first-of-type, a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Rendered means laid out: a phone-only menu item is display:none on a desktop (and the reverse),
// and focusing it does nothing. Counting it as the first or last item let Shift+Tab out of the
// ⋯ menu and sent the arrow keys to an item nobody could see (#655 council, B1).
function rendered(el) {
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true })
  const view = el.ownerDocument.defaultView
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const style = view.getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  return true
}

export function focusableIn(container) {
  return [...(container?.querySelectorAll(FOCUSABLE) || [])]
    .filter(el => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true' && rendered(el))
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
  // Nothing to move to (a Viewer's menu can be details only): focus stays on the panel itself.
  if (!items.length) { event.preventDefault(); container.focus(); return true }
  const first = items[0]
  const last = items[items.length - 1]
  const active = container.ownerDocument.activeElement
  if (event.shiftKey && (active === first || !container.contains(active))) { event.preventDefault(); last.focus(); return true }
  if (!event.shiftKey && (active === last || !container.contains(active))) { event.preventDefault(); first.focus(); return true }
  return false
}

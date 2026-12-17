// How much of the layout viewport an on-screen keyboard covers, as `--keyboard-inset` on the root
// element (#648). The session bar and the composer sit at the bottom of the Workspace now; on a
// browser that overlays the keyboard instead of resizing the page (iOS Safari, and Chrome without
// interactive-widget support), both would sit under it while the person types. The Workspace pads
// its bottom by this inset, so they stay above the keyboard and the conversation shrinks instead.
export function keyboardInset(win) {
  const viewport = win.visualViewport
  if (!viewport) return 0
  return Math.max(0, Math.round(win.innerHeight - viewport.height - viewport.offsetTop))
}

export function watchKeyboardInset(win = window) {
  const viewport = win.visualViewport
  if (!viewport) return () => {}
  const update = () => win.document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset(win)}px`)
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  update()
  return () => {
    viewport.removeEventListener('resize', update)
    viewport.removeEventListener('scroll', update)
  }
}

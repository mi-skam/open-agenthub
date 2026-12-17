import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RECONNECT_MAX_MS, STALE_AFTER_HIDDEN_MS, reconnectDelay, watchResume } from './reconnect.js'

// Plain EventTargets instead of happy-dom: the test drives visibilityState and the clock itself.
function page() {
  const win = new EventTarget()
  const doc = new EventTarget()
  doc.visibilityState = 'visible'
  let clock = 0
  return {
    win, doc,
    now: () => clock,
    advance(ms) { clock += ms },
    hide() { doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')) },
    show() { doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange')) }
  }
}

describe('watchResume', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('reports a short tab switch as a resume that may keep its sockets', async () => {
    const p = page()
    const events = []
    watchResume(e => events.push(e), p)
    p.hide(); p.advance(5_000); p.show()
    await vi.runAllTimersAsync()
    expect(events).toEqual([{ reason: 'visible', stale: false }])
  })

  it('marks a long absence stale, so an open socket is replaced', async () => {
    const p = page()
    const events = []
    watchResume(e => events.push(e), p)
    p.hide(); p.advance(STALE_AFTER_HIDDEN_MS); p.show()
    await vi.runAllTimersAsync()
    expect(events).toEqual([{ reason: 'visible', stale: true }])
  })

  it('marks the return stale when the network dropped while the tab was hidden', async () => {
    const p = page()
    const events = []
    watchResume(e => events.push(e), p)
    p.hide()
    p.win.dispatchEvent(new Event('offline'))
    p.advance(1_000)
    p.show()
    await vi.runAllTimersAsync()
    expect(events).toEqual([{ reason: 'visible', stale: true }])
  })

  // "online" and "visible" often arrive together; two calls would make a pane reconnect twice
  // and discard the socket its first reconnect had just opened.
  it('folds events that arrive together into one stale call', async () => {
    const p = page()
    const events = []
    watchResume(e => events.push(e), p)
    p.hide(); p.advance(1_000)
    p.win.dispatchEvent(new Event('online'))
    p.show()
    await vi.runAllTimersAsync()
    expect(events).toEqual([{ reason: 'online', stale: true }])
  })

  it('treats a back/forward restore and a lifecycle resume as stale, a fresh pageshow not at all', async () => {
    const p = page()
    const events = []
    watchResume(e => events.push(e), p)
    p.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    await vi.runAllTimersAsync()
    expect(events).toEqual([])
    p.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    await vi.runAllTimersAsync()
    p.doc.dispatchEvent(new Event('freeze'))
    p.doc.dispatchEvent(new Event('resume'))
    await vi.runAllTimersAsync()
    expect(events).toEqual([{ reason: 'pageshow', stale: true }, { reason: 'resume', stale: true }])
  })

  it('stops listening', async () => {
    const p = page()
    const events = []
    const stop = watchResume(e => events.push(e), p)
    stop()
    p.win.dispatchEvent(new Event('online'))
    await vi.runAllTimersAsync()
    expect(events).toEqual([])
  })
})

describe('reconnectDelay', () => {
  it('doubles from one second up to the cap, within the jitter', () => {
    expect(reconnectDelay(0, () => 0.5)).toBe(1000)
    expect(reconnectDelay(1, () => 0.5)).toBe(2000)
    expect(reconnectDelay(2, () => 0.5)).toBe(4000)
    expect(reconnectDelay(9, () => 0.5)).toBe(RECONNECT_MAX_MS)
    expect(reconnectDelay(0, () => 0)).toBe(800)
    expect(reconnectDelay(9, () => 0.999)).toBeLessThanOrEqual(RECONNECT_MAX_MS * 1.2)
  })
})

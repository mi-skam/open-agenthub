// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import TerminalPane from './TerminalPane.vue'
import WorkspaceStream from './workspace/WorkspaceStream.vue'
import { terminalUrl } from '../api.js'

// #604: the panes come back on their own after the tab was away or the network dropped.
const mocks = vi.hoisted(() => ({ terminals: [], sockets: [] }))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    constructor(options) {
      this.options = options; this.cols = 80; this.rows = 24; this.written = []; this.resets = 0
      this.buffer = { active: { baseY: 0, getLine: () => ({ translateToString: () => '' }) } }
      mocks.terminals.push(this)
    }
    loadAddon() {} open() {} dispose() {} resize() {} clear() {} onData() {}
    write(data, callback) { this.written.push(data); callback?.() }
    reset() { this.resets += 1; this.written = [] }
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} proposeDimensions() { return null } } }))
vi.mock('../api.js', () => ({
  api: { getTranscript: vi.fn().mockResolvedValue('') },
  terminalUrl: vi.fn().mockResolvedValue('ws://terminal'),
  shellUrl: vi.fn().mockResolvedValue('ws://shell'),
  sharedTerminalUrl: vi.fn().mockReturnValue('ws://shared'),
  getSharedTranscript: vi.fn().mockResolvedValue('')
}))

class MockSocket {
  static OPEN = 1
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; mocks.sockets.push(this) }
  addEventListener() {}
  send(value) { this.sent.push(value) }
  close() { this.closed = true; this.readyState = 3 }
  accept() { this.readyState = 1; this.onopen?.() }
  deliver(data) { this.onmessage?.({ data }) }
}

const running = { id: 's1', phase: 'Running' }

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('reconnect after the tab was away (#604)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.terminals.length = 0
    mocks.sockets.length = 0
    terminalUrl.mockReset().mockResolvedValue('ws://terminal')
    globalThis.WebSocket = MockSocket
    globalThis.ResizeObserver = class { observe() {} disconnect() {} }
    globalThis.requestAnimationFrame = () => 0
    globalThis.cancelAnimationFrame = () => {}
    setVisibility('visible')
  })
  afterEach(() => vi.useRealTimers())

  it('keeps retrying when the terminal url cannot be fetched (no token while offline)', async () => {
    terminalUrl.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const wrapper = mount(TerminalPane, { props: { session: running } })
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.sockets).toHaveLength(0)
    expect(wrapper.emitted('status').at(-1)).toEqual(['disconnected'])
    await vi.advanceTimersByTimeAsync(1_200)
    expect(mocks.sockets).toHaveLength(1)
    wrapper.unmount()
  })

  it('replaces an open socket when the network comes back, and redraws instead of repeating the replay', async () => {
    const wrapper = mount(TerminalPane, { props: { session: running } })
    await vi.advanceTimersByTimeAsync(0)
    const first = mocks.sockets[0]
    first.accept()
    first.deliver('history')
    const term = mocks.terminals[0]
    expect(term.written).toEqual(['history'])

    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(250)
    expect(first.closed).toBe(true)
    expect(mocks.sockets).toHaveLength(2)
    const second = mocks.sockets[1]
    second.accept()
    second.deliver('history')
    expect(term.resets).toBe(1)
    expect(term.written).toEqual(['history'])
    wrapper.unmount()
  })

  it('retries at once when the tab becomes visible instead of waiting out the backoff', async () => {
    const wrapper = mount(TerminalPane, { props: { session: running } })
    await vi.advanceTimersByTimeAsync(0)
    const first = mocks.sockets[0]
    first.accept()
    setVisibility('hidden')
    // Four failed attempts while hidden: the next one would be five seconds away.
    for (let i = 0; i < 4; i++) {
      const socket = mocks.sockets.at(-1)
      socket.readyState = 3
      socket.onclose()
      await vi.advanceTimersByTimeAsync(5_000)
    }
    const count = mocks.sockets.length
    mocks.sockets.at(-1).readyState = 3
    mocks.sockets.at(-1).onclose()
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(250)
    expect(mocks.sockets.length).toBe(count + 1)
    wrapper.unmount()
  })

  it('leaves an open socket alone after a short tab switch', async () => {
    const wrapper = mount(TerminalPane, { props: { session: running } })
    await vi.advanceTimersByTimeAsync(0)
    mocks.sockets[0].accept()
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(3_000)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(250)
    expect(mocks.sockets).toHaveLength(1)
    expect(mocks.sockets[0].closed).toBe(false)
    wrapper.unmount()
  })

  it('rebuilds the conversation from the replay instead of listing every message twice', async () => {
    const line = JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' } }) + '\n'
    const wrapper = mount(WorkspaceStream, { props: { session: running } })
    await vi.advanceTimersByTimeAsync(0)
    mocks.sockets[0].accept()
    mocks.sockets[0].deliver(line)
    await vi.advanceTimersByTimeAsync(0)
    const before = wrapper.findAll('[data-chat-item], .msg, article').length

    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(250)
    expect(mocks.sockets).toHaveLength(2)
    mocks.sockets[1].accept()
    mocks.sockets[1].deliver(line)
    await vi.advanceTimersByTimeAsync(0)
    expect(wrapper.text().match(/hello/g)).toHaveLength(1)
    expect(wrapper.findAll('[data-chat-item], .msg, article').length).toBe(before)
    wrapper.unmount()
  })
})

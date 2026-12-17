// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ToastHost from '../components/ToastHost.vue'
import { TOAST_TIMEOUT_MS, clearToast, notify, resetToasts, toasts } from './toasts.js'
import { readableError } from './errors.js'

describe('toasts (#603)', () => {
  beforeEach(() => { vi.useFakeTimers(); resetToasts() })
  afterEach(() => vi.useRealTimers())

  it('closes a transient toast on its own and keeps a sticky one', async () => {
    notify({ text: 'Saved', kind: 'ok' })
    notify({ text: 'Payment needs you', kind: 'warn', sticky: true })
    await vi.advanceTimersByTimeAsync(TOAST_TIMEOUT_MS)
    expect(toasts.map(t => t.text)).toEqual(['Payment needs you'])
  })

  it('closes on the button, with readable text and an alert role for errors', async () => {
    notify({ text: 'The server cannot be reached.' })
    const wrapper = mount(ToastHost)
    await wrapper.vm.$nextTick()
    const toast = wrapper.get('[data-toast]')
    expect(toast.attributes('role')).toBe('alert')
    expect(toast.text()).toContain('The server cannot be reached.')
    await wrapper.get('[data-toast-close]').trigger('click')
    expect(wrapper.find('[data-toast]').exists()).toBe(false)
  })

  it('holds a toast while the pointer is on it', async () => {
    notify({ text: 'Reading this' })
    const wrapper = mount(ToastHost)
    await wrapper.vm.$nextTick()
    await wrapper.get('[data-toast]').trigger('mouseenter')
    await vi.advanceTimersByTimeAsync(TOAST_TIMEOUT_MS * 2)
    expect(toasts).toHaveLength(1)
    await wrapper.get('[data-toast]').trigger('mouseleave')
    await vi.advanceTimersByTimeAsync(TOAST_TIMEOUT_MS)
    expect(toasts).toHaveLength(0)
  })

  // A poll that fails every five seconds must neither stack toasts nor reopen one the person closed.
  it('does not reopen a keyed toast after its timeout while the condition lasts', async () => {
    notify({ key: 'poll', text: 'down' })
    await vi.advanceTimersByTimeAsync(TOAST_TIMEOUT_MS)
    expect(toasts).toHaveLength(0)
    notify({ key: 'poll', text: 'still down' })
    expect(toasts).toHaveLength(0)
    clearToast('poll')
    notify({ key: 'poll', text: 'down again' })
    expect(toasts.map(t => t.text)).toEqual(['down again'])
  })

  it('keeps one toast per key and respects a dismissal until the condition clears', async () => {
    notify({ key: 'poll', text: 'down' })
    notify({ key: 'poll', text: 'still down' })
    expect(toasts.map(t => t.text)).toEqual(['still down'])
    const wrapper = mount(ToastHost)
    await wrapper.vm.$nextTick()
    await wrapper.get('[data-toast-close]').trigger('click')
    notify({ key: 'poll', text: 'down again' })
    expect(toasts).toHaveLength(0)
    clearToast('poll')
    notify({ key: 'poll', text: 'next outage' })
    expect(toasts.map(t => t.text)).toEqual(['next outage'])
  })
})

describe('readableError', () => {
  it('turns a proxy error page into a sentence', () => {
    const e = Object.assign(new Error('502 <html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>'), { status: 502 })
    expect(readableError(e)).toBe('The server is not responding right now (HTTP 502). The page keeps trying.')
  })
  it('keeps the server\'s own sentence', () => {
    expect(readableError(new Error('403 {"error":"Only admins may do this."}'))).toBe('Only admins may do this.')
  })
  it('names a network failure', () => {
    expect(readableError(new TypeError('Failed to fetch'))).toMatch(/cannot be reached/)
  })
  it('does not print a JSON body without a sentence', () => {
    expect(readableError(new Error('500 {"type":"x","traceId":"abc"}'))).toBe('The request failed (HTTP 500).')
  })
})

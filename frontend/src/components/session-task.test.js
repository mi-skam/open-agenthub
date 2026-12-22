// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import SessionTask from './SessionTask.vue'

// happy-dom does no layout; the clamp is decided by these two numbers in a browser.
function layout(scrollHeight, clientHeight) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight)
}

describe('session task (#724)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('offers no toggle when the task fits its lines', () => {
    layout(36, 36)
    const wrapper = mount(SessionTask, { props: { text: 'Short task' } })
    expect(wrapper.get('[data-session-task-text]').classes()).toContain('clamped')
    expect(wrapper.find('[data-session-task-toggle]').exists()).toBe(false)
  })

  it('clamps a long task and opens it with Show all', async () => {
    layout(180, 54)
    const wrapper = mount(SessionTask, { props: { text: 'line\n'.repeat(12) } })
    await flushPromises()
    const toggle = wrapper.get('[data-session-task-toggle]')
    expect(toggle.text()).toBe('Show all')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe(wrapper.get('[data-session-task-text]').attributes('id'))
    await toggle.trigger('click')
    expect(wrapper.get('[data-session-task-text]').classes()).not.toContain('clamped')
    expect(toggle.text()).toBe('Show less')
    expect(toggle.attributes('aria-expanded')).toBe('true')
  })

  it('makes an opened task that still overflows a focusable, named scroll region, and plain again when closed (#728)', async () => {
    layout(900, 300)
    const wrapper = mount(SessionTask, { props: { text: 'line\n'.repeat(200) } })
    await flushPromises()
    const text = wrapper.get('[data-session-task-text]')
    expect(text.attributes('tabindex')).toBeUndefined()
    await wrapper.get('[data-session-task-toggle]').trigger('click')
    await flushPromises()
    expect(text.attributes('tabindex')).toBe('0')
    expect(text.attributes('role')).toBe('region')
    expect(text.attributes('aria-label')).toBe('Task, full text')
    expect(text.attributes('data-menu-scrolls')).toBe('')
    await wrapper.get('[data-session-task-toggle]').trigger('click')
    await flushPromises()
    expect(text.attributes('tabindex')).toBeUndefined()
    expect(text.attributes('data-menu-scrolls')).toBeUndefined()
  })

  it('shows slotted actions beside the toggle even when the task fits', () => {
    layout(18, 18)
    const wrapper = mount(SessionTask, { props: { text: 'Short' }, slots: { default: '<button data-task-edit>Edit task</button>' } })
    expect(wrapper.find('[data-session-task-toggle]').exists()).toBe(false)
    expect(wrapper.find('[data-task-edit]').exists()).toBe(true)
  })
})

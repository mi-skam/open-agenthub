// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import SessionMenu from './SessionMenu.vue'

// The ⋯ menu holds phone-only items (hidden on a desktop by CSS) next to items for everyone, and a
// Viewer's menu can be details only. Entry, the arrow keys and Tab must use what is rendered (#655
// council, B1). Hidden items are inline display:none here: scoped styles are not loaded in tests.
const owner = `
  <div class="menu-info">details</div>
  <button class="narrow-only" style="display:none" data-phone>Pause</button>
  <button data-first>Files</button>
  <button disabled>Messages</button>
  <button data-last>Edit</button>
  <button class="narrow-only" style="display:none" data-phone>Share</button>`
const viewer = '<div class="menu-info">details only</div>'

let wrapper
afterEach(() => wrapper?.unmount())
const make = slot => { wrapper = mount(SessionMenu, { slots: { default: slot }, attachTo: document.body }); return wrapper }
const key = (el, key, shiftKey = false) => el.trigger('keydown', { key, shiftKey })
async function openMenu(w) { await w.get('[data-session-menu-toggle]').trigger('click'); await nextTick(); await nextTick() }

describe('session menu keyboard (B1)', () => {
  it('enters on the first rendered item and wraps arrows and Tab over rendered, enabled items only', async () => {
    const w = make(owner)
    await openMenu(w)
    expect(document.activeElement.hasAttribute('data-first')).toBe(true)
    await key(w.get('[data-first]'), 'ArrowUp')
    expect(document.activeElement.hasAttribute('data-last')).toBe(true)
    await key(w.get('[data-last]'), 'ArrowDown')
    expect(document.activeElement.hasAttribute('data-first')).toBe(true)
    await key(w.get('[data-first]'), 'Tab', true)
    expect(document.activeElement.hasAttribute('data-last')).toBe(true)
    await key(w.get('[data-last]'), 'Tab')
    expect(document.activeElement.hasAttribute('data-first')).toBe(true)
  })

  it('reaches the phone items when they are rendered', async () => {
    const w = make(owner.replaceAll(' style="display:none"', ''))
    await openMenu(w)
    expect(document.activeElement.textContent).toBe('Pause')
    await key(w.get('[data-phone]'), 'ArrowUp')
    expect(document.activeElement.textContent).toBe('Share')
  })

  it('focuses the labelled panel when it holds details only, keeps Tab in it, and returns focus on Escape', async () => {
    const w = make(viewer)
    await openMenu(w)
    const panel = w.get('[data-session-menu-panel]')
    expect(document.activeElement).toBe(panel.element)
    expect(panel.attributes('aria-label')).toBe('Session details and actions')
    await key(panel, 'Tab')
    expect(document.activeElement).toBe(panel.element)
    await key(panel, 'Escape')
    expect(w.get('[data-session-menu-toggle]').attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(w.get('[data-session-menu-toggle]').element)
  })
})

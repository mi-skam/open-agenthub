// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { trapKeydown } from './focus-trap.js'
import { keyboardInset } from './viewport-keyboard.js'

function panel() {
  document.body.innerHTML = '<div id="p"><button id="a">A</button><input id="b"><button id="c" disabled>C</button><button id="d">D</button></div><button id="out">out</button>'
  return document.getElementById('p')
}
const key = (key, shiftKey = false) => ({ key, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn() })

describe('popover focus trap', () => {
  it('wraps Tab and Shift+Tab inside the popover, skipping disabled controls', () => {
    const p = panel()
    document.getElementById('d').focus()
    const tab = key('Tab')
    expect(trapKeydown(tab, p, () => {})).toBe(true)
    expect(tab.preventDefault).toHaveBeenCalled()
    expect(document.activeElement.id).toBe('a')
    expect(trapKeydown(key('Tab', true), p, () => {})).toBe(true)
    expect(document.activeElement.id).toBe('d')
    document.getElementById('b').focus()
    expect(trapKeydown(key('Tab'), p, () => {})).toBe(false)
  })

  it('closes on Escape', () => {
    const close = vi.fn()
    const esc = key('Escape')
    expect(trapKeydown(esc, panel(), close)).toBe(true)
    expect(close).toHaveBeenCalled()
    expect(esc.stopPropagation).toHaveBeenCalled()
  })
})

describe('keyboard inset', () => {
  it('is what the visual viewport leaves uncovered at the bottom, never negative', () => {
    expect(keyboardInset({ innerHeight: 800, visualViewport: { height: 480, offsetTop: 0 } })).toBe(320)
    expect(keyboardInset({ innerHeight: 800, visualViewport: { height: 480, offsetTop: 20 } })).toBe(300)
    expect(keyboardInset({ innerHeight: 800, visualViewport: { height: 900, offsetTop: 0 } })).toBe(0)
    expect(keyboardInset({ innerHeight: 800 })).toBe(0)
  })
})

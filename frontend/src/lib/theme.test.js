// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import InterfaceSettings from '../components/InterfaceSettings.vue'
import {
  THEME_KEY, activeTheme, applyTheme, resolveTheme, saveThemePreference, terminalTheme, themePreference
} from './theme.js'
import { contrast } from './contrast.js'

// happy-dom gives import.meta.url an http: scheme, so files are found from the frontend root.
const read = path => readFileSync(resolve(__dirname, '../..', path), 'utf8')
const bootScript = read('public/theme-boot.js')

function systemPrefersDark(dark) {
  vi.stubGlobal('matchMedia', query => ({ matches: query.includes('dark') ? dark : !dark, addEventListener() {} }))
}

// Runs the real boot script the way <head> does: against a fresh <html> and the given storage.
function runBoot({ saved, dark }) {
  const attributes = {}
  runInNewContext(bootScript, {
    localStorage: { getItem: key => (key === THEME_KEY ? saved ?? null : null) },
    window: { matchMedia: query => ({ matches: query.includes('dark') ? dark : !dark }) },
    document: { documentElement: { setAttribute: (name, value) => { attributes[name] = value } } }
  })
  return attributes['data-theme']
}

beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.theme })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('theme preference', () => {
  it('follows the system by default and resolves an explicit choice regardless of it', () => {
    systemPrefersDark(false)
    expect(themePreference()).toBe('system')
    expect(resolveTheme()).toBe('light')
    expect(resolveTheme('dark')).toBe('dark')
    systemPrefersDark(true)
    expect(resolveTheme()).toBe('dark')
    expect(resolveTheme('light')).toBe('light')
  })

  it('stays dark when neither storage nor the system can answer', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') } })
    vi.stubGlobal('matchMedia', undefined)
    expect(themePreference()).toBe('system')
    expect(resolveTheme()).toBe('dark')
  })

  it('ignores an unknown stored value and rejects an unknown choice', () => {
    localStorage.setItem(THEME_KEY, 'sepia')
    expect(themePreference()).toBe('system')
    expect(() => saveThemePreference('sepia')).toThrow()
  })

  it('applies a choice to <html> at once and keeps it for the next load', () => {
    systemPrefersDark(true)
    saveThemePreference('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(activeTheme.value).toBe('light')
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
    expect(applyTheme()).toBe('light')
  })
})

describe('first paint (public/theme-boot.js)', () => {
  // The boot script cannot import theme.js; these cases pin the two to the same answers.
  it.each([
    [undefined, true, 'dark'], [undefined, false, 'light'],
    ['system', false, 'light'], ['system', true, 'dark'],
    ['light', true, 'light'], ['dark', false, 'dark'], ['sepia', false, 'light']
  ])('stored %s with a dark system %s gives %s, as theme.js does', (saved, dark, expected) => {
    expect(runBoot({ saved, dark })).toBe(expected)
    if (saved) localStorage.setItem(THEME_KEY, saved)
    systemPrefersDark(dark)
    expect(resolveTheme()).toBe(expected)
  })

  it('is loaded from <head> before the app script', () => {
    const html = read('index.html')
    const boot = html.indexOf('<script src="/theme-boot.js"></script>')
    expect(boot).toBeGreaterThan(-1)
    expect(boot).toBeLessThan(html.indexOf('</head>'))
    expect(boot).toBeLessThan(html.indexOf('type="module"'))
  })
})

describe('settings', () => {
  it('switches the page when a theme is picked and shows the stored choice after remount', async () => {
    systemPrefersDark(true)
    const wrapper = mount(InterfaceSettings)
    expect(wrapper.get('input[name=theme][value=system]').element.checked).toBe(true)
    await wrapper.get('input[name=theme][value=light]').setValue(true)
    expect(document.documentElement.dataset.theme).toBe('light')
    wrapper.unmount()
    const again = mount(InterfaceSettings)
    expect(again.get('input[name=theme][value=light]').element.checked).toBe(true)
    again.unmount()
  })

  it('still shows the theme when the browser refuses to store it, and says so', async () => {
    const wrapper = mount(InterfaceSettings)
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() { throw new Error('quota') } })
    await wrapper.get('input[name=theme][value=light]').setValue(true)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(wrapper.get('.appearance [role=alert]').text()).toContain('could not be saved')
    wrapper.unmount()
  })
})

describe('terminal theme', () => {
  // A CLI writes plain ANSI colours on the terminal background; each must stay readable there.
  const ansi = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite']
  it('keeps every light ANSI colour at 4.5:1 against the light background', () => {
    const light = terminalTheme('light')
    for (const name of ansi) expect(contrast(light[name], light.background), name).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light.foreground, light.background)).toBeGreaterThanOrEqual(4.5)
  })
  it('matches the surface tokens, so the pane around the canvas has no seam', () => {
    const css = read('src/theme.css')
    expect(css).toMatch(new RegExp(`--term-bg: ${terminalTheme('dark').background};`))
    expect(css).toMatch(new RegExp(`--term-bg: ${terminalTheme('light').background};`))
  })
})

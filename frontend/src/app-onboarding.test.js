// @vitest-environment happy-dom
// When the getting-started guide (#692) opens by itself, and how it is reached again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import App from './App.vue'

const mocks = vi.hoisted(() => ({
  api: { listSessions: vi.fn(), listProjects: vi.fn(), adminAccess: vi.fn(), getOnboarding: vi.fn(), saveOnboarding: vi.fn() },
  auth: { enabled: true, isAuthenticated: true, user: 'alice', login: vi.fn(), logout: vi.fn() },
  config: { gitEnabled: false, version: 'dev', repoUrl: '' }
}))
vi.mock('./api.js', () => ({ api: mocks.api, auth: mocks.auth, config: mocks.config }))
const stubs = { ProjectSidebar: true, SettingsView: true, AdminView: true, NewSessionDialog: { props: ['initialPrompt'], template: '<div data-new-stub>{{ initialPrompt }}</div>' },
  EditSessionDialog: true, DuplicateSessionDialog: true, ShareSessionDialog: true, SharedSessionView: true, TerminalView: true,
  HomeView: { template: '<div data-home-stub />' },
  OnboardingGuide: { props: ['state'], emits: ['new', 'close'], template: `<div data-guide-stub><button data-stub-new @click="$emit('new', 'Do this')" /></div>` } }

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(1)
  mocks.api.listSessions.mockResolvedValue([])
  mocks.api.listProjects.mockResolvedValue([])
  mocks.api.adminAccess.mockResolvedValue({ isAdmin: false })
  mocks.api.getOnboarding.mockResolvedValue(null)
})
afterEach(() => { vi.restoreAllMocks() })

async function app(path = '/') {
  history.replaceState({}, '', path)
  const wrapper = mount(App, { global: { stubs }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

describe('getting-started guide in the app', () => {
  it('opens by itself on Home for a new user and moves the address to /getting-started', async () => {
    const wrapper = await app()
    expect(wrapper.find('[data-guide-stub]').exists()).toBe(true)
    expect(location.pathname).toBe('/getting-started')
    wrapper.unmount()
  })

  it('stays closed for a user who owns sessions, or who saw it before', async () => {
    mocks.api.listSessions.mockResolvedValue([{ id: 's1', title: 'Existing', phase: 'Running' }])
    let wrapper = await app()
    expect(wrapper.find('[data-guide-stub]').exists()).toBe(false)
    wrapper.unmount()
    mocks.api.listSessions.mockResolvedValue([])
    mocks.api.getOnboarding.mockResolvedValue({ version: 1, done: [], demoSessionIds: [], dismissedAt: '2026-12-21T00:00:00Z' })
    wrapper = await app()
    expect(wrapper.find('[data-guide-stub]').exists()).toBe(false)
    await wrapper.get('[data-nav-guide]').trigger('click')
    expect(wrapper.find('[data-guide-stub]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('does not take over a direct link to a settings page', async () => {
    const wrapper = await app('/settings/credentials')
    expect(wrapper.find('[data-guide-stub]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('hands the example task to the New session page', async () => {
    const wrapper = await app('/getting-started')
    await wrapper.get('[data-stub-new]').trigger('click')
    expect(wrapper.get('[data-new-stub]').text()).toBe('Do this')
    wrapper.unmount()
  })
})

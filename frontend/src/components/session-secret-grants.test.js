// @vitest-environment happy-dom
// #684: a session's secrets are no longer a row above the Workspace conversation. Grants are edited
// in Edit session — scheduled sessions included (#301) — and the effective list is read-only in the
// ⋯ session details, for everyone the hub reports it to.
import { beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { api } from '../api.js'
import SessionWorkspace from './SessionWorkspace.vue'
import EditSessionDialog from './EditSessionDialog.vue'
import TerminalView from './TerminalView.vue'

vi.mock('../api.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    getSharedConversation: vi.fn().mockResolvedValue({ source: 'scrollback', entries: [], text: '', nextOffset: 0, length: 0 }),
    api: {
      ...actual.api,
      sessionFileCapabilities: vi.fn().mockResolvedValue({ limits: { presentationPollMilliseconds: 60_000 } }),
      listSessionFiles: vi.fn().mockResolvedValue([]),
      getFilePresentation: vi.fn().mockResolvedValue(null),
      getConversation: vi.fn().mockResolvedValue({ source: 'scrollback', entries: [], text: '', nextOffset: 0, length: 0 }),
      listPermissions: vi.fn().mockResolvedValue([]),
      listSessionMessages: vi.fn().mockResolvedValue([]),
      listProviderAccounts: vi.fn().mockResolvedValue({}),
      providerSwitchStatus: vi.fn().mockResolvedValue({ available: false, reason: 'Not now.' }),
      sessionModels: vi.fn().mockResolvedValue({ models: [] }),
      getCredentialStatus: vi.fn().mockResolvedValue({}),
      getAllowedAgents: vi.fn().mockResolvedValue({ agents: [] }),
      mcpServers: vi.fn().mockResolvedValue([]),
      listGitPats: vi.fn().mockResolvedValue([]),
      gitProviders: vi.fn().mockResolvedValue([]),
      listSecrets: vi.fn(),
      listProjects: vi.fn(),
      updateSession: vi.fn()
    }
  }
})

const session = {
  id: 's1', title: 'Coder', phase: 'Running', mode: 'Interactive', agent: 'Claude', authMode: 'Subscription', accessRole: 'Owner',
  repos: [], browser: { phase: 'Stopped' }, policy: { allowedTools: [], allowedMcpTools: [], allowedCommands: [] },
  secretGrants: [],
  effectiveSecrets: [{ id: 'p', name: 'PROJECT_KEY', delivery: 'env', provenance: 'project', inheritToChildren: true }]
}

beforeEach(() => {
  // Requests nothing here asserts on (the conversation poll, say) get an empty answer instead of
  // reaching for a dev server that is not running.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })))
  api.listSecrets.mockReset().mockResolvedValue([{ id: 'p', name: 'PROJECT_KEY', delivery: 'env' }, { id: 'g', name: 'DEPLOY_FILE', delivery: 'file' }])
  api.updateSession.mockReset().mockResolvedValue({})
  api.listProjects.mockReset().mockResolvedValue([{ id: 'p1', name: 'Ops', secretIds: ['p'] }])
})

const editOptions = { global: { stubs: { RepoPicker: true } } }

it('puts no secrets row above the conversation, for any role', async () => {
  for (const canWrite of [true, false]) {
    const wrapper = mount(SessionWorkspace, { props: { session, canWrite }, slots: { default: '<div data-terminal></div>' } })
    await flushPromises()
    expect(wrapper.find('[data-session-secrets]').exists()).toBe(false)
    expect(wrapper.find('[data-secret-grants]').exists()).toBe(false)
    expect(api.listSecrets).not.toHaveBeenCalled()
    wrapper.unmount()
  }
})

it('lists the effective secrets read-only in the ⋯ details for the owner', async () => {
  const wrapper = mount(TerminalView, { props: { session }, attachTo: document.body,
    global: { stubs: { TerminalPane: true, ShareSessionDialog: true, ContinueLocallyDialog: true } } })
  await flushPromises()
  const list = wrapper.get('[data-session-menu-panel] [data-session-secrets]')
  expect(list.get('summary').text()).toBe('Secrets (1)')
  expect(list.get('[data-session-secret="p"]').text()).toBe('PROJECT_KEY · env · project · inherits to children')
  expect(list.find('[role="radiogroup"]').exists()).toBe(false)
  wrapper.unmount()
})

// The shared-session record (SharedSessionInfo) has no effectiveSecrets: a Viewer gets no list,
// and the view must not invent one.
it('shows no secrets list to a Viewer, whose shared record has none', async () => {
  const { effectiveSecrets, ...shared } = session
  const wrapper = mount(TerminalView, { props: { session: { ...shared, accessRole: 'Viewer', sharedBy: 'alice' } }, attachTo: document.body,
    global: { stubs: { TerminalPane: true, ShareSessionDialog: true, ContinueLocallyDialog: true } } })
  await flushPromises()
  expect(effectiveSecrets).toHaveLength(1)
  expect(wrapper.find('[data-session-secrets]').exists()).toBe(false)
  wrapper.unmount()
})

it('reaches the secrets list with Tab and the arrow keys, and opens it from the keyboard', async () => {
  const wrapper = mount(TerminalView, { props: { session }, attachTo: document.body,
    global: { stubs: { TerminalPane: true, ShareSessionDialog: true, ContinueLocallyDialog: true } } })
  await flushPromises()
  const menu = wrapper.get('[data-session-bar] [data-session-menu-toggle]').element.closest('[data-session-menu]')
  menu.querySelector('[data-session-menu-toggle]').click()
  await flushPromises()
  const panel = menu.querySelector('[data-session-menu-panel]')
  const summary = panel.querySelector('[data-session-secrets] summary')
  const { focusableIn } = await import('../lib/focus-trap.js')
  const items = focusableIn(panel)
  expect(items).toContain(summary)
  // ↓ from the item before it lands on it, ↑ from it goes back.
  const at = items.indexOf(summary)
  items[at - 1]?.focus()
  if (at > 0) {
    items[at - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(summary)
  } else summary.focus()
  // Shift+Tab from the first item wraps to the last; Tab from the last wraps to the first.
  items[0].focus()
  items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
  expect(document.activeElement).toBe(items[items.length - 1])
  // A native summary toggles its details on click, which Enter and Space produce.
  summary.click()
  expect(summary.parentElement.open).toBe(true)
  summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await flushPromises()
  expect(panel.style.display).toBe('none')
  wrapper.unmount()
})

it('shows no secrets in the details of a shared link', async () => {
  const wrapper = mount(TerminalView, { props: { session, sharedToken: 'link' }, attachTo: document.body,
    global: { stubs: { TerminalPane: true, ShareSessionDialog: true, ContinueLocallyDialog: true } } })
  await flushPromises()
  expect(wrapper.find('[data-session-secrets]').exists()).toBe(false)
  wrapper.unmount()
})

// #301: the schedule's template follows the change, so its grants are edited like any other.
it("edits a scheduled session's grants in Edit session, applying from its next run", async () => {
  const wrapper = mount(EditSessionDialog, { props: { session: { ...session, mode: 'Scheduled', schedule: '0 6 * * *' }, projects: [] }, ...editOptions })
  await flushPromises()
  expect(wrapper.get('[data-scheduled-grants-note]').text()).toContain('next scheduled run')
  // A schedule cannot be paused: neither the picker nor the footer suggests it.
  expect(wrapper.text()).not.toContain('Pause the session')
  expect(wrapper.text()).not.toContain('paused and resumed')
  expect(wrapper.get('[data-save-timing]').text()).toBe('Changes apply from the next scheduled run; a run in progress keeps going.')
  expect(wrapper.get('[data-secret-provenance="p"]').text()).toBe('project')
  await wrapper.get('[data-secret-grant="g"] [data-grant-level="session"]').trigger('click')
  await wrapper.get('[data-submit]').trigger('click')
  await flushPromises()
  expect(api.updateSession.mock.calls[0][1].secretGrants).toEqual([{ secretId: 'g', inheritToChildren: false }])
  expect(api.updateSession.mock.calls[0][1]).toHaveProperty('schedule', '0 6 * * *')
  const { toasts } = await import('../lib/toasts.js')
  expect(toasts.map(t => t.text)).toContain('Session saved.')
})

it('in a project, narrows the selection and grants in one save', async () => {
  const wrapper = mount(EditSessionDialog, { props: { session: { ...session, projectId: 'p1', secretIds: null },
    projects: [{ id: 'p1', name: 'Ops', secretIds: ['p'] }] }, ...editOptions })
  await flushPromises()
  expect(wrapper.get('[data-secret-grant="p"] [aria-checked="true"]').attributes('data-grant-level')).toBe('children')
  await wrapper.get('[data-secret-grant="p"] [data-grant-level="session"]').trigger('click')
  await wrapper.get('[data-submit]').trigger('click')
  await flushPromises()
  const payload = api.updateSession.mock.calls[0][1]
  expect(payload.secretIds).toEqual([])
  expect(payload.secretGrants).toEqual([{ secretId: 'p', inheritToChildren: false }])
})

it('says why a refused grant was not saved, and keeps the dialog open', async () => {
  api.updateSession.mockRejectedValue(new Error('secret_not_allowed'))
  const wrapper = mount(EditSessionDialog, { props: { session, projects: [] }, ...editOptions })
  await flushPromises()
  await wrapper.get('[data-secret-grant="g"] [data-grant-level="children"]').trigger('click')
  await wrapper.get('[data-submit]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[data-edit-error]').attributes('role')).toBe('alert')
  expect(wrapper.get('[data-edit-error]').text()).toContain('secret_not_allowed')
  expect(wrapper.emitted('updated')).toBeUndefined()
})

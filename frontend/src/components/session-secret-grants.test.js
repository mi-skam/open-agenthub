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

it.each(['Owner', 'Viewer'])('lists the effective secrets read-only in the ⋯ details for a %s', async accessRole => {
  const wrapper = mount(TerminalView, { props: { session: { ...session, accessRole } }, attachTo: document.body,
    global: { stubs: { TerminalPane: true, ShareSessionDialog: true, ContinueLocallyDialog: true } } })
  await flushPromises()
  const list = wrapper.get('[data-session-menu-panel] [data-session-secrets]')
  expect(list.get('summary').text()).toBe('Secrets (1)')
  expect(list.get('[data-session-secret="p"]').text()).toBe('PROJECT_KEY · env · project · inherits to children')
  expect(list.find('[role="radiogroup"]').exists()).toBe(false)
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
  expect(wrapper.get('[data-secret-provenance="p"]').text()).toBe('project')
  await wrapper.get('[data-secret-grant="g"] [data-grant-level="session"]').trigger('click')
  await wrapper.get('[data-submit]').trigger('click')
  await flushPromises()
  expect(api.updateSession.mock.calls[0][1].secretGrants).toEqual([{ secretId: 'g', inheritToChildren: false }])
  expect(api.updateSession.mock.calls[0][1]).toHaveProperty('schedule', '0 6 * * *')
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

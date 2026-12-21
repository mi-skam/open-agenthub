// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api.js', () => ({
  config: { gitEnabled: false, telegramEnabled: false, slackEnabled: false, signalEnabled: false },
  api: {
    getCredentialStatus: vi.fn(), getAllowedAgents: vi.fn(), gitProviders: vi.fn(),
    createSession: vi.fn(), deleteSession: vi.fn(), getOnboarding: vi.fn(), saveOnboarding: vi.fn()
  }
}))
import { api, config } from '../api.js'
import OnboardingGuide from './OnboardingGuide.vue'
import { STEPS, demoPayload, emptyState, loadGuideState, saveGuideState, shouldAutoOpen, PROMPTS, DEMO_AUTO_DELETE_SECONDS } from '../lib/onboarding.js'

beforeEach(() => {
  vi.mocked(api.getCredentialStatus).mockResolvedValue({})
  vi.mocked(api.getAllowedAgents).mockResolvedValue({ agents: [] })
  vi.mocked(api.gitProviders).mockResolvedValue([])
  vi.mocked(api.createSession).mockReset()
  vi.mocked(api.deleteSession).mockReset()
  vi.mocked(api.getOnboarding).mockReset()
  vi.mocked(api.saveOnboarding).mockReset()
  config.gitEnabled = false
  config.telegramEnabled = false
  localStorage.clear()
})

const open = (props = {}) => mount(OnboardingGuide, { attachTo: document.body, props: { state: emptyState(), sessions: [], ...props } })
// The component emits the next state; feed it back as the app does.
async function follow(wrapper) {
  const updates = wrapper.emitted('update') || []
  if (updates.length) await wrapper.setProps({ state: updates.at(-1)[0] })
}
async function click(wrapper, selector) { await wrapper.get(selector).trigger('click'); await flushPromises(); await follow(wrapper) }

describe('when the guide opens by itself', () => {
  it('opens for a new user without own sessions only', () => {
    expect(shouldAutoOpen({ stored: false, sessions: [] })).toBe(true)
    expect(shouldAutoOpen({ stored: false, sessions: [{ id: 's', accessRole: 'Viewer' }] })).toBe(true)
    expect(shouldAutoOpen({ stored: false, sessions: [{ id: 's' }] })).toBe(false)
    expect(shouldAutoOpen({ stored: true, sessions: [] })).toBe(false)
  })

  it('reads 204 as a first visit, falls back to the browser on an older backend and never guesses on an outage', async () => {
    vi.mocked(api.getOnboarding).mockResolvedValueOnce(null)
    expect((await loadGuideState()).stored).toBe(false)
    vi.mocked(api.getOnboarding).mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
    expect((await loadGuideState()).stored).toBe(false)
    vi.mocked(api.saveOnboarding).mockRejectedValueOnce(new Error('offline'))
    await saveGuideState({ ...emptyState(), path: 'browser' })
    vi.mocked(api.getOnboarding).mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
    expect(await loadGuideState()).toMatchObject({ stored: true, state: { path: 'browser' } })
    localStorage.clear()
    vi.mocked(api.getOnboarding).mockRejectedValueOnce(Object.assign(new Error('502'), { status: 502 }))
    expect((await loadGuideState()).stored).toBe(true)
  })
})

describe('the guide', () => {
  it('can be skipped on the first screen, and Escape does the same', async () => {
    const wrapper = open()
    await click(wrapper, '[data-guide-skip]')
    expect(wrapper.emitted('update')[0][0].dismissedAt).toBeTruthy()
    expect(wrapper.emitted('close')).toBeTruthy()
    const other = open()
    await other.get('[data-onboarding-guide]').trigger('keydown', { key: 'Escape' })
    expect(other.emitted('close')).toBeTruthy()
  })

  it('walks the build path to the first task and hands the prompt to New session', async () => {
    const wrapper = open()
    await click(wrapper, '[data-guide-path="build"]')
    expect(wrapper.text()).toContain('Connect your AI account')
    await click(wrapper, '[data-guide-next]')
    // No git service configured: explained without an admin-only step.
    expect(wrapper.text()).toContain('Your administrator has not connected a git service')
    await click(wrapper, '[data-guide-next]')
    await click(wrapper, '[data-guide-next]')
    expect(wrapper.get('[data-guide-prompt]').text()).toBe(PROMPTS.build)
    await click(wrapper, '[data-guide-use-prompt]')
    expect(wrapper.emitted('new')[0]).toEqual([PROMPTS.build])
  })

  it('shows a connected sign-in as done and offers only the allowed agents', async () => {
    vi.mocked(api.getCredentialStatus).mockResolvedValue({ claudeSubscription: true })
    vi.mocked(api.getAllowedAgents).mockResolvedValue({ agents: ['Claude', 'Cursor'] })
    const wrapper = open()
    await flushPromises()
    await click(wrapper, '[data-guide-path="assistant"]')
    expect(wrapper.get('[data-guide-signin="Claude"]').text()).toContain('Signed in')
    expect(wrapper.find('[data-guide-signin="Codex"]').exists()).toBe(false)
  })

  it('starts a demo only after the cost note was confirmed, and Cancel starts nothing', async () => {
    vi.mocked(api.getCredentialStatus).mockResolvedValue({ openAiApiKey: true })
    vi.mocked(api.getAllowedAgents).mockResolvedValue({ agents: ['Codex'] })
    vi.mocked(api.createSession).mockResolvedValue({ id: 'demo-1' })
    const wrapper = open()
    await flushPromises()
    await click(wrapper, '[data-guide-path="browser"]')
    await click(wrapper, '[data-guide-next]')
    await click(wrapper, '[data-guide-demo="browser"]')
    expect(wrapper.get('[data-guide-demo-confirm]').text()).toContain('uses your AI account')
    await click(wrapper, '[data-guide-demo-cancel]')
    expect(api.createSession).not.toHaveBeenCalled()
    await click(wrapper, '[data-guide-demo="browser"]')
    await click(wrapper, '[data-guide-demo-start]')
    expect(api.createSession).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Demo · Browser', mode: 'Interactive', uiMode: 'terminal', agent: 'Codex', authMode: 'ApiKey',
      autoDeleteAfterSeconds: DEMO_AUTO_DELETE_SECONDS, autoDeleteFrom: 'lastActivity'
    }))
    expect(wrapper.emitted('demo-started')[0][0]).toEqual({ id: 'demo-1', path: 'browser', step: 'browser-demo' })
    expect(wrapper.props('state').demoSessionIds).toEqual(['demo-1'])
  })

  it('removes the demo sessions it started from the last screen', async () => {
    vi.mocked(api.deleteSession).mockResolvedValue(null)
    const state = { ...emptyState(), path: 'browser', demoSessionIds: ['demo-1', 'gone'] }
    const wrapper = open({ state, resume: { path: 'browser', step: 'team' }, sessions: [{ id: 'demo-1', title: 'Demo · Browser' }] })
    await flushPromises()
    expect(wrapper.get('[data-team-chart]').text()).toContain('Reviewer')
    await click(wrapper, '[data-guide-remove-demos]')
    expect(api.deleteSession).toHaveBeenCalledTimes(1)
    expect(api.deleteSession).toHaveBeenCalledWith('demo-1')
    expect(wrapper.props('state').demoSessionIds).toEqual([])
  })

  it('completes on Done from the last step', async () => {
    const wrapper = open({ resume: { path: 'assistant', step: 'team' } })
    await click(wrapper, '[data-guide-next]')
    expect(wrapper.props('state').completedAt).toBeTruthy()
    expect(wrapper.emitted('close')).toBeTruthy()
  })
})

describe('demo payload', () => {
  it('prefers a stored subscription and falls back to Subscription so the session shows its own sign-in', () => {
    expect(demoPayload('assistant', {}, ['Claude', 'Codex'])).toMatchObject({ agent: 'Claude', authMode: 'Subscription' })
    expect(demoPayload('assistant', { codexSubscription: true }, ['Claude', 'Codex'])).toMatchObject({ agent: 'Codex', authMode: 'Subscription' })
    expect(demoPayload('assistant', { anthropicApiKey: true, claudeSubscription: true }, ['Claude'])).toMatchObject({ agent: 'Claude', authMode: 'Subscription' })
  })
})

describe('stored step names', () => {
  // The backend refuses any other character (OnboardingState.Validate); a name it refuses would
  // keep the progress in this browser only, without an error anywhere.
  it('fit the backend shape', () => {
    for (const [path, steps] of Object.entries(STEPS)) for (const step of steps)
      expect(`${path}:${step}`).toMatch(/^[A-Za-z0-9._:-]{1,64}$/)
  })
})

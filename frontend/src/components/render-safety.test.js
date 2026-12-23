// @vitest-environment happy-dom
// #748: agent, user and file content through the real components that render it, with the
// standard sanitiser inputs. Real Chromium covers the same paths in tests/RenderSafetyProof.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ALL_MARKDOWN_PAYLOADS, assertInert } from '../lib/render-safety.fixtures.js'

const mocks = vi.hoisted(() => ({ transcript: '', files: new Map(), mermaid: vi.fn() }))
vi.mock('../api.js', () => ({
  api: {
    getTranscript: () => Promise.resolve(mocks.transcript),
    issueSessionFileStream: () => Promise.resolve({ url: '' })
  },
  getSessionFileContent: (_session, id) => Promise.resolve(mocks.files.get(id)),
  getSharedSessionFileContent: (_token, id) => Promise.resolve(mocks.files.get(id)),
  sharedSessionFileContentUrl: () => '',
  getSharedTranscript: () => Promise.resolve(mocks.transcript),
  terminalUrl: () => Promise.resolve('ws://terminal'),
  sharedTerminalUrl: () => 'ws://shared'
}))
// The diagram library needs layout to render; what it is configured with is in mermaid.test.js
// and what it outputs in real Chromium is in the proof.
vi.mock('../lib/mermaid.js', () => ({ renderMermaidBlocks: mocks.mermaid }))

import ConversationTimeline from './workspace/ConversationTimeline.vue'
import FilePreview from './FilePreview.vue'
import WorkspaceStream from './workspace/WorkspaceStream.vue'

const line = value => JSON.stringify(value) + '\n'
const file = (id, mimeType) => ({ id, name: id, mimeType, size: 10, state: 'Ready' })

describe('rendering hostile content', () => {
  beforeEach(() => {
    mocks.files.clear()
    mocks.mermaid.mockReset()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
  })

  it('keeps a replayed transcript inert in the Workspace stream', async () => {
    mocks.transcript =
      line({ type: 'user', agenthub_echo: true, message: { content: [{ type: 'text', text: ALL_MARKDOWN_PAYLOADS }] } }) +
      line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: ALL_MARKDOWN_PAYLOADS }] } }) +
      line({ type: 'agenthub', subtype: 'exit', code: 0, signal: null })
    const wrapper = mount(WorkspaceStream, { props: { session: { id: 's1', phase: 'Succeeded' } } })
    await flushPromises()
    expect(wrapper.get('[data-chat-assistant]').text()).toContain('<script>')
    assertInert(wrapper.element)
    wrapper.unmount()
  })

  it('keeps assistant, user and fleet messages inert in the conversation timeline', () => {
    const wrapper = mount(ConversationTimeline, { props: {
      sessionId: 's1',
      items: ['assistant', 'user', 'fleet', 'tool', 'result', 'note'].map((role, index) =>
        ({ index, role, label: role, text: ALL_MARKDOWN_PAYLOADS }))
    } })
    expect(wrapper.findAll('[data-workspace-role]')).toHaveLength(3)
    assertInert(wrapper.element)
    wrapper.unmount()
  })

  it('keeps a markdown file inert in the Files preview', async () => {
    mocks.files.set('notes.md', new Blob([ALL_MARKDOWN_PAYLOADS], { type: 'text/markdown' }))
    const wrapper = mount(FilePreview, { props: { sessionId: 's1', file: file('notes.md', 'text/markdown') } })
    await flushPromises()
    expect(wrapper.find('[data-file-preview="markdown"]').exists()).toBe(true)
    assertInert(wrapper.element)
  })

  // An img element never runs an SVG's script, and a data: url keeps the file off the app's origin
  // if the image is opened on its own.
  it('shows an SVG with script only as an image from a data url', async () => {
    mocks.files.set('x.svg', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" onload="window.__hit()"><script>window.__hit()</script></svg>'], { type: 'image/svg+xml' }))
    const wrapper = mount(FilePreview, { props: { sessionId: 's1', file: file('x.svg', 'image/svg+xml') } })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('[data-file-preview="image"]').exists()).toBe(true))
    const image = wrapper.get('[data-file-preview="image"]')
    expect(image.element.tagName).toBe('IMG')
    expect(image.attributes('src')).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    assertInert(wrapper.element, { allow: ['img'] })
  })

  it('offers an HTML file only as a download labelled octet-stream', async () => {
    mocks.files.set('page.html', new Blob(['<script>window.__hit()</script>'], { type: 'text/html' }))
    const wrapper = mount(FilePreview, { props: { sessionId: 's1', file: file('page.html', 'text/html') } })
    await flushPromises()
    expect(wrapper.find('[data-preview-unsupported]').exists()).toBe(true)
    expect(wrapper.get('[data-file-download]').attributes('download')).toBe('page.html')
    expect(URL.createObjectURL.mock.calls[0][0].type).toBe('application/octet-stream')
    expect(wrapper.find('iframe').exists()).toBe(false)
    assertInert(wrapper.element)
  })
})

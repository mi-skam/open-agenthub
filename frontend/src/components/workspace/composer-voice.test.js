// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { api } from '../../api.js'
import { workspaceDrafts, workspaceQueues } from '../../lib/session-drafts.js'
import WorkspaceComposer from './WorkspaceComposer.vue'

let wrapper
afterEach(() => {
  wrapper.unmount()
  sessionStorage.clear()
  workspaceDrafts.clear()
  workspaceQueues.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup(dictation = 'hub') {
  const stop = vi.fn()
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported(type) { return type === 'audio/mp4' }
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob(['audio']) })
      this.onstop()
    }
  })
  vi.stubGlobal('confirm', vi.fn(() => true))
  const send = vi.fn()
  wrapper = mount(WorkspaceComposer, { props: { sessionId: 'one', queueable: true, dictation, send } })
  const click = () => wrapper.get('.voice-input').trigger('click')
  return { send, click, stop, getUserMedia }
}

it('hides the recorder by default and requires consent before microphone permission', async () => {
  const { click, getUserMedia } = setup('off')
  expect(wrapper.find('.voice-input').exists()).toBe(false)
  await wrapper.setProps({ dictation: 'hub' })
  window.confirm.mockReturnValue(false)
  await click()
  expect(getUserMedia).not.toHaveBeenCalled()
})

it('preserves edits and never queues a transcript during startup', async () => {
  const { click, send, stop } = setup()
  const result = Promise.withResolvers()
  vi.spyOn(api, 'transcribe').mockReturnValue(result.promise)
  await click()
  await click()
  expect(stop).toHaveBeenCalled()
  await wrapper.get('textarea').setValue('edited')
  await wrapper.get('form').trigger('submit')
  result.resolve(' words ')
  await flushPromises()
  expect(wrapper.get('textarea').element.value).toBe('edited words')
  await wrapper.setProps({ enabled: true })
  expect(send).not.toHaveBeenCalled()
  expect(wrapper.find('[data-queued-message]').exists()).toBe(false)
})

it('discards late results after a session change', async () => {
  const { click } = setup()
  const result = Promise.withResolvers()
  const request = vi.spyOn(api, 'transcribe').mockReturnValue(result.promise)
  await click()
  await click()
  await wrapper.setProps({ sessionId: 'two' })
  expect(request.mock.calls[0][1].aborted).toBe(true)
  result.resolve('old words')
  await flushPromises()
  expect(wrapper.get('textarea').element.value).toBe('')
})

it('releases a microphone granted after cancellation without uploading', async () => {
  const { click, getUserMedia, stop } = setup()
  const permission = Promise.withResolvers()
  getUserMedia.mockReturnValue(permission.promise)
  const request = vi.spyOn(api, 'transcribe')
  await click()
  await click()
  permission.resolve({ getTracks: () => [{ stop }] })
  await flushPromises()
  expect(stop).toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
})

it('requires browser-specific consent, uses the browser locale and ignores late speech events', async () => {
  let recognition
  vi.stubGlobal('SpeechRecognition', class {
    start() { recognition = this; this.onstart() }
    abort() {}
  })
  vi.stubGlobal('isSecureContext', true)
  const { click, getUserMedia, send } = setup('browser')
  Object.assign(navigator, { language: 'de-DE' })
  window.confirm.mockReturnValueOnce(false)
  await click()
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("browser's speech service"))
  expect(recognition).toBeUndefined()
  await click()
  expect(recognition.lang).toBe('de-DE')
  const result = { results: [{ isFinal: true, 0: { transcript: 'Entwurf' } }] }
  recognition.onresult(result)
  recognition.onresult(result)
  recognition.onend()
  await flushPromises()
  expect(wrapper.get('textarea').element.value).toBe('Entwurf')
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

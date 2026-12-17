import assert from 'node:assert/strict'
import { chromium } from '../../browser-runtime/node_modules/playwright-core/index.mjs'

const origin = 'https://127.0.0.1:8443'
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  ...(process.env.WAV ? [`--use-file-for-fake-audio-capture=${process.env.WAV}%noloop`] : [])
] })
try {
  console.log(browser.version())
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  const config = await context.request.get(origin + '/api/config')
  assert.equal((await config.json()).dictationMode, 'browser')
  const sessions = await (await context.request.get(origin + '/api/sessions')).json()
  for (const mode of ['terminal', 'chat']) {
    const session = sessions.find(s => s.uiMode === mode && s.title === 'Dictation ' + mode)
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', console.error)
    let uploads = 0
    page.on('request', r => { if (r.url().includes('/api/dictation')) uploads++ })
    const response = await page.goto(origin + '/s/' + session.id)
    for (const r of [response, config]) {
      console.log(mode, r.url(), r.headers()['permissions-policy'], r.headers()['feature-policy'])
    }
    const field = page.getByRole('textbox', { name: 'Message the agent' })
    await field.waitFor()
    const mic = page.locator('.voice-input')
    console.log(mode, 'microphones', await mic.count())
    if (process.env.BASELINE && !await mic.count()) continue
    assert.equal(await mic.count(), 1)
    await field.fill('draft')
    console.log(await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const track = stream.getAudioTracks()[0]
      const capture = track.readyState
      track.stop()
      const API = window.SpeechRecognition || window.webkitSpeechRecognition
      window.events = []
      // Observe the browser events without supplying a recognition result.
      const start = API.prototype.start
      API.prototype.start = function (...args) {
        for (const type of ['start', 'audiostart', 'speechstart', 'error', 'result', 'end']) {
          this.addEventListener(type, event => window.events.push(event.error || type))
        }
        return start.apply(this, args)
      }
      return { capture, secure: isSecureContext, topLevel: window === top,
        microphone: document.featurePolicy.allowsFeature('microphone'), api: API.name }
    }))
    let notices = 0
    page.on('dialog', d => ++notices === 1 ? d.dismiss() : d.accept())
    await mic.click()
    assert.deepEqual(await page.evaluate(() => window.events), [])
    await mic.click()
    assert.equal(notices, 2)
    if (!process.env.BASELINE) {
      await page.waitForFunction(() => window.events.includes('audiostart') || window.events.includes('network'), null, { timeout: 35000 })
      await page.waitForTimeout(process.env.WAV ? 10000 : 2000)
      if (await mic.getAttribute('title') === 'Stop dictation and transcribe') await mic.click()
    }
    await page.getByRole('button', { name: 'Dictate message' }).waitFor({ timeout: 65000 })
    console.log(await page.evaluate(() => window.events), await mic.locator('..').innerText())
    assert.equal(uploads, 0)
    const events = await page.evaluate(() => window.events)
    if (events.includes('result')) assert.match(await field.inputValue(), /^draft .+/)
    else assert.equal(await field.inputValue(), 'draft')
    if (!process.env.BASELINE && events.includes('network')) {
      assert.match(await mic.locator('..').innerText(), /could not reach its speech service/)
    }
    await page.close()
  }
} finally {
  await browser.close()
}

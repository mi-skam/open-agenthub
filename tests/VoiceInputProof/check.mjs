import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '../../browser-runtime/node_modules/playwright-core/index.mjs'

// A deterministic 440 Hz tone exercises capture and encoding without recording a person.
const dir = mkdtempSync(join(tmpdir(), 'voice-'))
const wav = join(dir, 'tone.wav')
const samples = 48000 * 3
const data = Buffer.alloc(44 + samples * 2)
data.write('RIFF')
data.writeUInt32LE(data.length - 8, 4)
data.write('WAVEfmt ', 8)
data.writeUInt32LE(16, 16)
data.writeUInt16LE(1, 20)
data.writeUInt16LE(1, 22)
data.writeUInt32LE(48000, 24)
data.writeUInt32LE(96000, 28)
data.writeUInt16LE(2, 32)
data.writeUInt16LE(16, 34)
data.write('data', 36)
data.writeUInt32LE(samples * 2, 40)
for (let i = 0; i < samples; i++) data.writeInt16LE(12000 * Math.sin(i * 2 * Math.PI * 440 / 48000), 44 + i * 2)
writeFileSync(wav, data)
const browser = await chromium.launch({ args: [
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--no-proxy-server',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-audio-capture=${wav}`
] })
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({ baseURL: 'http://127.0.0.1:5173', locale: 'de-DE', isMobile: mobile, hasTouch: mobile,
      viewport: { width: mobile ? 360 : 1100, height: 720 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', console.error)
    await page.goto('http://127.0.0.1:5173/voice-proof')
    const field = page.getByRole('textbox')
    await field.fill('Bitte')
    const mic = page.locator('.voice-input')
    const url = '/api/dictation?language=de'
    assert.equal((await page.request.post(url, { data: 'test' })).status(), 401)
    assert.ok((await page.request.get('/api/login')).ok())
    assert.equal((await page.request.post('/api/dictation?language=de1', { data: 'test' })).status(), 400)
    page.once('dialog', async dialog => {
      assert.match(dialog.message(), /may be external/)
      await dialog.accept()
    })
    await (mobile ? mic.tap() : mic.press('Space'))
    await page.getByText(/Recording up to/).waitFor()
    await field.press('Enter')
    assert.ok(await page.locator('[type=submit]').isDisabled())
    await page.waitForTimeout(1400)
    const result = page.waitForResponse(response => response.url().endsWith(url))
    await (mobile ? mic.tap() : mic.press('Enter'))
    assert.equal((await result).status(), 200)
    await page.waitForFunction(() => document.querySelector('textarea').value === 'Bitte Entwurf prüfen')
    await field.press('End')
    await field.pressSequentially('!')
    assert.equal(await field.inputValue(), 'Bitte Entwurf prüfen!')
    assert.deepEqual(await page.evaluate(() => window.sent), [])
    assert.equal(await page.locator('[data-queued-message]').count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    console.log(mobile ? 'touch' : 'keyboard', await field.inputValue(), '0 sent, 0 queued')
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, mobile ? 'touch.png' : 'keyboard.png') })
    await field.press('Enter')
    await page.waitForFunction(() => window.sent.length === 1)
    assert.deepEqual(await page.evaluate(() => window.sent), ['Bitte Entwurf prüfen!'])
    await page.close()
  }
  // Exercise the native API without contacting a vendor. The service may stall or
  // reject the request offline. Neither outcome may send text or call the hub relay.
  const page = await browser.newPage()
  let uploads = 0
  page.on('request', request => { if (request.url().includes('/api/dictation')) uploads++ })
  await page.goto('http://127.0.0.1:5173/voice-proof?browser')
  const mic = page.locator('.voice-input')
  if (await mic.isEnabled()) {
    let notices = 0
    page.on('dialog', async dialog => {
      assert.match(dialog.message(), /browser's speech service/)
      if (++notices === 1) await dialog.dismiss()
      else await dialog.accept()
    })
    await mic.click()
    assert.equal(await mic.getAttribute('title'), 'Dictate message')
    await mic.click()
    assert.equal(notices, 2)
    await mic.press('Escape')
    await page.getByRole('button', { name: 'Dictate message' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.sent), [])
    assert.equal(uploads, 0)
    console.log('Native speech notice, decline and offline cancellation passed')
  } else console.log('Native recognition unsupported')
} finally {
  await browser.close()
  rmSync(dir, { recursive: true })
}

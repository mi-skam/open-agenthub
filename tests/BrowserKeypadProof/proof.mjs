import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || '../../browser-runtime/node_modules/playwright-core')
const harness = new URL('../../frontend/keypad-proof.html', import.meta.url)
fs.copyFileSync(new URL('../BrowserPopoutProof/harness.html', import.meta.url), harness)
process.on('exit', () => fs.unlinkSync(harness))
const viewer = await chromium.connectOverCDP(process.env.VIEWER || 'http://127.0.0.1:9224')
const runtime = await chromium.connectOverCDP('http://127.0.0.1:9223')
const remote = runtime.contexts()[0].pages()[0]
const context = viewer.contexts()[0]
const origin = process.env.ORIGIN || 'http://localhost:5173'
if (!process.env.ORIGIN) await context.grantPermissions(['local-network-access'], { origin })
const page = await context.newPage()
try {
  await page.goto(origin + '/keypad-proof.html')
  await page.getByText('Live · shared control').waitFor({ timeout: 10000 })
  await page.bringToFront()
  await page.locator('canvas').focus()
  await remote.goto('data:text/html,<input autofocus>')
  await remote.locator('input').focus()
  await page.waitForTimeout(1000)
  await remote.locator('input').click()
  await page.keyboard.press('a')
  await remote.waitForFunction(() => document.querySelector('input').value === 'a', null, { timeout: 3000 })
  await remote.locator('input').fill('')
  await remote.evaluate(() => {
    window.events = []
    for (const kind of ['keydown', 'keypress', 'input']) {
      document.addEventListener(kind, e => events.push([kind, e.key ?? e.data, e.code]))
    }
  })
  const cdp = await context.newCDPSession(page)
  // CDP drives the viewer as a local keypad with NumLock on, independently of Xvfb.
  const keys = [...'0123456789', 'Add', 'Subtract', 'Multiply', 'Divide', 'Decimal', 'Decimal', 'Equal']
  const expected = '0123456789+-*/.,='
  for (const [i, suffix] of keys.entries()) {
    for (const type of ['keyDown', 'keyUp']) {
      await cdp.send('Input.dispatchKeyEvent', {
        type, key: expected[i], code: 'Numpad' + suffix, isKeypad: true,
        text: type === 'keyDown' ? expected[i] : ''
      })
    }
  }
  await page.waitForTimeout(800)
  const events = await remote.evaluate(() => events)
  console.log(events)
  assert.equal(await remote.locator('input').inputValue(), expected)
  for (const kind of ['keydown', 'keypress', 'input']) {
    assert.equal(events.filter(([type, key]) => type === kind && key?.length === 1).map(e => e[1]).join(''), expected)
  }
} finally {
  await page.close()
  await viewer.close()
  await runtime.close()
}

// Run only against the disposable rig with replacement no longer pending.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const assert = require('node:assert/strict')
async function run() {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(15000)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await page.goto('https://' + process.env.UI_HOST + ':5173/s/' + process.env.SESSION)
  await page.getByRole('button', { name: '2 session problems' }).waitFor()
  const pause = page.locator('[data-session-bar] [aria-label="Pause"]')
  const isPause = r => new URL(r.url()).pathname === '/api/sessions/' + process.env.SESSION + '/pause'
  let requests = 0
  page.on('request', r => { if (isPause(r)) requests++ })
  await pause.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await pause.click()
  assert.equal(requests, 0)
  const response = page.waitForResponse(isPause)
  await page.getByRole('button', { name: 'Pause anyway' }).click()
  const result = await response
  console.log('Pause response', result.status(), 'requests', requests)
  assert(result.ok())
  assert.equal(requests, 1)
}
run().then(() => process.exit(0), e => { console.error(e); process.exit(1) })

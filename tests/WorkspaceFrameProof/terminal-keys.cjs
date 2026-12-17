// Typing into the terminal on a phone (#649, council S11), against a live session agent.
// Usage: CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> PORT=5173 SESSION=<id> OUT=<dir> node terminal-keys.cjs
// Needs the rig's live.mjs running the real session agent (common/server.js) for SESSION.
//
// 390x844 with touch emulation, signed in as the owner. In the Shell tab: tap the terminal, type a
// command as the on-screen keyboard would, then tap the key row: ↑ must recall the command (bash
// history), Ctrl-C must cancel the line (^C), Tab must complete "ech" to "echo". After each tap the
// terminal must still hold focus, or the phone would close its keyboard. In the Terminal tab the
// row must send Esc and the arrows to the agent CLI. What each tap sent is read from the page's
// own WebSocket frames.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const path = require('node:path')

const origin = `https://${process.env.UI_HOST}:${process.env.PORT || 5173}`
const session = process.env.SESSION
const out = process.env.OUT || process.cwd()

const SPY = () => {
  if (window.__frames) return
  window.__frames = []
  const send = WebSocket.prototype.send
  WebSocket.prototype.send = function (data) {
    try { const j = JSON.parse(data); if (j.type === 'input') window.__frames.push({ socket: /\/shell\b/.test(this.url) ? 'shell' : 'agent', data: j.data }) } catch {}
    return send.call(this, data)
  }
}

async function signIn(page) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)
  const button = page.getByRole('button', { name: /^sign in$/i })
  if (await button.count()) {
    await button.first().click()
    await page.getByRole('link', { name: 'Sign in as alice' }).click()
    await page.waitForTimeout(2500)
  }
}

const screen = page => page.evaluate(() => {
  const host = [...document.querySelectorAll('.xterm')].find(x => x.getBoundingClientRect().height > 0)
  return host?.querySelector('.xterm-rows')?.innerText || host?.querySelector('.xterm-accessibility-tree')?.innerText || ''
})
const focusInTerminal = page => page.evaluate(() => !!document.activeElement?.closest('.xterm'))
const frames = page => page.evaluate(() => window.__frames.splice(0))
// A real touch through CDP: Playwright's touchscreen needs a context created with hasTouch, and the
// session browser only has its own default context.
let cdp
const tap = async (page, box) => {
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(500)
}
const tapKey = async (page, name) => tap(page, await page.locator(`[data-terminal-key="${name}"]`).boundingBox())

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0]
  await page.bringToFront()
  cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }] }).catch(() => {})
  await page.addInitScript(SPY)
  await signIn(page)
  const report = { shell: {}, agent: {} }

  await page.goto(origin + '/s/' + session, { waitUntil: 'domcontentloaded' })
  await page.evaluate(SPY)
  await page.waitForTimeout(2500)
  await page.locator('[data-session-bar] .tabs button', { hasText: 'Shell' }).click()
  await page.waitForSelector('[data-terminal-keys]', { state: 'visible', timeout: 10000 })
  await page.waitForTimeout(2500)
  const term = page.locator('.xterm').filter({ visible: true }).first()
  await tap(page, await term.boundingBox())
  await page.keyboard.type('echo one-two-three')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(800)
  await frames(page)
  await tapKey(page, 'Arrow up')
  report.shell.arrowUp = { sent: await frames(page), focus: await focusInTerminal(page), recalled: (await screen(page)).replace(/\n/g, '').split('echo one-two-three').length - 1 >= 2 }
  await tapKey(page, 'Control C, interrupt')
  report.shell.ctrlC = { sent: await frames(page), focus: await focusInTerminal(page), shown: (await screen(page)).includes('^C') }
  await page.keyboard.type('ech')
  await frames(page)
  await tapKey(page, 'Tab')
  await page.waitForTimeout(500)
  report.shell.tab = { sent: await frames(page), focus: await focusInTerminal(page), completed: /ech(o)?\s*$/m.test(await screen(page)) && (await screen(page)).includes('echo ') }
  await page.screenshot({ path: path.join(out, 'after-390-terminal-keys-shell.png') })
  await tapKey(page, 'Control C, interrupt')

  await page.locator('[data-session-bar] .tabs button', { hasText: 'Terminal' }).click()
  await page.waitForTimeout(3000)
  const at = page.locator('.xterm').filter({ visible: true }).first()
  await tap(page, await at.boundingBox())
  await frames(page)
  for (const name of ['Escape', 'Arrow up', 'Arrow down', 'Tab']) { await tapKey(page, name); report.agent[name] = { sent: await frames(page), focus: await focusInTerminal(page) } }
  await page.screenshot({ path: path.join(out, 'after-390-terminal-keys-agent.png') })
  await cdp.send('Emulation.clearDeviceMetricsOverride')

  const want = { 'Arrow up': '\x1b[A', 'Control C, interrupt': '\x03', Tab: '\t', Escape: '\x1b', 'Arrow down': '\x1b[B' }
  const sentOk = (r, key) => r.sent.some(f => f.data === want[key])
  report.pass = sentOk(report.shell.arrowUp, 'Arrow up') && report.shell.arrowUp.recalled && report.shell.arrowUp.focus &&
    sentOk(report.shell.ctrlC, 'Control C, interrupt') && report.shell.ctrlC.focus &&
    sentOk(report.shell.tab, 'Tab') && report.shell.tab.focus &&
    Object.entries(report.agent).every(([k, r]) => sentOk(r, k) && r.focus)
  console.log(JSON.stringify(report, (k, v) => typeof v === 'string' ? JSON.stringify(v).slice(1, -1) : v, 1))
  process.exit(report.pass ? 0 : 1)
})()

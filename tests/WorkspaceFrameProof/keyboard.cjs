// On-screen keyboard check for #648 at 390x844 against a real backend (see README.md).
// Usage: CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> PORT=5173 SESSION=<id> node keyboard.cjs
//
// Two keyboard models, because phones disagree:
//  - Android Chrome with interactive-widget=resizes-content shrinks the layout viewport itself;
//    emulated by shrinking the device metrics to the height left above a 336 px keyboard.
//  - iOS Safari overlays the keyboard and shrinks only window.visualViewport; emulated by making
//    visualViewport report the smaller height and firing its resize event, which is exactly the
//    signal lib/viewport-keyboard.js listens to.
// Either way the composer and the session bar must end above the keyboard and the conversation
// must keep a visible height.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')

const origin = `https://${process.env.UI_HOST}:${process.env.PORT || 5173}`
const session = process.env.SESSION
const KEYBOARD = 336

async function signedIn(page) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)
  const button = page.getByRole('button', { name: /^sign in$/i })
  if (await button.count()) {
    await button.first().click()
    await page.getByRole('link', { name: 'Sign in as alice' }).click()
    await page.waitForTimeout(2500)
  }
  await page.goto(origin + '/s/' + session, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.workspace-composer textarea', { timeout: 20000 })
  await page.waitForTimeout(1000)
}

const layout = (page, visibleBottom) => page.evaluate(bottom => {
  const box = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) } }
  const conversation = box('.conversation, .messages, .ws-scroll, .stream') || box('.term-body')
  return {
    visibleBottom: bottom ?? window.innerHeight,
    inset: getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset').trim() || '0',
    composer: box('.workspace-composer'), bar: box('[data-session-bar]'), conversation,
    focused: document.activeElement?.getAttribute('aria-label')
  }
}, visibleBottom)

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0]
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const metrics = height => cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height, deviceScaleFactor: 1, mobile: true })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const report = {}

  await metrics(844)
  await signedIn(page)
  await page.focus('.workspace-composer textarea')
  report.noKeyboard = await layout(page)

  await metrics(844 - KEYBOARD)
  await page.waitForTimeout(600)
  report.android = await layout(page)

  await metrics(844)
  await page.waitForTimeout(400)
  await page.evaluate(k => {
    const vv = window.visualViewport
    Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight - k })
    vv.dispatchEvent(new Event('resize'))
  }, KEYBOARD)
  await page.waitForTimeout(400)
  report.ios = await layout(page, 844 - KEYBOARD)
  await page.evaluate(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')) })
  await cdp.send('Emulation.clearDeviceMetricsOverride')

  const ok = r => r.composer && r.bar && r.composer.bottom <= r.visibleBottom && r.bar.bottom <= r.visibleBottom && r.conversation && r.conversation.height > 80
  report.pass = { android: !!ok(report.android), ios: !!ok(report.ios) }
  console.log(JSON.stringify(report, null, 1))
  process.exit(report.pass.android && report.pass.ios ? 0 : 1)
})()

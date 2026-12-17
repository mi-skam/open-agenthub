// Keyboard and contrast check of the session bar's ⋯ menu (#655 council B1) in the real app.
// Usage: CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> PORT=5173 SESSION=<id> SHARE=/shared/<token> \
//   AXE=<path to axe.min.js> node menu-keys.cjs
//
// For the owner, a Viewer and a share link at 1440 and 390 px: open the menu from the keyboard,
// then check that focus lands on something rendered, that Tab, Shift+Tab and the arrow keys only
// ever reach rendered items inside the panel, and that Escape closes it and gives focus back to the
// ⋯ button. Phone-only items are display:none on a desktop, and the reverse; an item that is not
// rendered cannot hold visible focus, which is the failure this guards against. axe then checks the
// contrast of the open panel, whose details block is set in 11-12 px, in light and dark.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const fs = require('node:fs')

const origin = `https://${process.env.UI_HOST}:${process.env.PORT || 5173}`
const session = process.env.SESSION
const share = process.env.SHARE
const axe = process.env.AXE ? fs.readFileSync(process.env.AXE, 'utf8') : null

async function signIn(page, user) {
  await page.goto(origin + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  if (!user) return
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  for (let i = 0; i < 80; i++) {
    const who = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('oidc.user:')) return JSON.parse(localStorage.getItem(k)).profile?.preferred_username
      return null
    }).catch(() => null)
    if (who === user && !page.url().includes('code=')) return
    const link = page.getByRole('link', { name: `Sign in as ${user}` })
    if (await link.count()) await link.click().catch(() => {})
    else { const b = page.getByRole('button', { name: /^sign in$/i }); if (await b.count()) await b.first().click().catch(() => {}) }
    await page.waitForTimeout(250)
  }
  throw new Error('sign-in failed for ' + user)
}

// Where focus is: inside the panel, rendered (has a box), and what it is called.
const focus = page => page.evaluate(() => {
  const el = document.activeElement
  const panel = document.querySelector('[data-session-menu-panel]')
  const r = el?.getBoundingClientRect()
  return {
    name: (el?.getAttribute('aria-label') || el?.textContent || el?.tagName || '').trim().replace(/\s+/g, ' ').slice(0, 40),
    inPanel: !!panel?.contains(el), rendered: !!r && r.width > 0 && r.height > 0,
    toggle: el?.matches?.('[data-session-menu-toggle]') || false
  }
})

async function run(page, who, width) {
  const steps = []
  await page.goto(origin + (who === 'share' ? share : '/s/' + session), { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-session-menu-toggle]', { state: 'visible', timeout: 20000 })
  await page.waitForTimeout(1500)
  await page.locator('[data-session-menu-toggle]').filter({ visible: true }).first().focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  steps.push(['open', await focus(page)])
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); steps.push(['Tab', await focus(page)]) }
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Shift+Tab'); steps.push(['Shift+Tab', await focus(page)]) }
  for (let i = 0; i < 6; i++) { await page.keyboard.press('ArrowDown'); steps.push(['ArrowDown', await focus(page)]) }
  let contrast = null
  if (axe) {
    await page.evaluate(axe)
    contrast = await page.evaluate(async () => {
      const r = await window.axe.run('[data-session-menu-panel]', { runOnly: ['color-contrast'] })
      return { violations: r.violations.flatMap(v => v.nodes.map(n => n.failureSummary?.split('\n').at(-1)?.trim() + ' @ ' + n.target.join(' '))), passes: r.passes.reduce((n, p) => n + p.nodes.length, 0) }
    })
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  const closed = await page.evaluate(() => document.querySelector('[data-session-menu-toggle]:not([aria-expanded="false"])') === null)
  steps.push(['Escape', await focus(page)])
  const inside = steps.slice(0, -1)
  const ok = inside.every(([, f]) => f.rendered && (f.inPanel)) && closed && steps.at(-1)[1].toggle
  return { who, width, ok, closed, items: [...new Set(inside.map(([, f]) => f.name))], escape: steps.at(-1)[1], contrast, bad: inside.filter(([, f]) => !f.rendered || !f.inPanel) }
}

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0]
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const results = []
  for (const scheme of ['light', 'dark']) {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    for (const who of ['alice', 'bob', 'share']) {
      await signIn(page, who === 'share' ? null : who)
      for (const width of [1440, 390]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 500 })
        results.push({ scheme, ...(await run(page, who, width).catch(e => ({ who, width, ok: false, error: String(e).slice(0, 200) }))) })
      }
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  console.log(JSON.stringify(results, null, 1))
  process.exit(results.every(r => r.ok && !(r.contrast?.violations?.length)) ? 0 : 1)
})()

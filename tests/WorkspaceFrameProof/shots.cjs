// Before/after screenshots and layout measurements for #648/#649 against a real backend.
// Usage (see README.md): CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> SHARE=/shared/<token> \
//   OUT=<dir> SIDE=before|after PORT=5173 node shots.cjs
// "before" is a Vite serving main, "after" one serving this branch; both proxy to the same
// backend, so any difference in a pair of screenshots comes from the frontend alone.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const fs = require('node:fs')
const path = require('node:path')

const host = process.env.UI_HOST
const session = process.env.SESSION
const share = process.env.SHARE
const out = process.env.OUT || path.join(process.cwd(), 'out')
fs.mkdirSync(out, { recursive: true })

// The session browser closes extra contexts and windows, so everything runs in its one page and
// one port: start the main Vite on PORT for SIDE=before, then the branch Vite for SIDE=after.
const sides = [[process.env.SIDE || 'after', Number(process.env.PORT || 5173)]]
const widths = [1440, 390]
const schemes = ['light', 'dark']
const results = []
const side = () => sides[0][0]

// The proof issuer shows "Sign in as <user>" links; the signed-in user is read back from the
// oidc-client-ts store so a stale login can never be screenshotted under the wrong name.
async function signIn(page, origin, user) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  for (let i = 0; i < 80; i++) {
    const who = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('oidc.user:')) return JSON.parse(localStorage.getItem(k)).profile?.preferred_username
      return null
    }).catch(() => null)
    if (who === user && !new URL(page.url()).search.includes('code=')) { await page.waitForTimeout(1500); return }
    const link = page.getByRole('link', { name: `Sign in as ${user}` })
    if (await link.count()) await link.click().catch(() => {})
    else {
      const button = page.getByRole('button', { name: /^sign in$/i })
      if (await button.count()) await button.first().click().catch(() => {})
    }
    await page.waitForTimeout(250)
  }
  throw new Error('sign-in as ' + user + ' did not complete')
}

// Interactive elements in the composer and the session bar/header, and whether they meet the
// target size this layout promises: 44 px on a phone, 24 px (WCAG 2.2 AA) on desktop.
async function measure(page, width) {
  return page.evaluate(min => {
    const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
    // Everything a person taps on these screens: composer, bar, key row, sidebar or its drawer, the
    // phone bar, the rail and any open menu or popover.
    const scope = document.querySelectorAll('.workspace-composer, [data-session-bar], [data-terminal-keys], .term-bar, .topbar, .side, .rail, [data-phone-bar], [data-session-menu-panel], .share-pop')
    const small = []
    let count = 0
    for (const root of scope) for (const el of root.querySelectorAll('button, a[href], [role="button"], select, textarea, input:not([type="hidden"]):not([type="file"]), [data-session-account]')) {
      if (!visible(el)) continue
      count++
      const r = el.getBoundingClientRect()
      if (r.width < min - 0.5 || r.height < min - 0.5) small.push(`${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`)
    }
    const composer = document.querySelector('.workspace-composer')
    const bar = document.querySelector('[data-session-bar]') || document.querySelector('.term-bar')
    const conversation = document.querySelector('.conversation, .messages, .xterm')
    return {
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth,
      targets: count, belowMin: small,
      composerHeight: composer ? Math.round(composer.getBoundingClientRect().height) : null,
      barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : null,
      conversationHeight: conversation ? Math.round(conversation.getBoundingClientRect().height) : null
    }
  }, width <= 640 ? 44 : 24)
}

async function capture(page, cdp, origin, side, width, scheme, who, views) {
  // Storage can only be cleared from a page of the origin itself; a 404 renders Chromium's error
  // page, whose storage is not the app's. The issuer's key set is a cheap same-origin 200.
  await page.goto(origin + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }).catch(() => {})
  await page.context().clearCookies()
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 500 })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width < 500, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  if (who !== 'share') await signIn(page, origin, who)
  for (const [view, url, prepare] of views) {
    await page.goto(origin + url, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    if (prepare) await prepare(page).catch(e => results.push({ side, view, error: String(e).slice(0, 200) }))
    await page.waitForTimeout(800)
    const name = `${side}-${width}-${scheme}-${who}-${view}`
    await page.screenshot({ path: path.join(out, name + '.png') })
    results.push({ name, ...(await measure(page, width)) })
  }
}

const click = selector => async page => { await page.locator(selector).filter({ visible: true }).first().click({ timeout: 4000 }); await page.waitForTimeout(400) }
const openMenu = click('[data-session-menu-toggle]')
const openShare = async page => {
  const bar = page.locator('[data-share-toggle]').filter({ visible: true })
  if (await bar.count()) await bar.first().click()
  else { await openMenu(page); await click('[data-menu-share]')(page) }
}
const terminalTab = async page => {
  const tab = page.locator('[data-open-terminal]').or(page.getByRole('button', { name: /^Terminal$/ })).first()
  await tab.click({ timeout: 4000 })
}

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  // A background tab never paints, so its screenshot waits forever: keep one tab and raise it.
  const page = ctx.pages()[0] || await ctx.newPage()
  for (const extra of ctx.pages().slice(1)) await extra.close().catch(() => {})
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  for (const [side, port] of sides) {
    const origin = `https://${host}:${port}`
    for (const width of widths) for (const scheme of schemes) {
      for (const who of ['alice', 'bob', 'share']) {
        const s = `/s/${session}`
        const views = who === 'alice'
          ? [['home', '/'], ['settings', '/settings/profile'], ['workspace', s], ['terminal', s, terminalTab], ['menu', s, openMenu], ['share', s, openShare],
            width < 500 ? ['drawer', '/', click('[data-navigation-toggle]')] : ['rail', s, click('[data-sidebar-collapse]')]]
          : who === 'bob' ? [['workspace', s], ['terminal', s, terminalTab], ['menu', s, openMenu]]
          : [['workspace', share], ['menu', share, openMenu]]
        await capture(page, cdp, origin, side, width, scheme, who, views).catch(e => results.push({ side, width, scheme, who, error: String(e).slice(0, 300) }))
      }
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  fs.writeFileSync(path.join(out, side() + '-results.json'), JSON.stringify(results, null, 1))
  console.log(JSON.stringify(results.map(r => r.name ? `${r.name} hs=${r.horizontalScroll} small=${r.belowMin.length} composer=${r.composerHeight} bar=${r.barHeight}` : r), null, 1))
  process.exit(0)
})()

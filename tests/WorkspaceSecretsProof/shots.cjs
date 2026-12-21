// Before/after screenshots and measurements for #684 against the real backend (README.md).
// CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> FAILED=<id> OUT=<dir> SIDE=before|after node shots.cjs
// SESSION has granted secrets, a pending restart and a refused git sign-in; FAILED could not start.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const fs = require('node:fs')
const path = require('node:path')

const { UI_HOST: host, SESSION: session, FAILED: failed } = process.env
const side = process.env.SIDE || 'after'
const out = process.env.OUT || path.join(process.cwd(), 'out')
fs.mkdirSync(out, { recursive: true })
const results = []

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

// What stands between the top of the view and the conversation, and how much height the
// conversation area keeps; plus targets below size in the open panel and sideways scrolling.
async function measure(page, width) {
  return page.evaluate(min => {
    const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
    const area = [...document.querySelectorAll('.terminal-only, .workspace-shell')].find(visible)
    const conversation = [...document.querySelectorAll('.conversation, .messages, .timeline, .xterm')].find(visible)
    const rows = ['[data-session-secrets]', '[data-secret-restart-note]', '[data-git-sign-in]', '.startup-failure']
      .flatMap(sel => [...document.querySelectorAll(sel)].filter(el => visible(el) && !el.closest('[data-session-menu-panel], [data-session-failure-marker]') && !el.matches('[data-session-failure-marker]'))
        .map(el => `${sel} ${Math.round(el.getBoundingClientRect().height)}`))
    const small = []
    // Edit session renders as a page (.page), not a .modal, so the grant control and the footer are scanned by themselves.
    for (const root of document.querySelectorAll('[data-session-menu-panel], .modal, [data-session-bar], [data-session-stopped], [data-secret-grants], .footer')) {
      if (!visible(root)) continue
      for (const el of root.querySelectorAll('button, a[href], summary, select, input:not([type="hidden"]):not([type="file"]), [role="radio"]')) {
        if (!visible(el)) continue
        const r = el.getBoundingClientRect()
        if (r.width < min - 0.5 || r.height < min - 0.5) small.push(`${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    return {
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth,
      rowsAboveConversation: rows,
      areaTop: area ? Math.round(area.getBoundingClientRect().top) : null,
      areaHeight: area ? Math.round(area.getBoundingClientRect().height) : null,
      conversationHeight: conversation ? Math.round(conversation.getBoundingClientRect().height) : null,
      problems: document.querySelector('[data-session-problems] button')?.getAttribute('aria-label') || null,
      // What a Viewer must not get: the shared record has neither effectiveSecrets nor failureReason.
      secretsListShown: !!document.querySelector('[data-session-secrets]'),
      failureDetailsShown: !!document.querySelector('[data-session-failure]'),
      saveInView: (() => { const b = document.querySelector('[data-submit]'); if (!b) return null; const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })(),
      grantRows: [...document.querySelectorAll('[data-secret-grants] [role="radiogroup"]')].map(g => Math.round(g.getBoundingClientRect().height)),
      belowMin: small
    }
  }, width <= 640 ? 44 : 24)
}

const click = selector => async page => { await page.locator(selector).filter({ visible: true }).first().click({ timeout: 4000 }); await page.waitForTimeout(400) }
// The sidebar rows have menus of their own; the bar's is the one under the conversation.
const openMenu = click('[data-session-bar] [data-session-menu-toggle]')
const openProblems = click('[data-session-problems] button')
const menuSecrets = async page => { await openMenu(page); await click('[data-session-menu-panel] [data-session-secrets] summary')(page) }
const editSession = async page => {
  await openMenu(page)
  await click('[data-edit-session]')(page)
  await page.waitForTimeout(1200)
  const grants = page.locator('[data-secret-grants]').first()
  if (await grants.count()) await grants.scrollIntoViewIfNeeded()
}

async function capture(page, cdp, origin, width, scheme, who, views) {
  await page.goto(origin + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }).catch(() => {})
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 500 })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width < 500, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  await signIn(page, origin, who)
  for (const [view, id, prepare] of views) {
    await page.goto(`${origin}/s/${id}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    const tab = page.locator('[data-open-workspace]').filter({ visible: true })
    if (await tab.count() && await tab.first().getAttribute('aria-pressed') !== 'true') { await tab.first().click(); await page.waitForTimeout(800) }
    let error
    if (prepare) await prepare(page).catch(e => { error = String(e).split('\n')[0].slice(0, 160) })
    await page.waitForTimeout(800)
    const name = `${side}-${width}-${scheme}-${who}-${view}`
    await page.screenshot({ path: path.join(out, name + '.png') })
    results.push({ name, ...(error ? { error } : {}), ...(await measure(page, width)) })
  }
}

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] || await ctx.newPage()
  for (const extra of ctx.pages().slice(1)) await extra.close().catch(() => {})
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const origin = `https://${host}:${process.env.PORT || 5173}`
  for (const width of [1440, 390]) for (const scheme of ['light', 'dark']) {
    await capture(page, cdp, origin, width, scheme, 'alice', [
      ['workspace', session], ['problems', session, openProblems], ['menu-secrets', session, menuSecrets], ['edit', session, editSession],
      ['failed', failed], ['failed-problems', failed, click('[data-stopped-failure-details]')]
    ]).catch(e => results.push({ width, scheme, who: 'alice', error: String(e).slice(0, 300) }))
    await capture(page, cdp, origin, width, scheme, 'bob', [['workspace', session], ['menu', session, openMenu], ['failed', failed]])
      .catch(e => results.push({ width, scheme, who: 'bob', error: String(e).slice(0, 300) }))
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  fs.writeFileSync(path.join(out, side + '-results.json'), JSON.stringify(results, null, 1))
  for (const r of results) console.log(r.name || '', JSON.stringify({ ...r, name: undefined }))
  process.exit(0)
})()

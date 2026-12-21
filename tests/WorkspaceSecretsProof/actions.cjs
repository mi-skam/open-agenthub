// #684 actions against the real backend, after the shots (README.md):
// 1. the owner restarts a session with pending secret changes from its ⚠ entry (two clicks), sees a
//    toast, and the hub no longer reports the pending restart;
// 2. the owner changes a scheduled session's grant in Edit session, and the hub stores it.
// CDP=… UI_HOST=… SESSION=<pending restart> SCHEDULED=<scheduled id> SECRET=<secret id to grant> OUT=<dir> node actions.cjs
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const path = require('node:path')
const { UI_HOST: host, SESSION: session, SCHEDULED: scheduled, SECRET: secret } = process.env
const out = process.env.OUT || process.cwd()
const failures = []
const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what) }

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

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0]
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
  const origin = `https://${host}:${process.env.PORT || 5173}`
  await page.goto(origin + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await signIn(page, origin, 'alice')
  // The signed-in user's own token, so every check reads what the hub stored, not what the page shows.
  const api = (p, init = {}) => page.evaluate(async ([p, init]) => {
    const key = Object.keys(localStorage).find(k => k.startsWith('oidc.user:'))
    const token = JSON.parse(localStorage.getItem(key)).access_token
    const r = await fetch('/api' + p, { ...init, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })
    return { status: r.status, body: await r.json().catch(() => null) }
  }, [p, init])

  await page.goto(`${origin}/s/${session}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  check((await api('/sessions/' + session)).body?.secretsPendingRestart === true, 'hub reports secretsPendingRestart before')

  // Keyboard through the ⋯ details: the Secrets summary is reached with ↓ and Tab, opens with
  // Space, and Escape returns to the ⋯ button.
  const toggle = page.locator('[data-session-bar] [data-session-menu-toggle]')
  await toggle.focus()
  await page.keyboard.press('Enter')
  const isSummary = () => page.evaluate(() => document.activeElement?.matches('[data-session-secrets] summary'))
  let reached = false
  for (let i = 0; i < 12 && !reached; i++) { await page.keyboard.press('ArrowDown'); reached = await isSummary() }
  check(reached, 'ArrowDown reaches the Secrets summary in ⋯')
  await page.keyboard.press('Space')
  check(await page.evaluate(() => document.querySelector('[data-session-menu-panel] [data-session-secrets]').open), 'Space opens the Secrets list')
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab')
  check(await isSummary(), 'Tab then Shift+Tab come back to the summary')
  let wrapped = false
  for (let i = 0; i < 20 && !wrapped; i++) { await page.keyboard.press('Shift+Tab'); wrapped = await isSummary() }
  check(wrapped, 'Shift+Tab cycles inside the panel and passes the summary again')
  await page.screenshot({ path: path.join(out, 'action-menu-keyboard.png') })
  await page.keyboard.press('Escape')
  check(await page.evaluate(() => document.activeElement?.matches('[data-session-bar] [data-session-menu-toggle]')), 'Escape returns focus to ⋯')

  // An armed restart does not survive closing the panel.
  await page.locator('[data-session-problems] button').first().click()
  await page.locator('[data-secret-restart]').click()
  await page.keyboard.press('Escape')
  await page.locator('[data-session-problems] button').first().click()
  check((await page.locator('[data-secret-restart]').textContent()).trim() === 'Restart now', 'closing the ⚠ panel disarms the restart')
  await page.keyboard.press('Escape')
  const requests = []
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/apply-resources')) requests.push(r.url()) })
  await page.locator('[data-session-problems] button').first().click()
  const restart = page.locator('[data-secret-restart]')
  await restart.click()
  check((await restart.textContent()).includes('A turn in progress is interrupted') && requests.length === 0, 'first click arms, restarts nothing')
  await page.screenshot({ path: path.join(out, 'action-restart-armed.png') })
  await restart.click()
  const toast = page.locator('text=Restarting to apply the secret changes')
  await toast.waitFor({ timeout: 120000 })
  await page.screenshot({ path: path.join(out, 'action-restart-toast.png') })
  check(requests.length === 1, 'second click sends exactly one apply-resources request')
  let pending = true
  for (let i = 0; i < 60 && pending; i++) { pending = (await api('/sessions/' + session)).body?.secretsPendingRestart; if (pending) await page.waitForTimeout(2000) }
  check(pending === false, 'hub no longer reports the pending restart')
  await page.waitForTimeout(3000)
  check(!(await page.locator('[data-secret-restart-note]').count()), 'the ⚠ entry is gone after the restart')

  await page.goto(`${origin}/s/${scheduled}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await page.locator('[data-session-bar] [data-session-menu-toggle]').click()
  await page.locator('[data-edit-session]').click()
  await page.waitForTimeout(1500)
  const note = page.locator('[data-scheduled-grants-note]')
  check(await note.count() === 1, 'Edit session shows the scheduled-run note')
  await page.locator(`[data-secret-grant="${secret}"] [data-grant-level="session"]`).click()
  await page.locator('[data-secret-grants]').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(out, 'action-scheduled-edit.png') })
  await page.locator('[data-submit]').click()
  await page.waitForTimeout(2500)
  const grants = (await api('/sessions/' + scheduled)).body?.secretGrants || []
  check(grants.some(g => g.secretId === secret && !g.inheritToChildren), 'hub stored the scheduled session grant: ' + JSON.stringify(grants.map(g => g.secretId)))
  console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASS')
  process.exit(failures.length ? 1 : 0)
})()

// Render the full frontend with fixed session responses so both actions stay available
// across reloads, independent of the replacement worker and the persistence scanner.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const { measure } = require('./composer-controls.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { ORIGIN, OUT, SIDE = 'after', CDP } = process.env
const id = 'workspace-proof'
const entries = Array.from({ length: 24 }, (_, i) => ({
  role: 'assistant', text: '### Layout check ' + (i + 1) + '\n\nThe session controls should remain reachable while reading earlier messages.\n\n| View | Width | Input |\n| --- | --- | --- |\n| Phone | 390 | Touch |\n| Tablet | 768 | Touch |\n| Desktop | 1440 | Mouse |'
}))

async function run() {
  const browser = await chromium.connectOverCDP(CDP)
  const page = browser.contexts()[0].pages()[0]
  await page.bringToFront()
  const cdp = await page.context().newCDPSession(page)
  page.setDefaultTimeout(5000)
  fs.mkdirSync(OUT, { recursive: true })
  let role, pending
  await page.route(ORIGIN + '/api/**', route => {
    const url = new URL(route.request().url())
    const session = { id, title: 'Review session controls', mode: 'Interactive', phase: 'Running',
      agent: 'Claude', accessRole: role, providerSwitchPending: pending, createdAt: '2026-01-01T10:00:00Z' }
    const offset = Number(url.searchParams.get('offset'))
    const responses = {
      '/api/config': {},
      '/api/sessions': role === 'Owner' ? [session] : [],
      '/api/sessions/shared': role === 'Viewer' ? [session] : [],
      [`/api/sessions/${id}`]: session,
      [`/api/sessions/${id}/conversation`]: { source: 'native', offset: Math.max(0, offset),
        entries: entries.slice(Math.max(0, offset)), nextOffset: entries.length, length: entries.length }
    }
    return route.fulfill({ json: responses[url.pathname] ?? [] })
  })
  await page.routeWebSocket(ORIGIN.replace(/^http/, 'ws') + '/ws/**', socket => {
    if (pending && new URL(socket.url()).pathname.endsWith('/terminal')) {
      socket.send(JSON.stringify({ type: 'agenthub', subtype: 'persistence', withheld: true }))
      socket.send(JSON.stringify({ type: 'agenthub', subtype: 'handover', failed: true, reason: 'context_clear_input_not_ready', next: 'it is sent at the next safe point' }))
    }
  })
  const results = []
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
    const touch = width !== 1440
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 1 })
    for (const theme of ['dark', 'light']) for (role of ['Owner', 'Viewer']) {
      const name = [SIDE, width, theme, role].join('-')
      await page.emulateMedia({ colorScheme: theme })
      pending = false
      await page.goto(ORIGIN + '/s/' + id)
      await page.locator('.message-assistant').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.locator('.conversation-scroll').evaluate(el => { el.scrollTop = 100 })
      const jump = page.locator('.jump-latest')
      await jump.waitFor()
      const shot = view => page.screenshot({ path: path.join(OUT, name + '-' + view + '.png') })
      await shot('workspace')
      const frame = await measure(page)
      pending = true
      await page.reload()
      await page.locator('[data-handover-failed]').waitFor({ state: 'attached' })
      const warningFrame = await measure(page)
      const trigger = page.locator('[data-session-problems] .menu-btn')
      await trigger.press('Enter')
      await page.locator('[data-handover-failed]').waitFor()
      await shot('problems')
      const focus = () => page.evaluate(() => {
        const el = document.activeElement
        return getComputedStyle(el).outlineStyle !== 'none' ? el.textContent.trim() : null
      })
      const order = [await focus()]
      await page.keyboard.press('Tab')
      order.push(await focus())
      const actions = (await measure(page)).barControls.list.filter(x => ['Check agent terminal', 'View replacement'].includes(x.name))
      await page.keyboard.press('Escape')
      const returned = await trigger.evaluate(el => el === document.activeElement)
      const expected = role === 'Owner' ? ['View replacement', 'Check agent terminal'] : ['Check agent terminal']
      const failures = []
      if (!returned || order.some((label, i) => label !== expected[i % expected.length])) failures.push('focus')
      if (actions.length !== expected.length || actions.some(a => !a.hitOk)) failures.push('actions')
      if (!frame.jump || frame.jump.misses || !frame.jump.fill.startsWith('rgb(')) failures.push('jump')
      for (const f of [frame, warningFrame]) {
        const controls = [...f.barControls.list, ...(f.composerControls?.list || [])]
        if (f.coarse !== touch || f.horizontalScroll || f.barControls.spread > 8 ||
            controls.some(c => c.overflows || c.hitOk === false)) failures.push('layout')
        for (const label of ['Files', 'Share', 'Pause']) {
          if (f.barControls.list.some(c => c.name === label) !== (width > 390 && (role === 'Owner' || label === 'Files'))) failures.push(label)
        }
      }
      console.log(name, frame.jump, [...new Set(failures)])
      results.push({ name, frame, warningFrame, actions, order, returned, failures })
    }
  }
  fs.writeFileSync(path.join(OUT, SIDE + '.json'), JSON.stringify(results, null, 2))
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 })
  await browser.close()
  if (SIDE === 'after' && results.some(r => r.failures.length)) process.exitCode = 1
}
run().catch(error => { console.error(error); process.exit(1) })

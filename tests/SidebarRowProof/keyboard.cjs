// Keyboard path through the sidebar's session rows (#677 review): every row is one Tab stop,
// Enter and Space select it, only the selected row's actions are in the tab order where actions
// show for the selected row only, the stop shows a focus ring, and a newly selected row near the
// bottom (with its actions) is scrolled fully into view, also after the phone's drawer is reopened.
//   CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 OUT=<dir> SIDE=after node keyboard.cjs
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { CDP, UI, OUT = '.', SIDE = 'run' } = process.env

const screens = [
  { name: '1440-mouse', width: 1440, height: 900, touch: false },
  { name: '768-touch', width: 768, height: 1024, touch: true },
  { name: '390-phone', width: 390, height: 844, touch: true, drawer: true },
]

const focused = () => {
  const el = document.activeElement, row = el?.closest?.('[data-session-row]')
  return {
    inSidebar: !!el?.closest?.('#app-sidebar'), row: row?.dataset.sessionRow || null,
    kind: el?.matches?.('[data-session-pick]') ? 'pick' : el?.closest?.('.acts') ? 'act' : el?.tagName,
    label: el?.getAttribute?.('aria-label') || el?.textContent?.trim().slice(0, 30),
    ring: el ? getComputedStyle(el).outlineStyle !== 'none' && parseFloat(getComputedStyle(el).outlineWidth) > 0 : false,
  }
}
// The selected row and its actions lie inside the visible part of every scrolling ancestor.
const selectedInView = () => {
  const row = document.querySelector('[data-session-row] .pick[aria-current="true"]')?.closest('[data-session-row]')
  if (!row) return null
  const r = row.getBoundingClientRect()
  for (let p = row.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (!/(auto|scroll)/.test(s.overflowY) && p !== document.scrollingElement) continue
    const c = p === document.scrollingElement ? { top: 0, bottom: innerHeight } : p.getBoundingClientRect()
    if (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) return { inView: false, row: r.top + '..' + r.bottom, box: c.top + '..' + c.bottom }
  }
  const acts = row.querySelector('.acts'), shown = acts && getComputedStyle(acts).opacity !== '0' && getComputedStyle(acts).display !== 'none'
  return { inView: true, actionsShown: !!shown, height: Math.round(r.height) }
}

;(async () => {
  const browser = await chromium.connectOverCDP(CDP)
  const ctx = browser.contexts()[0], page = ctx.pages()[0]
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const results = []
  for (const s of screens) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: s.width, height: s.height, deviceScaleFactor: 1, mobile: s.touch })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: s.touch, maxTouchPoints: s.touch ? 5 : 1 })
    // Start without a selection.
    await page.goto(UI + '/'); await page.waitForSelector('[data-session-row]', { state: 'attached' }); await page.waitForTimeout(1200)
    const openDrawer = async () => { if (s.drawer) { await page.locator('[data-navigation-toggle]:visible').first().click(); await page.waitForTimeout(500) } }
    await openDrawer()
    const rows = await page.evaluate(() => [...document.querySelectorAll('[data-session-row]')].filter(li => li.getBoundingClientRect().height).map(li => li.dataset.sessionRow))
    await page.locator('#app-sidebar input').first().focus()
    const stops = []
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press('Tab'); const f = await page.evaluate(focused)
      if (!f.inSidebar) break
      if (f.row) stops.push(f)
    }
    const picks = stops.filter(f => f.kind === 'pick')
    const entry = {
      side: SIDE, screen: s.name,
      everyRowOneStop: JSON.stringify(picks.map(f => f.row)) === JSON.stringify(rows),
      actionStopsWithoutSelection: stops.filter(f => f.kind === 'act').length,
      focusRing: picks.every(f => f.ring),
    }
    // Shift+Tab walks back to the previous row.
    const last = page.locator(`[data-session-row="${rows.at(-1)}"] [data-session-pick]`)
    await last.focus(); await page.keyboard.press('Shift+Tab')
    entry.shiftTabBack = (await page.evaluate(focused)).row === rows.at(-2)
    // Enter on the bottom row selects it, Space on the one above switches to that one.
    await last.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(800)
    entry.enterSelects = page.url().endsWith('/s/' + rows.at(-1))
    if (s.drawer) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); await openDrawer() }
    entry.selectedAfterEnter = await page.evaluate(selectedInView)
    if (!s.touch && SIDE === 'after') {
      // The bottom row catches a panel clipped by the sidebar's scrolling boundary.
      const selected = page.locator('[data-session-row].active')
      await selected.locator('[data-session-pick]').focus()
      const walk = []
      for (const key of ['Tab', 'Tab', 'Enter', 'Shift+Tab', 'Tab', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'Escape']) {
        await page.keyboard.press(key)
        const { label, ring } = await page.evaluate(focused)
        walk.push({ key, label, ring })
        if (key === 'Enter') {
          await page.waitForTimeout(200)
          await page.screenshot({ path: `${OUT}/${SIDE}-bottom-menu.png` })
          assert.ok(await selected.locator('[data-menu-closes]').evaluateAll(items => items.every(item => {
            const r = item.getBoundingClientRect()
            return item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          })))
        }
      }
      entry.menuWalk = walk
      const more = 'More session actions', first = 'Organize session', lastAction = 'Delete session'
      assert.deepEqual(walk.map(f => f.label), ['Pause session', more, first, lastAction, first, 'Duplicate session', first, lastAction, first, more])
      assert.ok(walk.every(f => f.ring))
      assert.equal(await selected.locator('[data-session-menu-toggle]').getAttribute('aria-expanded'), 'false')
    }
    // From the selected row's stop, Tab reaches its actions (and only its actions).
    await page.locator(`[data-session-row="${rows.at(-1)}"] [data-session-pick]`).focus()
    const after = []
    for (let i = 0; i < 10; i++) { await page.keyboard.press('Tab'); const f = await page.evaluate(focused); if (!f.inSidebar) break; after.push(f) }
    entry.tabAfterSelected = after.map(f => `${f.row === rows.at(-1) ? 'self' : f.row ? 'other' : '-'}:${f.kind}:${f.label}`)
    entry.otherRowsActionStops = after.filter(f => f.kind === 'act' && f.row !== rows.at(-1)).length
    await page.screenshot({ path: `${OUT}/${SIDE}-kbd-${s.name}.png` })
    await page.locator(`[data-session-row="${rows.at(-2)}"] [data-session-pick]`).focus(); await page.keyboard.press('Space'); await page.waitForTimeout(800)
    entry.spaceSwitches = page.url().endsWith('/s/' + rows.at(-2))
    if (s.drawer) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); await openDrawer() }
    entry.selectedAfterSpace = await page.evaluate(selectedInView)
    results.push(entry)
    console.log(JSON.stringify(entry))
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 })
  fs.writeFileSync(`${OUT}/${SIDE}-keyboard.json`, JSON.stringify(results, null, 1))
  await browser.close().catch(() => {})
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })

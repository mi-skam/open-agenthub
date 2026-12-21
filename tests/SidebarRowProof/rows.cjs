// Sidebar session rows (#675): does each row keep its title and status readable, are the row's
// actions reachable targets, and does hovering a row with a mouse move anything?
// Run against a signed-in session browser (see README.md):
//   CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 SELECT=<session id> OUT=<dir> SIDE=before node rows.cjs
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { CDP, UI, SELECT, OUT = '.', SIDE = 'run' } = process.env

const screens = [
  { name: '1440-mouse', width: 1440, height: 900, touch: false },
  { name: '768-touch', width: 768, height: 1024, touch: true },
  { name: '390-phone', width: 390, height: 844, touch: true, drawer: true },
]

// Runs in the page: for every row, how much of the title's and the status line's box is covered
// by an action strip that is drawn (opacity > 0), and whether a tap on the title's first and last
// characters reaches the row rather than a button.
function measure() {
  const visible = el => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0 }
  const covered = (box, over) => {
    const w = Math.max(0, Math.min(box.right, over.right) - Math.max(box.left, over.left))
    const h = Math.max(0, Math.min(box.bottom, over.bottom) - Math.max(box.top, over.top))
    return box.width && box.height ? +(w * h / (box.width * box.height)).toFixed(2) : 0
  }
  const min = matchMedia('(pointer: coarse)').matches ? 44 : 24
  return [...document.querySelectorAll('[data-session-row]')].filter(li => li.getBoundingClientRect().height).map(li => {
    const title = li.querySelector('.title'), meta = li.querySelector('.meta'), acts = li.querySelector('.acts')
    const shown = acts && visible(acts)
    const t = title.getBoundingClientRect(), m = meta.getBoundingClientRect()
    // The rendered text, not the element: a short title ends well before the row does.
    const range = document.createRange(); range.selectNodeContents(title)
    const text = range.getBoundingClientRect()
    const textBox = { left: t.left, right: Math.min(t.right, text.right), top: t.top, bottom: t.bottom, width: Math.min(t.right, text.right) - t.left, height: t.height }
    const a = shown ? acts.getBoundingClientRect() : null
    const hits = [textBox.left + 2, textBox.right - 2].map(x => { const el = document.elementFromPoint(x, t.top + t.height / 2); return !!el && !el.closest('.acts') && li.contains(el) })
    const buttons = shown ? [...acts.querySelectorAll('button')].filter(b => b.getClientRects().length).map(b => {
      const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      let ok = true
      for (let dx = 1 - min / 2; dx < min / 2; dx++) for (let dy = 1 - min / 2; dy < min / 2; dy++) {
        const el = document.elementFromPoint(cx + dx, cy + dy); if (!el || !b.contains(el)) ok = false
      }
      return { label: b.getAttribute('aria-label') || b.title, w: Math.round(r.width), h: Math.round(r.height), target: ok }
    }) : []
    return {
      id: li.dataset.sessionRow, active: li.classList.contains('active'), title: title.textContent.slice(0, 40),
      titleWidth: t.width, titleTextWidth: Math.round(textBox.width), titleCovered: a ? covered(textBox, a) : 0, statusCovered: a ? covered(m, a) : 0,
      titleTappable: hits.every(Boolean), actionsShown: !!shown, minTarget: min, buttons,
      rowHeight: Math.round(li.getBoundingClientRect().height),
    }
  })
}

;(async () => {
  const browser = await chromium.connectOverCDP(CDP)
  const ctx = browser.contexts()[0], page = ctx.pages()[0]
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const results = []
  for (const theme of ['light', 'dark']) for (const s of screens) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: s.width, height: s.height, deviceScaleFactor: 1, mobile: s.touch })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: s.touch, maxTouchPoints: s.touch ? 5 : 1 })
    await page.goto(UI + '/s/' + SELECT)
    await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme)
    await page.reload(); await page.waitForSelector('[data-session-row]', { state: 'attached' }); await page.waitForTimeout(1200)
    if (s.drawer) { await page.locator('[data-navigation-toggle]').first().click(); await page.waitForTimeout(600) }
    if (!s.touch) await page.mouse.move(900, 600)
    const rows = await page.evaluate(measure)
    const shot = `${SIDE}-${s.name}-${theme}`
    await page.screenshot({ path: `${OUT}/${shot}.png` })
    const entry = { side: SIDE, screen: s.name, theme, rows }
    if (!s.touch) {
      // A mouse over the long-titled row: its actions appear, nothing around them moves.
      const row = page.locator(`[data-session-row="${SELECT}"]`)
      const geometry = () => [...document.querySelectorAll('[data-session-row], [data-session-pick], [data-session-row] .meta')].map(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [x, y, width, height]
      })
      // An idle title can ellipsize earlier while its controls are visible. Only the text
      // width may change, and leaving the row must give that space back.
      const idle = rows.find(r => !r.active)
      const other = page.locator(`[data-session-row="${idle.id}"]`)
      const boxes = () => [...document.querySelectorAll('[data-session-row]')].map(el => el.getBoundingClientRect().toJSON())
      const initial = JSON.stringify(await page.evaluate(boxes))
      await other.hover(); await page.waitForTimeout(300)
      entry.otherHover = (await page.evaluate(measure)).find(r => r.id === idle.id)
      entry.otherHoverShift = initial !== JSON.stringify(await page.evaluate(boxes))
      await page.screenshot({ path: `${OUT}/${shot}-other-hover.png` })
      await page.mouse.move(900, 600)
      await other.locator('[data-session-pick]').focus()
      await page.keyboard.press('Tab'); await page.waitForTimeout(300)
      entry.otherFocus = (await page.evaluate(measure)).find(r => r.id === idle.id)
      entry.otherFocusShift = initial !== JSON.stringify(await page.evaluate(boxes))
      await row.locator('[data-session-pick]').focus()
      await page.waitForTimeout(300)
      entry.restoredWidth = (await page.evaluate(measure)).find(r => r.id === idle.id).titleWidth
      await page.evaluate(() => document.activeElement.blur())
      const before = JSON.stringify(await page.evaluate(geometry))
      await row.hover(); await page.waitForTimeout(300)
      entry.hovered = (await page.evaluate(measure)).find(r => r.active)
      entry.layoutShiftOnHover = before !== JSON.stringify(await page.evaluate(geometry))
      await page.screenshot({ path: `${OUT}/${shot}-hover.png` })
      await page.mouse.move(900, 600)
      await row.locator('[data-session-pick]').focus()
      await page.keyboard.press('Tab')
      await page.waitForTimeout(300)
      entry.focused = (await page.evaluate(measure)).find(r => r.active)
      entry.layoutShiftOnFocus = before !== JSON.stringify(await page.evaluate(geometry))
      await page.screenshot({ path: `${OUT}/${shot}-focus.png` })
      const more = row.locator('button[aria-label="More session actions"]')
      if (await more.count()) {
        await more.focus()
        await page.keyboard.press('Enter')
        entry.menu = (await page.evaluate(measure)).find(r => r.active).buttons
        await page.screenshot({ path: `${OUT}/${shot}-menu.png` })
        await page.keyboard.press('Escape')
      }
    }
    results.push(entry)
    const sel = rows.find(r => r.active)
    console.log(`${shot}: selected "${sel?.title}" titleCovered=${sel?.titleCovered} statusCovered=${sel?.statusCovered} tappable=${sel?.titleTappable} actions=${sel?.buttons.map(b => `${b.w}x${b.h}${b.target ? '' : '!'}`).join(' ')}${entry.layoutShiftOnHover !== undefined ? ' hoverShift=' + entry.layoutShiftOnHover : ''}`)
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 })
  fs.writeFileSync(`${OUT}/${SIDE}-rows.json`, JSON.stringify(results, null, 1))
  if (SIDE === 'after') for (const entry of results) {
    const desktop = entry.screen === '1440-mouse'
    if (desktop) {
      const baseline = JSON.parse(fs.readFileSync(`${OUT}/before-rows.json`, 'utf8'))
        .find(e => e.screen === entry.screen && e.theme === entry.theme)
      const idleWidths = e => e.rows.filter(r => !r.active).map(r => [r.id, r.titleWidth])
      assert.deepEqual(idleWidths(entry), idleWidths(baseline))
      assert.equal(entry.restoredWidth, idleWidths(entry)[0][1])
      assert.equal(entry.otherHoverShift, false)
      assert.equal(entry.otherFocusShift, false)
      assert.equal(entry.layoutShiftOnHover, false)
      assert.equal(entry.layoutShiftOnFocus, false)
      assert.equal(entry.menu.length, 7)
      assert.ok(entry.menu.every(b => b.target && b.w >= 24 && b.h >= 24))
    }
    for (const row of desktop ? [entry.hovered, entry.focused, entry.otherHover, entry.otherFocus] : [entry.rows.find(r => r.active)]) {
      assert.equal(row.titleCovered, 0)
      assert.equal(row.statusCovered, 0)
      assert.ok(row.titleTappable && row.titleTextWidth > 0)
      assert.equal(row.buttons.length, desktop ? 2 : 6)
      const min = desktop ? 24 : 44
      assert.ok(row.buttons.every(b => b.target && b.w >= min && b.h >= min))
    }
  }
  await browser.close().catch(() => {})
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })

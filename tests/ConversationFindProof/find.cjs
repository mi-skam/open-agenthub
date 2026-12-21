// Before/after proof for #712 (no toolbar above the Workspace conversation; find from the session
// bar) against a real backend in the session browser. See README.md.
// CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<terminal-mode id> CHAT=<chat-mode id>
//   SHARE=/shared/<token> STOPPED=<stopped session id> OUT=<dir> SIDE=before|after node find.cjs
// SEED=1 first sends a few prompts from alice's composer so the conversation has turns to find.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const fs = require('node:fs')
const path = require('node:path')

const host = process.env.UI_HOST
const origin = `https://${host}:${process.env.PORT || 5173}`
const session = process.env.SESSION
const chat = process.env.CHAT
const share = process.env.SHARE
// A stopped session of alice's (no composer: model, account and auto approve sit in the bar or ⋯),
// ideally with a long model name, for the compact-bar checks at 521 and 600 px.
const stopped = process.env.STOPPED
const side = process.env.SIDE || 'after'
const out = process.env.OUT || path.join(process.cwd(), 'out')
const widths = (process.env.WIDTHS || '1440,390').split(',').map(Number)
const schemes = (process.env.SCHEMES || 'light,dark').split(',')
fs.mkdirSync(out, { recursive: true })
const results = []
const failures = []
const check = (ok, what, detail) => { if (!ok) failures.push(`${what}${detail ? ': ' + detail : ''}`) }

async function signIn(page, user) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  for (let i = 0; i < 80; i++) {
    const who = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('oidc.user:')) return JSON.parse(localStorage.getItem(k)).profile?.preferred_username
      return null
    }).catch(() => null)
    if (who === user && !new URL(page.url()).search.includes('code=')) { await page.waitForTimeout(1200); return }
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

async function as(page, cdp, who, width, scheme) {
  // Storage is cleared from a same-origin 200 page; a 404 would clear Chromium's error page instead.
  await page.goto(origin + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }).catch(() => {})
  await page.context().clearCookies()
  const phone = width < 500
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'pointer', value: phone ? 'coarse' : 'fine' }] })
  if (who !== 'share') await signIn(page, who)
}

// Where everything sits: the conversation (terminal-mode Workspace or chat stream), the composer,
// the bar, and anything above the conversation inside the view.
function layout(page) {
  return page.evaluate(() => {
    const rect = el => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), height: Math.round(r.height), width: Math.round(r.width) } : null }
    const conversation = document.querySelector('[data-workspace-conversation] .conversation-scroll') || document.querySelector('[data-chat-scroll]')
    const bar = document.querySelector('[data-session-bar]')
    const barButtons = [...(bar?.querySelectorAll('button, select, [data-session-account], .badge') || [])].filter(el => el.getBoundingClientRect().height > 0)
    const rows = new Set(barButtons.map(el => Math.round(el.getBoundingClientRect().top / 8)))
    return {
      toolbar: !!document.querySelector('.conversation-toolbar'),
      findToggle: !!document.querySelector('[data-find-toggle]') && document.querySelector('[data-find-toggle]').getBoundingClientRect().height > 0,
      conversation: rect(conversation),
      composer: rect(document.querySelector('.workspace-composer, .message-composer')),
      bar: rect(bar),
      barRows: rows.size,
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth
    }
  })
}

// Every pixel of the promised square around a control must hit-test to it (elementFromPoint):
// 44 px under (pointer: coarse), 24 px otherwise. Same rule as WorkspaceFrameProof/composer-controls.cjs.
function hitTest(page, selector) {
  return page.evaluate(sel => {
    const coarse = matchMedia('(pointer: coarse)').matches
    const need = coarse ? 44 : 24
    return [...document.querySelectorAll(sel)].filter(el => el.getBoundingClientRect().height > 0).map(el => {
      const r = el.getBoundingClientRect()
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2
      let missed = 0
      for (let x = cx - need / 2 + 0.5; x < cx + need / 2; x += 2) for (let y = cy - need / 2 + 0.5; y < cy + need / 2; y += 2) {
        const hit = document.elementFromPoint(x, y)
        if (!hit || !(hit === el || el.contains(hit))) missed++
      }
      return { name: el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName, drawn: `${Math.round(r.width)}x${Math.round(r.height)}`, need, missed }
    })
  }, selector)
}

async function tap(cdp, page, selector) {
  const box = await page.locator(selector).filter({ visible: true }).first().boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)
}

// In the page: is the range inside every scroller around it and above the find row?
const CLEAR_OF = `window.clearOf = range => {
  const w = range.getBoundingClientRect(), row = document.querySelector('[data-conversation-find]').getBoundingClientRect()
  if (w.bottom > row.top) return false
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    const st = getComputedStyle(el)
    if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight) {
      const b = el.getBoundingClientRect()
      if (w.top < b.top - 0.5 || w.bottom > b.bottom + 0.5) return false
    }
    if (el.classList.contains('conversation-scroll')) break
  }
  return true
}`
const countText = page => page.locator('[data-find-count]').textContent().catch(() => null)
const focusId = page => page.evaluate(() => {
  const el = document.activeElement
  return el?.hasAttribute('data-find-input') ? 'find-input' : el?.hasAttribute('data-find-toggle') ? 'find-toggle'
    : el?.matches('[data-session-bar] [data-session-menu-toggle]') ? 'menu-toggle' : el?.tagName
})

async function findChecks(page, cdp, label, width) {
  const phone = width < 500
  const name = `${side}-${label}`
  await page.evaluate(CLEAR_OF)
  const before = await layout(page)
  // Open: on a phone by touch from ⋯ (the bar has no room for its own button), by mouse otherwise.
  if (phone) { await tap(cdp, page, '[data-session-bar] [data-session-menu-toggle]'); await tap(cdp, page, '[data-find-menu]') }
  else await page.locator('[data-find-toggle]').click()
  await page.waitForTimeout(300)
  const opened = await layout(page)
  const row = await page.evaluate(() => {
    const r = document.querySelector('[data-conversation-find]')?.getBoundingClientRect()
    return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) } : null
  })
  check(!!row, `${name}: find row opens`)
  check(await focusId(page) === 'find-input', `${name}: focus in the find field`)
  for (const key of ['conversation', 'composer', 'bar']) {
    const a = before[key], b = opened[key]
    if (a || b) check(a?.top === b?.top && a?.height === b?.height && a?.left === b?.left, `${name}: ${key} does not move when find opens`, `${JSON.stringify(a)} → ${JSON.stringify(b)}`)
  }
  check(opened.barRows === before.barRows, `${name}: bar keeps its rows`, `${before.barRows} → ${opened.barRows}`)
  if (row && opened.conversation) check(row.bottom <= opened.conversation.bottom && row.top >= opened.conversation.top, `${name}: find row inside the conversation`, JSON.stringify({ row, conversation: opened.conversation }))
  await page.keyboard.type('check')
  await page.waitForTimeout(300)
  const first = await countText(page)
  check(/^\d+ of \d+$/.test(first || ''), `${name}: count shown`, first)
  await page.screenshot({ path: path.join(out, `${name}-find.png`) })
  if (phone) await tap(cdp, page, '[data-find-prev]')
  else await page.keyboard.press('Enter')
  const second = await countText(page)
  check(second !== first, `${name}: previous match`, `${first} → ${second}`)
  if (phone) await tap(cdp, page, '[data-find-next]')
  else await page.keyboard.press('Shift+Enter')
  check(await countText(page) === first, `${name}: next match returns`, await countText(page))
  const marked = await page.evaluate(() => ({
    highlights: typeof CSS !== 'undefined' && CSS.highlights ? [...(CSS.highlights.get('conversation-find') || [])].length + [...(CSS.highlights.get('conversation-find-current') || [])].length : null,
    current: !!document.querySelector('.find-current'),
    currentVisible: (() => { const c = document.querySelector('.find-current')?.getBoundingClientRect(); const s = document.querySelector('.conversation-scroll')?.getBoundingClientRect(); return !!(c && s && c.bottom > s.top && c.top < s.bottom) })(),
    // The matched word itself must not sit under the find row (or above the conversation).
    wordClear: (() => {
      const range = CSS.highlights && [...(CSS.highlights.get('conversation-find-current') || [])][0]
      return range ? clearOf(range) : null
    })()
  }))
  check(marked.current && marked.currentVisible && marked.wordClear !== false, `${name}: current match outlined, in view and clear of the find row`, JSON.stringify(marked))
  const hits = await hitTest(page, '[data-conversation-find] button:not([disabled]), [data-conversation-find] input, [data-find-toggle]')
  for (const h of hits) check(h.missed === 0, `${name}: hit area of ${h.name}`, `${h.drawn}, ${h.missed} points of a ${h.need} px square missed`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
  check(!(await page.locator('[data-conversation-find]').count()), `${name}: Escape closes find`)
  check(await focusId(page) === (phone ? 'menu-toggle' : 'find-toggle'), `${name}: focus back on the button that opened find`, await focusId(page))
  const closed = await layout(page)
  check(closed.conversation?.top === before.conversation?.top && closed.conversation?.height === before.conversation?.height, `${name}: conversation back where it was`)
  // Keyboard: Ctrl+F from the conversation (⌘F on a Mac; the emulated platform is Linux).
  await page.locator('[data-workspace-conversation]').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Control+f')
  await page.waitForTimeout(250)
  check(await focusId(page) === 'find-input', `${name}: Ctrl+F opens find`, await focusId(page))
  await page.keyboard.type('negative')
  await page.waitForTimeout(200)
  const kb = await countText(page)
  // Tab to each button and press Enter: the button acts, the row does not step on top of it.
  await page.keyboard.press('Control+a'); await page.keyboard.type('check'); await page.waitForTimeout(200)
  const start = await countText(page)
  await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
  const afterPrev = await countText(page)
  await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
  const afterNext = await countText(page)
  check(start && afterPrev !== start && afterNext === start, `${name}: Tab→Enter on ↑ steps once, on ↓ steps back once`, `${start} → ${afterPrev} → ${afterNext}`)
  await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(200)
  check(!(await page.locator('[data-conversation-find]').count()), `${name}: Tab→Enter on ✕ closes find`)
  // A late line of a 100-line tool log: the word must end up in view inside the log's own box.
  await page.keyboard.press('Control+f'); await page.waitForTimeout(150)
  await page.keyboard.type('zebra'); await page.waitForTimeout(300)
  const zebra = []
  for (let i = 0; i < 4; i++) {
    const state = await page.evaluate(() => {
      const range = CSS.highlights && [...(CSS.highlights.get('conversation-find-current') || [])][0]
      return { count: document.querySelector('[data-find-count]')?.textContent, inLog: !!range?.startContainer.parentElement.closest('[data-work-log]'), clear: range ? window.clearOf(range) : null }
    })
    zebra.push(state)
    await page.keyboard.press('Enter'); await page.waitForTimeout(250)
  }
  check(zebra.some(z => z.inLog) && zebra.every(z => z.clear), `${name}: every "zebra" hit, the tool log's line 97 included, is in view and clear of the row`, JSON.stringify(zebra))
  await page.screenshot({ path: path.join(out, `${name}-late-hit.png`) })
  await page.keyboard.press('Escape')
  results.push({ name: name + '-find', before, opened, row, counts: [first, second, kb, start, afterPrev, afterNext], marked, hits, zebra })
}

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] || await ctx.newPage()
  for (const extra of ctx.pages().slice(1)) await extra.close().catch(() => {})
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })

  if (process.env.SEED) {
    await as(page, cdp, 'alice', 1440, 'light')
    await page.goto(`${origin}/s/${session}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(4000)
    for (const prompt of ['Refactor the invoice totals into one function', 'Add a check for negative amounts', 'Rename the billing helpers to match the module',
      'Run the check again and summarise what changed', 'Look at the rounding of tax lines', 'Write a test for the currency conversion',
      // The mock model answers this one with a 100-line tool output (line 97 holds "zebra") and a tall reply.
      'Print the long listing']) {
      await page.locator('[data-workspace-composer] textarea').fill(prompt)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(14000)
    }
    console.log('seeded'); process.exit(0)
  }

  // ONLY_BAR=1 runs the compact-bar checks alone.
  for (const width of process.env.ONLY_BAR ? [] : widths) for (const scheme of schemes) for (const who of ['alice', 'bob', 'share']) {
    try {
      await as(page, cdp, who, width, scheme)
      const views = who === 'share' ? [['terminal-ws', share]] : [['terminal-ws', `/s/${session}`], ['chat', `/s/${chat}`]]
      for (const [view, url] of views) {
        await page.goto(origin + url, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('[data-session-bar]', { timeout: 15000 })
        await page.waitForTimeout(2500)
        const name = `${side}-${width}-${scheme}-${who}-${view}`
        await page.screenshot({ path: path.join(out, name + '.png') })
        const l = await layout(page)
        results.push({ name, ...l })
        check(!l.horizontalScroll, `${name}: no sideways scroll`)
        if (side === 'after') {
          check(!l.toolbar, `${name}: no toolbar above the conversation`)
          check(l.barRows === 1, `${name}: bar in one row`, String(l.barRows))
          if (view === 'terminal-ws') {
            check(width < 500 ? !l.findToggle : l.findToggle, `${name}: find button in the bar from 520 px, in ⋯ below`)
            if (scheme === 'light' || who === 'alice') await findChecks(page, cdp, `${width}-${scheme}-${who}-${view}`, width)
          }
          // The menu holds the drawer toggles now; one screenshot of it per role and width.
          if (scheme === 'dark' && view === 'terminal-ws') {
            await page.locator('[data-session-bar] [data-session-menu-toggle]').click()
            await page.waitForTimeout(300)
            await page.screenshot({ path: path.join(out, name + '-menu.png') })
            check(await page.locator('[data-drawer-agent]').filter({ visible: true }).count() === 1, `${name}: terminal drawer toggle in ⋯`)
            await page.keyboard.press('Escape')
          }
        }
      }
    } catch (e) { await page.screenshot({ path: path.join(out, `${side}-${width}-${scheme}-${who}-error.png`) }).catch(() => {}); failures.push(`${width}-${scheme}-${who}: ${String(e).slice(0, 1200)}`) }
  }
  // Compact bar (#712, review of #713): at 521 and 600 px with a mouse, the bar is one row and
  // nothing passes its right edge; at 390 the stopped session's ⋯ holds the model and the account.
  if (side === 'after' && stopped) {
    for (const [who, url] of [['alice', `/s/${stopped}`], ['bob', `/s/${session}`], ['share', share]]) for (const width of [521, 600, 390]) {
      try {
        await as(page, cdp, who, width, 'light')
        await page.evaluate(() => {})
        if (width !== 390) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
          await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
          await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'pointer', value: 'fine' }] })
        }
        await page.goto(origin + url, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('[data-session-bar]', { timeout: 15000 })
        await page.waitForTimeout(2500)
        const name = `${side}-${width}-${who}-${who === 'alice' ? 'stopped' : 'live'}-bar`
        const edge = await page.evaluate(() => {
          const bar = document.querySelector('[data-session-bar]'); const b = bar.getBoundingClientRect()
          const out = [...bar.children].filter(e => e.getBoundingClientRect().width && e.getBoundingClientRect().right > b.right + 0.5).map(e => e.className || e.tagName)
          return { out, compact: bar.hasAttribute('data-bar-compact'), find: !!bar.querySelector('[data-find-toggle]'), hs: document.documentElement.scrollWidth > innerWidth }
        })
        const l = await layout(page)
        await page.screenshot({ path: path.join(out, name + '.png') })
        check(!edge.out.length && l.barRows === 1 && !edge.hs, `${name}: bar one row inside its right edge`, JSON.stringify({ ...edge, rows: l.barRows }))
        await page.locator('[data-session-bar] [data-session-menu-toggle]').click()
        await page.waitForTimeout(300)
        const menu = await page.evaluate(() => {
          const panel = document.querySelector('[data-session-bar] [data-session-menu-panel]')
          const controls = panel.querySelector('[data-menu-session-controls]')
          const small = [...(controls?.querySelectorAll('.chip, .badge, button, select, [data-session-account]') || [])].filter(e => e.getBoundingClientRect().height)
            .map(e => [e.textContent.trim().slice(0, 30), Math.round(e.getBoundingClientRect().height)])
          return { find: !!panel.querySelector('[data-find-menu]'), account: controls?.querySelector('[data-menu-account]')?.textContent.trim() || null,
            model: controls?.querySelector('[data-model-current]')?.textContent.trim() || null, sizes: small, coarse: matchMedia('(pointer: coarse)').matches }
        })
        await page.screenshot({ path: path.join(out, name + '-menu.png') })
        if (edge.compact) check(menu.find && (who === 'share' || menu.model), `${name}: compact bar puts find${who === 'share' ? '' : ' and the model'} into ⋯`, JSON.stringify(menu))
        if (menu.coarse) for (const [label, h] of menu.sizes) check(h >= 44, `${name}: ⋯ control "${label}" is 44 px high on touch`, String(h))
        results.push({ name, edge, menu, layout: l })
        await page.keyboard.press('Escape')
      } catch (e) { failures.push(`${width}-${who}-bar: ${String(e).slice(0, 600)}`) }
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  fs.writeFileSync(path.join(out, `${side}-results.json`), JSON.stringify({ results, failures }, null, 1))
  for (const r of results) if (!r.name.endsWith('-find') && !r.name.endsWith('-bar')) console.log(`${r.name} toolbar=${r.toolbar} conv=${r.conversation?.top}+${r.conversation?.height} bar=${r.bar?.height}/${r.barRows}row hs=${r.horizontalScroll}`)
  console.log(failures.length ? 'FAILURES:\n' + failures.join('\n') : 'all checks passed')
  process.exit(failures.length && side === 'after' ? 1 : 0)
})()

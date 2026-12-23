// Drives the harness in real Chromium over CDP and reports whether any payload executed.
// Usage: CDP=http://<browser-pod>:9222 URL=http://localhost:5180/ RELAY=http://127.0.0.1:5180/ node proof.cjs
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core')

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] || await ctx.newPage()
  for (const other of ctx.pages()) if (other !== page) await other.close()
  await page.bringToFront()
  const dialogs = []
  const popups = []
  page.on('dialog', d => { dialogs.push(d.message()); d.accept() })
  ctx.on('page', p => popups.push(p))
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  // The browser runs in another pod. With RELAY set, its requests for URL are answered from the
  // Vite server in this pod, so no extra port has to be opened between the two.
  if (process.env.RELAY) {
    await ctx.route(process.env.URL + '**', async route => {
      const request = route.request()
      try {
        const res = await fetch(request.url().replace(process.env.URL, process.env.RELAY), { method: request.method(), headers: request.headers() })
        const headers = Object.fromEntries(res.headers)
        delete headers['content-encoding']; delete headers['content-length']
        await route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) })
      } catch (e) { console.error('relay', request.url(), e.message); await route.abort().catch(() => {}) }
    })
  }
  await page.goto(process.env.URL, { waitUntil: 'load' })
  await page.waitForFunction(() => document.getElementById('status')?.textContent === 'mounted')
  // Mermaid loads on demand and renders asynchronously.
  await page.waitForFunction(() => document.querySelectorAll('.md-mermaid-svg').length > 0, null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(3000)

  const report = await page.evaluate(() => {
    const regions = ['stream', 'timeline', 'files-md', 'files-svg', 'files-html', 'files-pdf']
    const out = {}
    for (const id of regions) {
      const root = document.getElementById(id)
      const all = [...root.querySelectorAll('*')]
      // Fire the events the payloads hook so a surviving handler would run now.
      for (const el of all) for (const type of ['mouseover', 'focus', 'load', 'error']) el.dispatchEvent(new Event(type))
      for (const el of root.querySelectorAll('.md-mermaid-svg .node, .md-mermaid-svg g, .md-mermaid-svg text')) {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      }
      const handlers = all.flatMap(el => [...el.attributes].filter(a => /^on/i.test(a.name)).map(a => `${el.tagName}[${a.name}]`))
      const urls = all.flatMap(el => ['href', 'src', 'xlink:href', 'action', 'formaction', 'data', 'srcdoc']
        .map(n => el.getAttribute(n)).filter(Boolean).map(v => `${el.tagName}:${v.slice(0, 60)}`))
      const badUrls = urls.filter(u => /:(\s*)(javascript|vbscript|data:text\/html)/i.test(u) || /:\s*javascript:/i.test(u))
      const scripts = all.filter(el => el.tagName.toLowerCase() === 'script').length
      const frames = all.filter(el => ['iframe', 'object', 'embed', 'foreignobject'].includes(el.tagName.toLowerCase()))
        .map(el => `${el.tagName}:${(el.getAttribute('src') || '').slice(0, 30)}:${el.getAttribute('srcdoc') ? 'srcdoc' : ''}`)
      out[id] = {
        elements: all.length,
        mermaidSvgs: root.querySelectorAll('.md-mermaid-svg svg').length,
        mermaidSources: root.querySelectorAll('pre.md-mermaid').length,
        handlers, badUrls, scripts, frames,
        anchors: [...root.querySelectorAll('a')].map(a => a.getAttribute('href') || '').slice(0, 30),
        preview: root.querySelector('[data-file-preview],[data-preview-unsupported]')?.outerHTML.slice(0, 160) ?? null
      }
    }
    return out
  })

  // Terminal: hover and click each OSC 8 link the way a person would. xterm asks with confirm()
  // before it opens one; the session browser's own CDP client dismisses native dialogs before a
  // second client sees them, so the prompt is recorded in the page instead. The javascript: link
  // is answered OK (the worst case, a person who clicks through); the https link is the positive
  // control that shows the hover/click really reached xterm's link handling, and is declined.
  await page.evaluate(() => {
    window.__confirms = []
    window.__acceptConfirm = false
    window.confirm = message => { window.__confirms.push(message.split('\n')[0]); return window.__acceptConfirm }
  })
  await page.locator('#terminal').scrollIntoViewIfNeeded()
  const clickLink = async (label, accept) => {
    await page.evaluate(value => { window.__acceptConfirm = value }, accept)
    const row = page.locator('#terminal .xterm-rows > div').filter({ hasText: label }).first()
    if (!await row.count()) return false
    const box = await row.boundingBox()
    await page.mouse.move(box.x + 5, box.y + box.height / 2)
    await page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 5 })
    await page.waitForTimeout(800)
    await page.mouse.down()
    await page.mouse.up()
    await page.waitForTimeout(2000)
    return true
  }
  const terminal = {
    jsLinkClicked: await clickLink('OSC8-JS-LINK', true),
    httpsLinkClicked: await clickLink('OSC8-HTTPS-LINK', false),
    dialogs,
    confirms: await page.evaluate(() => window.__confirms),
    popups: popups.map(p => { try { return p.url() } catch { return 'closed' } }),
    channelHits: await page.evaluate(() => window.__channelHits)
  }
  for (const p of popups) await p.close().catch(() => {})
  const hits = await page.evaluate(() => window.__hits)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })

  // Detector check on control.html: the same payloads through raw innerHTML and Mermaid "loose".
  await page.goto(new URL('control.html', process.env.URL).href, { waitUntil: 'load' })
  await page.waitForFunction(() => document.getElementById('status')?.textContent === 'mounted', null, { timeout: 30000 })
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('#loose *')) {
      for (const type of ['mouseover', 'focus']) el.dispatchEvent(new Event(type))
    }
    for (const el of document.querySelectorAll('#loose .node')) el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await page.waitForTimeout(1500)
  const controlHits = await page.evaluate(() => [...new Set(window.__hits)])
  const controlLooseHandlers = await page.evaluate(() => [...document.querySelectorAll('#loose *')]
    .flatMap(el => [...el.attributes].filter(a => /^on/i.test(a.name) || /javascript:/i.test(a.value)).map(a => `${el.tagName}[${a.name}]`)))
  console.log(JSON.stringify({ side: process.env.SIDE || 'run', hits, controlHits, controlLooseHandlers, terminal, regions: report, errors }, null, 1))
  await browser.close().catch(() => {})
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })

// #601 recipient-side proof: Bob signs in through the real OIDC client, then Alice shares one
// session directly and a project through the real endpoints while Bob's page stays open. Every
// check reads Bob's rendered page, never the API, and the page is never reloaded after sign-in.
// Usage: CDP=<endpoint> UI=<https origin> API=http://127.0.0.1:8080 PW_MODULE=<playwright-core>
//        PROJECT=<platform project id> SHOTS=<dir> node proof.cjs
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const { CDP, UI, PROJECT } = process.env
const API = process.env.API || 'http://127.0.0.1:8080'
const SHOTS = process.env.SHOTS || '.'
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }

const asAlice = (method, path, body) => fetch(API + path, {
  method, headers: { Cookie: 'proof-user=alice', ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined
})

async function waitFor(page, fn, arg, ms = 15000) {
  const started = Date.now()
  try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 250 }); return Date.now() - started } catch { return -1 }
}

;(async () => {
  // A known starting point: nothing of Alice's is shared with Bob.
  await asAlice('DELETE', '/api/ee/sessions/alice-direct/shares/users/bob')
  await asAlice('DELETE', `/api/ee/projects/${PROJECT}/shares/user/bob`)

  const browser = await chromium.connectOverCDP(CDP)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] || await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))

  // The desktop notification path only fires for a hidden tab with permission granted; both are
  // browser state the visible proof browser cannot produce, so they are stood in for here. What
  // decides whether a notification is raised is the app's own code.
  await page.addInitScript(() => {
    window.__notes = []
    window.Notification = class { constructor(title, opts) { window.__notes.push({ title, ...opts }) } close() {} }
    window.Notification.permission = 'granted'
    window.Notification.requestPermission = async () => 'granted'
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    try { localStorage.setItem('desktopNotify', '1') } catch {}
  })

  await ctx.clearCookies()
  await page.goto(UI + '/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(UI + '/', { waitUntil: 'domcontentloaded' })
  await page.getByText('Sign in as bob').click({ timeout: 20000 }).catch(async () => {
    // The app shows its own sign-in button first when no token is stored.
    await page.getByRole('button', { name: /sign in/i }).click({ timeout: 10000 })
    await page.getByText('Sign in as bob').click({ timeout: 20000 })
  })
  await page.waitForSelector('[data-session-row="bob-own"]', { timeout: 30000 })
  const navigations = []
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()) })
  check('Bob signed in through OIDC and sees his own session', true)
  check('before sharing: no Shared with me group', !(await page.$('[data-toggle-group=shared]')))
  await page.evaluate(() => { window.__notes.length = 0 })

  // 1. Direct share, page left open.
  const direct = await asAlice('POST', '/api/ee/sessions/alice-direct/shares/users', { recipient: 'bob', role: 'Viewer' })
  check('Alice shared "Release checklist" with Bob (real endpoint)', direct.ok, `HTTP ${direct.status}`)
  const t1 = await waitFor(page, () => !!document.querySelector('[data-toggle-group=shared]') && !!document.querySelector('[data-session-row="alice-direct"]'))
  check('sidebar: shared session appears without reload', t1 >= 0, t1 >= 0 ? `${t1} ms` : 'not shown within 15 s')
  await page.screenshot({ path: `${SHOTS}/01-sidebar-direct.png` })

  // 2. Project share, page still open.
  const project = await asAlice('PUT', `/api/ee/projects/${PROJECT}/shares`, { subjectType: 'user', subject: 'bob', role: 'Viewer' })
  check('Alice shared project "Platform" with Bob (real endpoint)', project.ok, `HTTP ${project.status}`)
  const t2 = await waitFor(page, () => !!document.querySelector('[data-session-row="alice-project"]'))
  check('sidebar: project-shared session appears without reload', t2 >= 0, t2 >= 0 ? `${t2} ms` : 'not shown within 15 s')
  const sidebar = await page.evaluate(() => {
    const row = id => document.querySelector(`[data-session-row="${id}"]`)?.innerText || ''
    return { direct: row('alice-direct'), project: row('alice-project'), privateShown: !!document.querySelector('[data-session-row="alice-private"]'),
      group: document.querySelector('[data-toggle-group=shared]')?.innerText || '' }
  })
  check('sidebar: both under "Shared with me" with role and owner', /Shared with me/.test(sidebar.group) && /Viewer/.test(sidebar.direct) && /alice/.test(sidebar.direct), sidebar.direct.replace(/\s+/g, ' '))
  check('sidebar: project share names the project', /via project Platform/.test(sidebar.project), sidebar.project.replace(/\s+/g, ' '))
  check('sidebar: an unshared session of Alice stays hidden', !sidebar.privateShown)
  check('sidebar: no page reload happened', navigations.length === 0, navigations.join(', '))

  const notes = await page.evaluate(() => window.__notes)
  check('notification: Bob is told a session was shared with him', notes.some(n => /Release checklist/.test(n.body) && /shared/i.test(n.body)), JSON.stringify(notes))
  check('notification: Bob is told a project was shared with him', notes.some(n => /Platform/.test(n.body) && /shared/i.test(n.body)), JSON.stringify(notes))
  check('notification: one notice for the project, not one per session', notes.filter(n => /Platform/.test(n.body)).length === 1, `${notes.filter(n => /Platform/.test(n.body)).length}`)

  // 3. Home.
  await page.click('.nav-item:has-text("Home")')
  await page.waitForSelector('[data-home-shared]', { timeout: 10000 }).catch(() => {})
  const home = await page.evaluate(() => document.querySelector('[data-home-shared]')?.innerText || '')
  check('home: "Shared with me" lists both sessions', /Release checklist/.test(home) && /Platform upgrade/.test(home), home.replace(/\s+/g, ' '))
  check('home: project share names the project', /via project Platform/.test(home))
  await page.screenshot({ path: `${SHOTS}/02-home.png` })

  // 4. Sessions page.
  await page.click('.sessions-head')
  await page.waitForSelector('.sessions-page', { timeout: 10000 })
  const groupText = async () => page.evaluate(() => [...document.querySelectorAll('.sessions-page .group')].map(g => g.innerText.replace(/\s+/g, ' ')))
  const byProject = await groupText()
  const sharedGroup = byProject.find(g => g.startsWith('SHARED WITH ME')) || ''
  check('sessions page: Shared with me group holds both', /Release checklist/.test(sharedGroup) && /Platform upgrade/.test(sharedGroup), sharedGroup)
  check('sessions page: shared row shows its repository', /team\/widgets/.test(sharedGroup), sharedGroup)
  await page.screenshot({ path: `${SHOTS}/03-sessions.png` })
  await page.click('.sessions-page .chip:has-text("Repository")')
  const byRepo = await groupText()
  check('sessions page: grouped by repository, shared session sits under its repository',
    byRepo.some(g => g.startsWith('TEAM/WIDGETS') && /Release checklist/.test(g)), byRepo.join(' | '))
  await page.click('.sessions-page .chip:has-text("Project")')

  // 5. Ctrl+K search.
  const search = async query => {
    await page.keyboard.press('Control+k')
    await page.keyboard.press('Control+a')
    await page.keyboard.type(query)
    await page.waitForTimeout(400)
    return page.evaluate(() => [...document.querySelectorAll('[data-search-result]')].map(li => ({ id: li.dataset.searchResult, text: li.innerText.replace(/\s+/g, ' ') })))
  }
  const byTitle = await search('Release')
  check('Ctrl+K: finds a shared session by title', byTitle.some(r => r.id === 'alice-direct'), JSON.stringify(byTitle))
  check('Ctrl+K: result says it is shared and by whom', byTitle.some(r => r.id === 'alice-direct' && /shared by alice/.test(r.text)), JSON.stringify(byTitle))
  // innerText includes text cut off by an ellipsis, so visibility is measured separately.
  const marker = await page.evaluate(() => {
    const el = document.querySelector('[data-search-result="alice-direct"] [data-search-shared]')
    const meta = el?.closest('.r-meta')
    return el && meta ? { right: el.getBoundingClientRect().right, limit: meta.getBoundingClientRect().right } : null
  })
  check('Ctrl+K: "shared by" is visible, not cut off', marker && marker.right <= marker.limit + 0.5, JSON.stringify(marker))
  const titleShown = await page.evaluate(() => { const t = document.querySelector('[data-search-result="alice-direct"] .r-title'); return t && t.scrollWidth <= t.clientWidth })
  check('Ctrl+K: the result title is not truncated', titleShown)
  await page.screenshot({ path: `${SHOTS}/04-search-title.png` })
  const byRepoQuery = await search('widgets')
  check('Ctrl+K: finds a shared session by repository', byRepoQuery.some(r => r.id === 'alice-direct'), JSON.stringify(byRepoQuery))
  const byOwner = await search('alice')
  check('Ctrl+K: finds sessions by the person who shared them', byOwner.some(r => r.id === 'alice-direct') && byOwner.some(r => r.id === 'alice-project') && !byOwner.some(r => r.id === 'alice-private'), JSON.stringify(byOwner))
  const byProjectQuery = await search('Platform')
  check('Ctrl+K: finds a project-shared session by project name', byProjectQuery.some(r => r.id === 'alice-project'), JSON.stringify(byProjectQuery))
  await page.screenshot({ path: `${SHOTS}/05-search-owner.png` })
  const choose = byTitle.length ? await search('Release') : []
  if (choose.length) {
    await page.keyboard.press('Enter')
    await page.waitForURL(/\/s\/alice-direct/, { timeout: 10000 }).catch(() => {})
  }
  check('Ctrl+K: Enter opens the shared session', /\/s\/alice-direct/.test(page.url()), page.url())
  await page.keyboard.press('Escape')

  // 6. Revocation is live as well.
  await asAlice('DELETE', '/api/ee/sessions/alice-direct/shares/users/bob')
  await asAlice('DELETE', `/api/ee/projects/${PROJECT}/shares/user/bob`)
  await page.click('.nav-item:has-text("Home")')
  const t3 = await waitFor(page, () => !document.querySelector('[data-session-row="alice-direct"]') && !document.querySelector('[data-session-row="alice-project"]'))
  check('sidebar: revoked shares disappear without reload', t3 >= 0, t3 >= 0 ? `${t3} ms` : 'still shown after 15 s')

  check('no uncaught page errors', errors.length === 0, errors.join(' | '))
  const failed = results.filter(r => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  await browser.close().catch(() => {})
  process.exit(failed.length ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })

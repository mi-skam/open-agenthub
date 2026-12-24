// #754 in Chromium against the real backend in OIDC mode (groups from userinfo): alice shares a
// session with "ops", an identity-provider group she is not in; bob, a member, gets exactly the
// chosen role, dave (no group) nothing. Group search answers the owner only, with names only.
// PHASE=all (default backend) | member (Ee:Groups:ShareVisibility=member) | before (main, screenshots
// only). Each phase wants a fresh database. See README.md.
//   PHASE=all CDP=<endpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=<pem> \
//   PSQL=<psql> PROOF_DB=<conn> OUT=<screenshot dir> PW_MODULE=<playwright-core> node browser.cjs
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const phase = process.env.PHASE || 'all'
const ui = process.env.UI
const relay = process.env.RELAY || ui
const out = process.env.OUT || __dirname
let passed = 0
const check = (value, label) => { assert.ok(value, label); console.log('PASS', ++passed, label) }
const psqlConn = (process.env.PROOF_DB || '').replace(/;/g, ' ').replace('Host=', 'host=').replace('Port=', 'port=')
  .replace('Username=', 'user=').replace('Database=', 'dbname=')
const sql = query => execFileSync(process.env.PSQL || 'psql', [psqlConn, '-tAc', query], { encoding: 'utf8' }).trim()

async function mint(user) { return (await fetch(`${relay}/__identity/mint?user=${user}`)).json() }
async function api(user, method, path, body) {
  const tokens = await mint(user)
  const res = await fetch(`${relay}/api${path}`, { method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json' } })
  const text = await res.text()
  try { return { status: res.status, body: JSON.parse(text) } } catch { return { status: res.status, body: text } }
}
const shared = async user => (await api(user, 'GET', '/sessions/shared')).body ?? []
const opens = async (user, id) => (await api(user, 'GET', `/sessions/${id}/models`)).status !== 404
const search = async (user, id, query = '') => api(user, 'GET', `/ee/sessions/${id}/shares/groups?query=${encodeURIComponent(query)}`)

;(async () => {
  // --- Seed: licence, every user signed in once (their IdP groups sync), sessions, AgentHub "finance".
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = b64({ alg: 'ES256', typ: 'JWT' })
  const claims = b64({ lid: crypto.randomUUID(), org: 'Foreign group share proof', email: 'proof@example.com', seats: 10,
    plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() })
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`),
    { key: fs.readFileSync(process.env.LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  check((await api('root', 'POST', '/admin/license', { token: `${head}.${claims}.${sig}` })).status === 200, 'test licence active')
  for (const user of ['alice', 'bob', 'carol', 'dave', 'erin']) await api(user, 'GET', '/admin/access')
  for (const [id, owner, title] of [['f754-review', 'alice', 'Release review'], ['f754-notes', 'alice', 'Release notes'],
    ['f754-bob', 'bob', 'Ops runbook'], ['f754-root', 'root', 'Admin audit']])
    sql(`INSERT INTO sessions (id, owner, title, mode, claude_session_id, agent_session_id, callback_token, created_at)
         VALUES ('${id}', '${owner}', '${title}', 'Interactive', 'c-${id}', 'c-${id}', 'cb-${id}', now())`)
  check((await api('root', 'POST', '/ee/admin/groups', { name: 'finance' })).status < 300, 'root created the AgentHub group "finance"')
  check((await api('root', 'PUT', `/ee/admin/groups/${encodeURIComponent('agenthub:finance')}/members/carol`)).status < 300, 'carol added to "finance · AgentHub"')
  const membership = user => sql(`SELECT coalesce(string_agg(group_name, ',' ORDER BY group_name), '') FROM group_memberships WHERE owner = '${user}'`)
  check(membership('alice') === 'release' && membership('bob') === 'ops' && membership('dave') === '',
    `alice is in "${membership('alice')}" only, bob in "${membership('bob')}", dave in none`)

  const browser = await chromium.connectOverCDP(process.env.CDP)
  const page = browser.contexts()[0].pages()[0]
  const cdp = await page.context().newCDPSession(page)
  const errors = []; page.on('pageerror', e => errors.push(String(e)))
  await page.route(ui + '/**', async route => {
    const request = route.request()
    const response = await fetch(request.url().replace(ui, relay), {
      method: request.method(), headers: request.headers(), body: request.postDataBuffer() || undefined, redirect: 'manual' })
    const headers = Object.fromEntries(response.headers)
    delete headers['content-encoding']; delete headers['content-length']
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })
  async function viewport(width, theme) {
    const phone = width < 600
    await page.setViewportSize({ width, height: phone ? 844 : 1000 })
    // A phone is a touch device: pointer: coarse, which is what the 44 px rows key on.
    await cdp.send('Emulation.setTouchEmulationEnabled', phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
    currentTheme = theme
  }
  let currentTheme = 'dark'
  async function signIn(user) {
    await page.goto(ui + '/')
    // The theme is read before the first paint from localStorage (lib/theme.js).
    await page.evaluate(theme => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('agenthub.theme', theme) }, currentTheme)
    await page.goto(ui + '/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('link', { name: `Sign in as ${user}`, exact: true }).click()
    await page.waitForFunction(() => !location.pathname.startsWith('/auth/callback'))
    await page.locator('.side-sessions:visible, [data-navigation-toggle]:visible').first().waitFor()
  }
  const row = id => page.locator(`[data-session-row="${id}"]`)
  // On a phone the session list is a drawer behind the bar's ☰.
  async function showSidebar() {
    const toggle = page.locator('[data-navigation-toggle]')
    if (await toggle.isVisible() && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  }
  async function openShare(id) {
    await showSidebar()
    await row(id).hover()
    // Touch shows the action in the row; with a mouse it sits in the row's "More" menu.
    const direct = row(id).locator('button.act[aria-label="Share session"]')
    if (await page.locator('[data-navigation-toggle]').isVisible()) {
      // A touch row shows its actions once picked; picking opens the session, so reopen the drawer.
      await row(id).locator('[data-session-pick]').click()
      await page.waitForTimeout(500)
      await showSidebar()
      await direct.click()
    } else if (await direct.isVisible()) await direct.click()
    else {
      await row(id).getByRole('button', { name: 'More session actions' }).click()
      await row(id).locator('.menu-item[aria-label="Share session"]').click()
    }
  }
  const input = () => page.getByRole('combobox', { name: 'Recipient username, email or group' })
  const options = () => page.locator('[aria-label="Matching recipients"] [role=option]')
  const labels = async () => (await options().allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim())

  // Screenshots of the open picker at both widths and themes.
  async function pickerShots(tag, typed = '') {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      await viewport(width, theme)
      await signIn('alice')
      await openShare('f754-review')
      await input().focus()
      if (typed) await input().fill(typed)
      await page.waitForTimeout(800)
      await page.screenshot({ path: `${out}/754-${tag}-${width}-${theme}.png` })
    }
  }

  if (phase === 'before') {
    await pickerShots('before')
    await viewport(1440, 'dark'); await signIn('alice'); await openShare('f754-review'); await input().focus()
    await page.waitForTimeout(800)
    console.log('main offers:', (await labels()).join(' | '))
    check(!(await labels()).some(l => l.startsWith('ops')), 'before (main): the dialog offers no group alice is not in')
    process.exit(0)
  }

  if (phase === 'member') {
    // Ee:Groups:ShareVisibility=member: users keep their own groups; admins see every group.
    const own = await search('alice', 'f754-review')
    check(JSON.stringify(own.body) === '["release"]', `member: alice finds only her own group: ${JSON.stringify(own.body)}`)
    const refused = await api('alice', 'PUT', '/ee/sessions/f754-review/shares/groups', { group: 'ops', role: 'Viewer' })
    check(refused.status === 400 && !(await opens('bob', 'f754-review')), `member: sharing with "ops" is refused (${refused.status}) and bob gets nothing`)
    const admin = await search('root', 'f754-root')
    check(JSON.stringify(admin.body) === '["agenthub:finance","ops","release"]', `member: root (admin) still finds every group: ${JSON.stringify(admin.body)}`)
    check((await api('root', 'PUT', '/ee/sessions/f754-root/shares/groups', { group: 'ops', role: 'Viewer' })).status === 200 && await opens('bob', 'f754-root'),
      'member: root shares with "ops" and bob opens it')
    await viewport(1440, 'dark'); await signIn('alice'); await openShare('f754-review'); await input().focus()
    await page.waitForTimeout(800)
    check(JSON.stringify((await labels()).filter(l => l.endsWith('Group'))) === '["release · identity provider Group"]', `member: alice's dialog offers ${(await labels()).join(' | ')}`)
    await page.screenshot({ path: `${out}/754-member-1440-dark.png` })
    check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
    console.log(`\nall ${passed} checks passed`)
    process.exit(0)
  }

  // --- PHASE=all (the default) ---
  // 1. The search: owner only, names only, own group first, every existing group.
  const all = await search('alice', 'f754-review')
  check(JSON.stringify(all.body) === '["release","agenthub:finance","ops"]', `alice finds every group, her own first: ${JSON.stringify(all.body)}`)
  check(all.body.every(g => typeof g === 'string'), 'names only: no member counts or member lists in the answer')
  check((await search('alice', 'f754-review', 'op')).body.join() === 'ops', 'filtered by name as she types ("op" → ops)')
  check((await search('dave', 'f754-review')).status === 404, 'dave cannot search groups on a session he does not own (404)')
  check((await search('bob', 'f754-review', 'release')).status === 404, 'bob neither, even for a group name')
  sql(`INSERT INTO group_roles (group_name, role) VALUES ('ghost', 'user') ON CONFLICT DO NOTHING`)
  check(!(await search('alice', 'f754-review', 'ghost')).body.length, 'a name only mapped to a role is not offered (nobody is in it)')
  const typo = await api('alice', 'PUT', '/ee/sessions/f754-review/shares/groups', { group: 'opz', role: 'Viewer' })
  check(typo.status === 400, `a group that does not exist is refused (${typo.status} ${JSON.stringify(typo.body)})`)
  const foreignOwner = await api('dave', 'PUT', '/ee/sessions/f754-review/shares/groups', { group: 'ops', role: 'Viewer' })
  check(foreignOwner.status === 404, 'only the owner can share (dave: 404)')

  await pickerShots('after')
  await pickerShots('after-typed', 'op')

  // 2. In Chromium: alice shares "Release review" with "ops", which she is not in, as Viewer.
  await viewport(1440, 'dark')
  await signIn('alice')
  await openShare('f754-review')
  await input().focus()
  await options().first().waitFor()
  const offered = await labels()
  check(offered[0] === 'release · identity provider Group' && offered.includes('finance · AgentHub Group') && offered.includes('ops · identity provider Group'),
    `the picker offers every group, alice's own first: ${offered.join(' | ')}`)
  await input().fill('op')
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Matching recipients"] [role=option]')].some(o => o.textContent.includes('ops · identity provider')))
  // Both lookups (people, groups) settle before the keyboard walk; a late answer resets the highlight.
  await page.getByText('Checking recipient…').waitFor({ state: 'detached' }).catch(() => {})
  await page.waitForTimeout(800)
  // Keyboard: ArrowDown to the group, Enter picks it.
  const opsIndex = (await labels()).indexOf('ops · identity provider Group')
  for (let i = 0; i <= opsIndex; i++) await input().press('ArrowDown')
  await input().press('Enter')
  check((await page.locator('[data-recipient-chosen]').innerText()).includes('Selected group ops · identity provider'), 'picked "ops · identity provider" by keyboard')
  await page.locator('[data-person-role]').selectOption('Viewer')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('[data-share-group="ops"]').waitFor()
  check(sql(`SELECT group_name || ':' || role FROM session_group_shares WHERE session_id = 'f754-review'`) === 'ops:Viewer', 'stored: ops as Viewer')
  await page.screenshot({ path: `${out}/754-owner-grant-1440-dark.png` })
  check(membership('alice') === 'release', 'sharing conferred no membership: alice is still in "release" only')

  // 3. bob, a member of "ops", gets exactly Viewer; erin too; dave and carol get nothing.
  const bobView = (await shared('bob')).find(s => s.id === 'f754-review')
  check(bobView && bobView.accessRole === 'Viewer' && bobView.sharedViaGroup === 'ops' && !bobView.canWrite,
    `bob sees "Release review" via group ops as ${bobView?.accessRole}, canWrite=${bobView?.canWrite}`)
  const modelSwitch = await api('bob', 'POST', '/sessions/f754-review/model', { model: 'sonnet' })
  check(modelSwitch.status === 403, `a Collaborator-only action is refused to bob (${modelSwitch.status} ${JSON.stringify(modelSwitch.body)})`)
  check(await opens('erin', 'f754-review'), 'erin, also in "ops", opens it')
  check(!(await opens('dave', 'f754-review')) && !(await opens('carol', 'f754-review')), 'dave (no group) and carol ("finance") get nothing')
  check(!(await opens('alice', 'f754-bob')), 'alice gains nothing on the group\'s side (bob\'s own session stays closed to her)')
  await signIn('bob')
  await row('f754-review').waitFor()
  check((await row('f754-review').innerText()).replace(/\s+/g, ' ').includes('via group ops · identity provider'), 'bob\'s "Shared with me" shows it via group ops · identity provider')
  await page.screenshot({ path: `${out}/754-recipient-bob-1440-dark.png` })
  await viewport(390, 'light'); await signIn('bob'); await showSidebar()
  await row('f754-review').waitFor()
  await page.screenshot({ path: `${out}/754-recipient-bob-390-light.png` })

  // 4. Collaborator for the AgentHub group: carol gets exactly that.
  check((await api('alice', 'PUT', '/ee/sessions/f754-notes/shares/groups', { group: 'agenthub:finance', role: 'Collaborator' })).status === 200,
    'alice shares "Release notes" with "finance · AgentHub" (not hers) as Collaborator')
  const carolView = (await shared('carol')).find(s => s.id === 'f754-notes')
  check(carolView?.accessRole === 'Collaborator' && !(await opens('bob', 'f754-notes')), `carol gets ${carolView?.accessRole}; bob (IdP "ops") nothing`)

  // 5. Touch rows: 44 px on a coarse pointer, compact with a mouse.
  for (const [width, min, max] of [[390, 44, 999], [1440, 0, 43.9]]) {
    await viewport(width, 'dark'); await signIn('alice'); await openShare('f754-review'); await input().focus()
    await options().first().waitFor()
    const heights = await options().evaluateAll(list => list.map(o => o.getBoundingClientRect().height))
    check(heights.every(h => h >= min && h <= max), `option rows at ${width} px (${width < 600 ? 'touch' : 'mouse'}): ${heights.map(h => h.toFixed(1)).join(', ')} px`)
    // The list spans the whole recipient row (field, role, Add), stays on screen, and cuts no text.
    const fit = await page.evaluate(() => {
      const list = document.querySelector('[aria-label="Matching recipients"]').getBoundingClientRect()
      const row = document.querySelector('.add-row').getBoundingClientRect()
      const cut = [...document.querySelectorAll('[aria-label="Matching recipients"] [role=option] span')]
        .filter(span => span.scrollWidth > span.clientWidth + 1).map(span => span.textContent)
      return { list: [list.left, list.right], row: [row.left, row.right], cut, vw: innerWidth }
    })
    check(Math.abs(fit.list[0] - fit.row[0]) < 2 && Math.abs(fit.list[1] - fit.row[1]) < 2 && fit.list[1] <= fit.vw,
      `at ${width} px the list spans the recipient row (${fit.list.map(Math.round).join('–')} vs row ${fit.row.map(Math.round).join('–')})`)
    check(fit.cut.length === 0, `no suggestion text is cut at ${width} px${fit.cut.length ? ': ' + fit.cut.join(', ') : ''}`)
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
  console.log(`\nall ${passed} checks passed`)
  process.exit(0)
})().catch(async error => {
  console.error('FAIL', error)
  try { const page = (await chromium.connectOverCDP(process.env.CDP)).contexts()[0].pages()[0]; console.error('at', page.url()); await page.screenshot({ path: `${out}/754-failure.png` }) } catch { }
  process.exit(1)
})

// #753 in Chromium against the real backend in OIDC mode: in Admin → Usage limits & groups, Add
// member of an AgentHub group is a type-ahead over signed-in users by name, username or email,
// keyboard selectable, with existing members shown but not pickable; only admins get suggestions.
// PHASE=after (this branch) | before (main, screenshots only). Fresh database per phase. See README.md.
//   PHASE=after CDP=<endpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=<pem> \
//   PSQL=<psql> PROOF_DB=<conn> OUT=<screenshot dir> PW_MODULE=<playwright-core> node browser.cjs
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const phase = process.env.PHASE || 'after'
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
const key = encodeURIComponent('agenthub:reviewers')
const candidates = (user, query, group = key) => api(user, 'GET', `/ee/admin/groups/${group}/candidates?query=${encodeURIComponent(query)}`)

;(async () => {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = b64({ alg: 'ES256', typ: 'JWT' })
  const claims = b64({ lid: crypto.randomUUID(), org: 'Group member picker proof', email: 'proof@example.com', seats: 10,
    plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() })
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`),
    { key: fs.readFileSync(process.env.LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  check((await api('root', 'POST', '/admin/license', { token: `${head}.${claims}.${sig}` })).status === 200, 'test licence active')
  for (const user of ['alice', 'bob', 'carol', 'dave', 'erin']) await api(user, 'GET', '/admin/access')
  check((await api('root', 'POST', '/ee/admin/groups', { name: 'reviewers' })).status < 300, 'root created the AgentHub group "reviewers"')
  check((await api('root', 'PUT', `/ee/admin/groups/${key}/members/alice`)).status < 300, 'alice is a member already')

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
  let currentTheme = 'dark'
  async function viewport(width, theme) {
    const phone = width < 600
    await page.setViewportSize({ width, height: phone ? 844 : 1000 })
    // A phone is a touch device: pointer: coarse, which is what the 44 px rows key on.
    await cdp.send('Emulation.setTouchEmulationEnabled', phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
    currentTheme = theme
  }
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
  async function openPanel() {
    await page.goto(ui + '/settings/limits')
    await page.locator('[data-group-members-toggle="agenthub:reviewers"]').click()
    const panel = page.locator('[data-group-members="agenthub:reviewers"]')
    await panel.locator('[data-group-member="alice"]').waitFor()
    return panel
  }
  const input = () => page.locator('[data-new-member]')
  const options = () => page.locator('[aria-label="Users who have signed in"] [role=option]')
  const labels = async () => (await options().allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim())

  async function shots(tag, typed) {
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      await viewport(width, theme)
      await signIn('root')
      await openPanel()
      await input().scrollIntoViewIfNeeded()
      await input().focus()
      if (typed) await input().fill(typed)
      await page.waitForTimeout(800)
      await page.locator('[aria-label="Users who have signed in"]').scrollIntoViewIfNeeded().catch(() => {})
      await page.screenshot({ path: `${out}/753-${tag}-${width}-${theme}.png` })
    }
  }

  if (phase === 'before') {
    await shots('before', '')
    check(await page.locator('[data-new-member][role=combobox]').count() === 0, 'before (main): Add member is a plain text field')
    process.exit(0)
  }

  // --- 1. The API: admins only, AgentHub groups only, substring of name/username/email, members marked.
  check((await candidates('alice', 'jo')).status === 403, 'a non-admin (alice) gets 403')
  check((await candidates('root', 'jo', 'ops')).status === 404, 'an identity-provider group gets 404 (members come from the provider)')
  const jones = (await candidates('root', 'JONES')).body
  check(JSON.stringify(jones.map(c => c.owner).sort()) === '["bob","dave"]', `"JONES" matches display names anywhere: ${jones.map(c => `${c.displayName} (${c.owner})`).join(', ')}`)
  check((await candidates('root', 'r.jones@')).body.map(c => c.owner).join() === 'bob', '"r.jones@" matches bob by email')
  const alice = (await candidates('root', 'smith')).body
  check(alice.length === 1 && alice[0].owner === 'alice' && alice[0].member === true, 'alice is returned marked as a member')
  check((await candidates('root', '%')).body.length === 0, 'a LIKE wildcard matches literally (nobody)')

  await shots('after', '')
  await shots('after-typed', 'jones')

  // --- 2. Chromium, keyboard: type, ArrowDown, Enter picks, Enter adds.
  await viewport(1440, 'dark')
  await signIn('root')
  const panel = await openPanel()
  await input().focus()
  await options().first().waitFor()
  const all = await labels()
  const memberRow = options().filter({ hasText: 'already a member' })
  check(await memberRow.count() === 1 && (await memberRow.getAttribute('aria-disabled')) === 'true' && (await memberRow.innerText()).includes('Alice Smith'),
    `suggestions on focus, the member marked and disabled: ${all.join(' | ')}`)
  await memberRow.click({ force: true }) // Playwright refuses aria-disabled elements; a person's click does not.
  check(!(await input().getAttribute('data-recipient-selected')), 'a click on the existing member picks nothing')
  await input().fill('jones')
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Users who have signed in"] [role=option]').length === 2)
  const typed = await labels()
  check(typed[0].startsWith('Robert Jones') || typed[0].startsWith('David Jonesson'), `"jones" narrows to: ${typed.join(' | ')}`)
  const bobIndex = typed.findIndex(t => t.startsWith('Robert Jones'))
  for (let i = 0; i <= bobIndex; i++) await input().press('ArrowDown')
  await input().press('Enter')
  check((await input().getAttribute('data-recipient-selected')) === 'bob' && (await input().inputValue()).includes('Robert Jones'), 'Enter picks Robert Jones (bob)')
  await input().press('Enter')
  await panel.locator('[data-group-member="bob"]').waitFor()
  check(sql(`SELECT string_agg(owner, ',' ORDER BY owner) FROM managed_group_members WHERE group_name = 'agenthub:reviewers'`) === 'alice,bob',
    'the second Enter added bob; stored members: alice, bob')
  await input().focus(); await page.waitForTimeout(600)
  check((await options().filter({ hasText: 'Robert Jones' }).getAttribute('aria-disabled')) === 'true', 'bob is now listed as a member')
  await page.screenshot({ path: `${out}/753-added-1440-dark.png` })

  // --- 3. A non-admin never reaches the panel's data.
  check((await api('alice', 'GET', `/ee/admin/groups/${key}/members`)).status === 403, 'alice cannot read the members either (403)')

  // --- 4. Touch rows: 44 px on a coarse pointer, compact with a mouse.
  for (const [width, min, max] of [[390, 44, 999], [1440, 0, 43.9]]) {
    await viewport(width, 'dark'); await signIn('root'); await openPanel(); await input().focus()
    await options().first().waitFor()
    const heights = await options().evaluateAll(list => list.map(o => o.getBoundingClientRect().height))
    check(heights.every(h => h >= min && h <= max), `option rows at ${width} px (${width < 600 ? 'touch' : 'mouse'}): ${heights.map(h => h.toFixed(1)).join(', ')} px`)
    const sameLine = await page.evaluate(() => {
      const field = document.querySelector('[data-new-member]').getBoundingClientRect()
      const add = document.querySelector('[data-add-member]').getBoundingClientRect()
      return Math.abs((field.top + field.bottom) / 2 - (add.top + add.bottom) / 2) < 2
    })
    check(sameLine, `at ${width} px Add member sits next to the field, so the list opens right under it`)
    const controls = await Promise.all(['[data-new-member]', '[data-add-member]', '[data-remove-member="alice"]']
      .map(async selector => (await page.locator(selector).boundingBox()).height))
    if (width < 600) check(controls.every(h => h >= 44), `touch targets at ${width} px: field, Add member, Remove ${controls.map(h => h.toFixed(0)).join('/')} px`)
    // The list spans the field's row and stays inside the members panel; names are never cut.
    const fit = await page.evaluate(() => {
      const list = document.querySelector('[aria-label="Users who have signed in"]').getBoundingClientRect()
      const panel = document.querySelector('[data-group-members="agenthub:reviewers"]').getBoundingClientRect()
      const cut = [...document.querySelectorAll('[aria-label="Users who have signed in"] [role=option] .label')]
        .filter(span => span.scrollWidth > span.clientWidth + 1).map(span => span.textContent)
      return { list: [list.left, list.right], panel: [panel.left, panel.right], cut, vw: innerWidth }
    })
    check(fit.list[0] >= fit.panel[0] && fit.list[1] <= fit.panel[1] && fit.list[1] <= fit.vw,
      `at ${width} px the list stays inside the members panel (${fit.list.map(Math.round).join('–')} within ${fit.panel.map(Math.round).join('–')})`)
    check(fit.cut.length === 0, `no name is cut at ${width} px${fit.cut.length ? ': ' + fit.cut.join(', ') : ''}`)
  }

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
  console.log(`\nall ${passed} checks passed`)
  process.exit(0)
})().catch(async error => {
  console.error('FAIL', error)
  try { const page = (await chromium.connectOverCDP(process.env.CDP)).contexts()[0].pages()[0]; console.error('at', page.url()); await page.screenshot({ path: `${out}/753-failure.png` }) } catch { }
  process.exit(1)
})

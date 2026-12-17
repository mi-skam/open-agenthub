// #630 in Chromium against the real backend in OIDC mode (groups from userinfo): alice shares a
// session with "ops · AgentHub" in the share dialog; two members see it in "Shared with me", one
// of them live and with exactly one desktop alert; dave, in the identity provider's "ops" only,
// gets nothing. Then membership changes, an IdP group refresh, a provider outage past MaxStale,
// deleting the group and removing a share each take the access away. See README.md.
//   CDP=<endpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=<pem> PSQL=<psql> \
//   PROOF_DB=<conn> OUT=<screenshot dir> PW_MODULE=<playwright-core> node browser.cjs
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const ui = process.env.UI
const relay = process.env.RELAY || ui
const out = process.env.OUT || __dirname
let passed = 0
const check = (value, label) => { assert.ok(value, label); console.log('PASS', ++passed, label) }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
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
const control = body => fetch(`${relay}/__identity/control`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
const sharedWith = async user => ((await api(user, 'GET', '/sessions/shared')).body ?? []).map(s => s.id).sort()
// A per-session check through ISessionAccessService, separate from the list query.
const opens = async (user, id) => (await api(user, 'GET', `/sessions/${id}/models`)).status !== 404
async function until(probe, label, seconds = 60) {
  for (let i = 0; i < seconds * 2; i++) { if (await probe()) return true; await sleep(500) }
  throw new Error(`timed out: ${label}`)
}

;(async () => {
  // --- Seed: licence, every user signed in once, alice's three sessions, the AgentHub group "ops".
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = b64({ alg: 'ES256', typ: 'JWT' })
  const claims = b64({ lid: crypto.randomUUID(), org: 'Group share proof', email: 'proof@example.com', seats: 10,
    plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() })
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`),
    { key: fs.readFileSync(process.env.LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  check((await api('root', 'POST', '/admin/license', { token: `${head}.${claims}.${sig}` })).status === 200, 'test licence active')
  for (const user of ['alice', 'bob', 'carol', 'dave', 'erin']) await api(user, 'GET', '/admin/access')
  for (const [id, title] of [['g630-ops', 'Ops review'], ['g630-hot', 'Hotfix'], ['g630-rel', 'Release notes']])
    sql(`INSERT INTO sessions (id, owner, title, mode, claude_session_id, agent_session_id, callback_token, created_at)
         VALUES ('${id}', 'alice', '${title}', 'Interactive', 'c-${id}', 'c-${id}', 'cb-${id}', now())`)
  check((await api('root', 'POST', '/ee/admin/groups', { name: 'ops' })).status < 300, 'root created the AgentHub group "ops"')
  for (const user of ['alice', 'bob', 'carol'])
    check((await api('root', 'PUT', `/ee/admin/groups/${encodeURIComponent('agenthub:ops')}/members/${user}`)).status < 300, `${user} added to "ops · AgentHub"`)
  const membership = user => sql(`SELECT coalesce(string_agg(group_name, ',' ORDER BY group_name), '') FROM group_memberships WHERE owner = '${user}'`)
  check(membership('alice') === 'agenthub:ops,ops,release', `alice is in ${membership('alice')}`)
  check(membership('dave') === 'ops', 'dave is in the identity provider\'s "ops" only')

  const browser = await chromium.connectOverCDP(process.env.CDP)
  const page = browser.contexts()[0].pages()[0]
  await page.setViewportSize({ width: 1440, height: 1000 })
  const errors = []; page.on('pageerror', e => errors.push(String(e)))
  // Desktop alerts (#601) fire only for a hidden tab with permission; record them instead of
  // showing them, so the proof can count them.
  await page.addInitScript(() => {
    window.__alerts = []
    class RecordingNotification { constructor(title, options) { window.__alerts.push(options.body) } close() {} }
    RecordingNotification.permission = 'granted'
    RecordingNotification.requestPermission = async () => 'granted'
    window.Notification = RecordingNotification
    Object.defineProperty(document, 'hidden', { get: () => true })
    try { localStorage.setItem('desktopNotify', '1') } catch { }
  })
  // The visible browser is in another pod; forward its loopback origin so Chromium has the
  // secure context PKCE's WebCrypto needs. Requests and responses pass through unchanged.
  await page.route(ui + '/**', async route => {
    const request = route.request()
    const response = await fetch(request.url().replace(ui, relay), {
      method: request.method(), headers: request.headers(), body: request.postDataBuffer() || undefined, redirect: 'manual' })
    const headers = Object.fromEntries(response.headers)
    delete headers['content-encoding']; delete headers['content-length']
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })
  async function signIn(user) {
    await page.goto(ui + '/')
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
    await page.goto(ui + '/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('link', { name: `Sign in as ${user}`, exact: true }).click()
    await page.waitForFunction(() => !location.pathname.startsWith('/auth/callback'))
    await page.locator('[data-session-row], .side-sessions').first().waitFor()
  }
  const row = id => page.locator(`[data-session-row="${id}"]`)
  const shot = name => page.screenshot({ path: `${out}/630-${name}.png` })

  // --- 1. alice shares "Ops review" with "ops · AgentHub" in the share dialog.
  await signIn('alice')
  await row('g630-ops').hover()
  await row('g630-ops').getByTitle('Share session').click()
  const input = page.getByRole('combobox', { name: 'Recipient username, email or group' })
  await input.focus()
  const options = page.locator('[aria-label="Matching recipients"] [role=option]')
  await options.first().waitFor()
  const labels = (await options.allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim())
  check(labels.includes('ops · AgentHub Group') && labels.includes('ops · identity provider Group') && labels.includes('release · identity provider Group'),
    `the picker offers both kinds of group, labelled by source: ${labels.join(' | ')}`)
  await shot('picker')
  await options.filter({ hasText: 'ops · AgentHub' }).click()
  check((await page.locator('[data-recipient-chosen]').innerText()).includes('Selected group ops · AgentHub'), 'exactly that group is selected')
  await page.locator('[data-person-role]').selectOption('Viewer')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const grant = page.locator('[data-share-group="agenthub:ops"]')
  await grant.waitFor()
  check((await grant.innerText()).replace(/\s+/g, ' ').includes('ops · group · AgentHub'), 'the owner sees the group grant with its source')
  await shot('owner-grant')
  check(sql(`SELECT group_name || ':' || role FROM session_group_shares WHERE session_id = 'g630-ops'`) === 'agenthub:ops:Viewer',
    'stored under the AgentHub group\'s key, as Viewer')

  // --- 2. dave, in the IdP "ops" only, gets nothing; carol, a member, gets it.
  check((await sharedWith('dave')).length === 0 && !(await opens('dave', 'g630-ops')), 'dave (identity provider "ops") cannot see or open it')
  await signIn('dave')
  await page.waitForTimeout(1500)
  check(await row('g630-ops').count() === 0, 'dave\'s "Shared with me" in Chromium stays empty')
  await signIn('carol')
  await row('g630-ops').waitFor()
  check((await row('g630-ops').innerText()).replace(/\s+/g, ' ').includes('via group ops · AgentHub'), 'carol sees "Ops review" via group ops · AgentHub')
  check(await opens('carol', 'g630-ops'), 'and can open it (access check, not only the list)')
  await shot('member-carol')

  // --- 3. bob is signed in when alice shares "Hotfix": it appears live, alerting once.
  await signIn('bob')
  await row('g630-ops').waitFor()
  await page.waitForTimeout(6000)
  const before = await page.evaluate(() => window.__alerts.length)
  check(before === 0, 'shares that existed at page load do not alert')
  check((await api('alice', 'PUT', '/ee/sessions/g630-hot/shares/groups', { group: 'agenthub:ops', role: 'Collaborator' })).status === 200,
    'alice shares "Hotfix" with "ops · AgentHub" as Collaborator')
  await row('g630-hot').waitFor({ timeout: 15000 })
  check(true, '"Hotfix" appeared in bob\'s list without a reload')
  await page.waitForTimeout(11000)
  const alerts = await page.evaluate(() => window.__alerts)
  check(alerts.length === 1 && alerts[0] === 'alice shared session Hotfix with you.', `exactly one alert over three polls: ${JSON.stringify(alerts)}`)
  await shot('member-bob-live')

  // --- 4. Removing bob from the group closes both sessions on his next poll.
  await api('root', 'DELETE', `/ee/admin/groups/${encodeURIComponent('agenthub:ops')}/members/bob`)
  await row('g630-hot').waitFor({ state: 'detached', timeout: 15000 })
  check(await row('g630-ops').count() === 0 && !(await opens('bob', 'g630-hot')), 'removed from the group: both sessions gone for bob, live')
  check(await opens('carol', 'g630-hot'), 'carol, still a member, keeps access')

  // --- 5. An identity-provider group share follows the provider: refresh, outage, MaxStale.
  check((await api('alice', 'PUT', '/ee/sessions/g630-rel/shares/groups', { group: 'release', role: 'Viewer' })).status === 200,
    'alice shares "Release notes" with "release · identity provider"')
  check(await opens('erin', 'g630-rel'), 'erin (IdP "release") opens it')
  check(!(await opens('carol', 'g630-rel')), 'carol (not in IdP "release") does not')
  await control({ user: 'erin', groups: [] })
  check(await opens('erin', 'g630-rel'), 'the provider dropped erin, but before the next refresh the last sync stands')
  await until(async () => !(await opens('erin', 'g630-rel')), 'erin closed after refresh', 30)
  check(true, 'after the next group refresh (10 s) erin is out')
  await control({ user: 'erin', groups: ['release'] })
  await until(() => opens('erin', 'g630-rel'), 'erin back after refresh', 30)
  check(true, 'added back at the provider: in again after the next refresh')
  await control({ mode: 'down' })
  const outage = Date.now()
  check(await opens('erin', 'g630-rel'), 'provider down: the last groups stay in force for now')
  await until(async () => !(await opens('erin', 'g630-rel')), 'erin closed after MaxStale', 90)
  check(Date.now() - outage >= 15000, `fail closed once the last sync is older than MaxStale (after ${Math.round((Date.now() - outage) / 1000)} s)`)
  await control({ mode: 'ok' })
  await until(() => opens('erin', 'g630-rel'), 'erin back with the provider', 30)
  check(true, 'access returns with the provider')

  // --- 6. Deleting the AgentHub group revokes its shares; a new "ops" starts with nothing.
  check((await api('root', 'DELETE', `/ee/admin/groups/${encodeURIComponent('agenthub:ops')}`)).status < 300, 'root deletes "ops · AgentHub"')
  check(!(await opens('carol', 'g630-ops')) && (await sharedWith('carol')).length === 0, 'carol lost both sessions')
  check(sql(`SELECT count(*) FROM session_group_shares WHERE group_name = 'agenthub:ops'`) === '0', 'no group share row is left')
  await api('root', 'POST', '/ee/admin/groups', { name: 'ops' })
  await api('root', 'PUT', `/ee/admin/groups/${encodeURIComponent('agenthub:ops')}/members/bob`)
  check(!(await opens('bob', 'g630-ops')), 'a group created again under the name inherits nothing')

  // --- 7. The owner removes the IdP group share in the dialog.
  await signIn('alice')
  await row('g630-rel').hover()
  await row('g630-rel').getByTitle('Share session').click()
  const release = page.locator('[data-share-group="release"]')
  await release.waitFor()
  check((await release.innerText()).replace(/\s+/g, ' ').includes('release · group · identity provider'), 'the owner sees the IdP group grant')
  await page.locator('[data-share-group-role="release"]').selectOption('Remove')
  await release.waitFor({ state: 'detached' })
  check(!(await opens('erin', 'g630-rel')), 'removed in the dialog: erin is out at once')
  await shot('owner-removed')

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
  console.log(`\nall ${passed} checks passed`)
  process.exit(0)
})().catch(async error => {
  console.error('FAIL', error)
  try { const page = (await chromium.connectOverCDP(process.env.CDP)).contexts()[0].pages()[0]; console.error('at', page.url()); await page.screenshot({ path: `${out}/630-failure.png` }) } catch { }
  process.exit(1)
})

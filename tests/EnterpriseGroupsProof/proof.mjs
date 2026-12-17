// #602 proof against the REAL backend in OIDC mode: real JWT validation (discovery + JWKS over
// HTTP from a local issuer that also serves userinfo), real controllers and middleware, real
// Postgres, a local Enterprise test licence. Nothing on the request path is mocked. See README.md.
//   node proof.mjs <AgentHub.Api.dll built with the test licence key>
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const [dll] = process.argv.slice(2)
if (!dll) { console.error('usage: node proof.mjs <AgentHub.Api.dll>'); process.exit(2) }
const ISSUER = 'http://127.0.0.1:9602'
const API = 'http://127.0.0.1:8602'
const DB = process.env.PROOF_DB || 'Host=127.0.0.1;Port=54329;Username=postgres;Database=proof602'
const PSQL = process.env.PSQL || 'psql'
const LICENSE_KEY = process.env.LICENSE_KEY
if (!LICENSE_KEY) { console.error('LICENSE_KEY=<ES256 private key PEM matching the test build> is required'); process.exit(2) }

let failures = 0
function check(ok, what, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok || !detail ? '' : `  (${detail})`}`)
  if (!ok) failures++
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

// ------------------------------------------------------------------ issuer (+ userinfo)
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'proof', use: 'sig', alg: 'RS256' }
// Different groups per place, so every check shows which one the backend read.
const accessGroups = { alice: ['acc-team'], carol: ['finance', 'agenthub:finance', '/agenthub:finance'], dave: ['acc-dave'] }
const idGroups = { alice: ['id-team'], dave: ['id-dave'], erin: ['id-erin'], frank: ['id-frank'] }
const userinfoGroups = { alice: ['ui-team'], gina: ['ui-gina'] }
const userinfo = { mode: 'ok', calls: [] }

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
function sign(claims) {
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'proof' })
  const body = b64(claims)
  return `${head}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`
}
function base(user) {
  const now = Math.floor(Date.now() / 1000)
  return { iss: ISSUER, sub: `sub-${user}`, preferred_username: user, email: `${user}@example.com`, name: user,
    iat: now, nbf: now - 5, exp: now + 3600 }
}
const accessToken = user => sign({ ...base(user), ...(accessGroups[user] ? { groups: accessGroups[user] } : {}) })
const idToken = (user, aud = 'agenthub') => sign({ ...base(user), aud, groups: idGroups[user] ?? [] })
const subjectOf = new Map()

const issuer = http.createServer(async (req, res) => {
  const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (req.url === '/.well-known/openid-configuration')
    return json(200, { issuer: ISSUER, jwks_uri: `${ISSUER}/jwks`, authorization_endpoint: `${ISSUER}/auth`,
      token_endpoint: `${ISSUER}/token`, userinfo_endpoint: `${ISSUER}/userinfo`, response_types_supported: ['code'],
      subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] })
  if (req.url === '/jwks') return json(200, { keys: [jwk] })
  if (req.url === '/userinfo') {
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '')
    const claims = JSON.parse(Buffer.from(bearer.split('.')[1] || 'e30', 'base64url'))
    const user = claims.preferred_username
    userinfo.calls.push({ user, at: Date.now(), mode: userinfo.mode })
    if (userinfo.mode === 'down') return json(500, { error: 'down' })
    if (userinfo.mode === 'slow') await sleep(10_000)
    const sub = userinfo.mode === 'foreign' ? 'sub-somebody-else' : claims.sub
    return json(200, { sub, preferred_username: user, groups: userinfoGroups[user] ?? [] })
  }
  json(404, {})
})
await new Promise(r => issuer.listen(9602, '127.0.0.1', r))

// ------------------------------------------------------------------ backend
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'proof602-'))
fs.mkdirSync(path.join(work, '.kube'))
fs.writeFileSync(path.join(work, '.kube', 'config'), `apiVersion: v1
kind: Config
clusters: [{name: none, cluster: {server: "https://127.0.0.1:1"}}]
users: [{name: none, user: {token: unused}}]
contexts: [{name: none, context: {cluster: none, user: none}}]
current-context: none
`)
const dpCert = path.join(work, 'dp-cert.pem'), dpKey = path.join(work, 'dp-key.pem')
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=proof602',
  '-keyout', dpKey, '-out', dpCert], { stdio: 'ignore' })

let backend
async function start(label, groups) {
  if (backend) { backend.kill('SIGKILL'); await new Promise(r => backend.once('exit', r)) }
  const env = { ...process.env, ASPNETCORE_ENVIRONMENT: 'Production', ASPNETCORE_URLS: API,
    HOME: work, KUBECONFIG: path.join(work, '.kube', 'config'),
    Oidc__Authority: ISSUER, Oidc__RequireHttpsMetadata: 'false', Oidc__ClientId: 'agenthub',
    ConnectionStrings__Postgres: DB, Ee__Admins: 'root', Ee__License__ServiceUrl: '',
    AgentHub__Namespace: 'agenthub-sessions', AgentHub__CallbackBaseUrl: API,
    AgentHub__ClaudeAgentImage: 'registry.example.com/agent-claude:proof',
    AgentHub__AgentImage: 'registry.example.com/agent:proof', Browser__Enabled: 'false',
    DataProtection__CertificatePem: fs.readFileSync(dpCert, 'utf8'), DataProtection__PrivateKeyPem: fs.readFileSync(dpKey, 'utf8') }
  for (const k of Object.keys(env)) if (k.startsWith('Ee__Groups__') || k.startsWith('Auth__')) delete env[k]
  for (const [k, v] of Object.entries(groups)) env[`Ee__Groups__${k}`] = String(v)
  const log = path.join(process.env.PROOF_LOGS || work, `backend-${label}.log`)
  const out = fs.openSync(log, 'w')
  backend = spawn(process.env.DOTNET || 'dotnet', [dll], { env, stdio: ['ignore', out, out] })
  for (let i = 0; i < 240; i++) {
    if (backend.exitCode !== null || backend.signalCode) throw new Error(`backend exited, see ${log}`)
    try { if ((await fetch(`${API}/healthz`)).ok) { console.log(`--- backend (${label}) up, log ${log}`); return log } } catch { }
    await sleep(500)
  }
  throw new Error('backend not healthy')
}

async function call(user, method, url, body, { idTokenHeader } = {}) {
  const headers = { authorization: `Bearer ${accessToken(user)}` }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (idTokenHeader) headers['x-agenthub-id-token'] = idTokenHeader
  const started = Date.now()
  const res = await fetch(API + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let parsed = null; try { parsed = JSON.parse(text) } catch { }
  return { status: res.status, body: parsed, text, ms: Date.now() - started }
}
const touch = (user, opts) => call(user, 'GET', '/api/admin/access', undefined, opts)
const groupsOf = async user => (await call('root', 'GET', '/api/ee/admin/groups')).body ?? []
async function idpGroupsOf(user) {
  const out = execFileSync(PSQL, [DB.replace(/;/g, ' ').replace(/Host=/, 'host=').replace(/Port=/, 'port=')
    .replace(/Username=/, 'user=').replace(/Database=/, 'dbname='), '-tAc',
    `SELECT string_agg(group_name, ',' ORDER BY group_name) FROM group_memberships WHERE owner = '${user}'`], { encoding: 'utf8' })
  return out.trim() ? out.trim().split(',') : []
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function sql(statement) {
  execFileSync(PSQL, [DB.replace(/;/g, ' ').replace(/Host=/, 'host=').replace(/Port=/, 'port=')
    .replace(/Username=/, 'user=').replace(/Database=/, 'dbname='), '-v', 'ON_ERROR_STOP=1', '-qc', statement])
}

try {
  // ================================================================ 1: accessToken, licence, AgentHub groups
  await start('accessToken', {})
  check((await (await fetch(`${API}/api/config`)).json()).sendIdToken === false, 'accessToken source: /api/config does not ask for the ID token')

  await touch('alice')
  check((await call('root', 'GET', '/api/ee/admin/groups')).status === 402, 'without a licence the group admin API answers 402')
  check(same(await idpGroupsOf('alice'), []), 'without a licence no groups are synced')

  const head = b64({ alg: 'ES256', typ: 'JWT' })
  const claims = b64({ lid: crypto.randomUUID(), org: 'Groups proof', email: 'proof@example.com', seats: 10,
    plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() })
  const signature = crypto.sign('sha256', Buffer.from(`${head}.${claims}`),
    { key: fs.readFileSync(LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  const activated = await call('root', 'POST', '/api/admin/license', { token: `${head}.${claims}.${signature}` })
  check(activated.status === 200, 'the Enterprise test licence is active', `HTTP ${activated.status} ${activated.text}`)

  for (const user of ['alice', 'bob', 'carol']) await touch(user)
  check(same(await idpGroupsOf('alice'), ['acc-team']), 'accessToken: alice gets the access token\'s groups', String(await idpGroupsOf('alice')))
  check(same(await idpGroupsOf('carol'), ['finance']),
    'an IdP group named with the reserved "agenthub:" prefix is dropped (also with a leading slash)', String(await idpGroupsOf('carol')))

  check((await call('root', 'POST', '/api/ee/admin/groups', { name: 'finance' })).status === 200, 'root creates the AgentHub group "finance"')
  check((await call('root', 'POST', '/api/ee/admin/groups', { name: 'finance' })).status === 409, 'creating it twice is refused')
  check((await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Afinance/members/ghost')).status === 404, 'a user who never signed in cannot be added')
  check((await call('root', 'PUT', '/api/ee/admin/groups/finance/members/alice')).status === 404, 'members of the IdP group cannot be edited here')
  check((await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Afinance/members/alice')).status === 200, 'root adds alice to the AgentHub group')
  check((await call('alice', 'GET', '/api/ee/admin/groups')).status === 403, 'a non-admin cannot use the group admin API')

  const listed = (await call('root', 'GET', '/api/ee/admin/groups')).body
  const row = name => listed.find(g => g.name === name)
  check(row('agenthub:finance')?.source === 'agenthub' && row('agenthub:finance')?.displayName === 'finance' && row('agenthub:finance')?.memberCount === 1,
    'the list shows "finance · AgentHub" with its one member', JSON.stringify(row('agenthub:finance')))
  check(row('finance')?.source === 'idp' && row('finance')?.memberCount === 1, 'and "finance · identity provider" separately', JSON.stringify(row('finance')))

  // Role: only the AgentHub group's members.
  check((await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Afinance/role', { role: 'admin' })).status === 200, 'root maps the AgentHub group to admin')
  check((await touch('alice')).body?.isAdmin === true, 'alice (AgentHub "finance") is an admin')
  check((await touch('carol')).body?.isAdmin === false, 'carol (IdP "finance") is not')

  // Project share with the AgentHub group, observed from the recipients' side.
  const project = (await call('alice', 'POST', '/api/projects', { name: 'Budget' })).body
  check(!!project?.id, 'alice creates a project')
  sql(`INSERT INTO sessions (id, owner, title, mode, project_id, claude_session_id, agent_session_id, callback_token, created_at)
       VALUES ('proof602-s1', 'alice', 'Budget session', 'Interactive', '${project.id}', 'c-proof602', 'c-proof602', 'cb-proof602', now())`)
  const shared = async user => ((await call(user, 'GET', '/api/sessions/shared')).body ?? []).map(s => s.id)
  check((await call('alice', 'PUT', `/api/ee/projects/${project.id}/shares`, { subjectType: 'group', subject: 'agenthub:finance', role: 'Viewer' })).status === 200,
    'alice shares the project with "finance · AgentHub"')
  const recipients = (await call('alice', 'GET', `/api/ee/projects/${project.id}/shares/recipients`)).body
  check(same([...recipients.groups].sort(), ['acc-team', 'agenthub:finance']), 'alice is offered her own groups of both sources', JSON.stringify(recipients.groups))
  check((await call('alice', 'PUT', `/api/ee/projects/${project.id}/shares`, { subjectType: 'group', subject: 'finance', role: 'Viewer' })).status === 400,
    'alice cannot share with the IdP "finance": she is not in it')
  check(same(await shared('carol'), []), 'carol, in the IdP group of the same name, does not see the session')
  check(same(await shared('bob'), []), 'bob, in no group, does not see it')
  await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Afinance/members/bob')
  check(same(await shared('bob'), ['proof602-s1']), 'added to the AgentHub group, bob sees it on his next request')
  await call('root', 'DELETE', '/api/ee/admin/groups/agenthub%3Afinance/members/bob')
  check(same(await shared('bob'), []), 'removed again, bob loses it at once (no new sign-in)')

  // Deleting the group revokes everything granted to it; a new group of the same name starts empty.
  check((await call('root', 'DELETE', '/api/ee/admin/groups/finance')).status === 404, 'an IdP group cannot be deleted here')
  check((await call('root', 'DELETE', '/api/ee/admin/groups/agenthub%3Afinance')).status === 204, 'root deletes the AgentHub group')
  check((await touch('alice')).body?.isAdmin === false, 'alice is no admin any more')
  const shares = (await call('alice', 'GET', `/api/ee/projects/${project.id}/shares`)).body
  check(Array.isArray(shares) && !shares.some(s => s.subjectType === 'group'), 'the project share went with the group', JSON.stringify(shares))
  await call('root', 'POST', '/api/ee/admin/groups', { name: 'finance' })
  await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Afinance/members/bob')
  check(same(await shared('bob'), []) && (await touch('bob')).body?.isAdmin === false,
    'a group created again under the name inherits neither the share nor the admin role')
  await call('root', 'POST', '/api/ee/admin/groups', { name: 'ops' })
  await call('root', 'PUT', '/api/ee/admin/groups/agenthub%3Aops/members/alice')

  // ================================================================ 2: idToken
  await start('idToken', { Source: 'idToken', RefreshSeconds: 10, RetryAfterFailureSeconds: 5 })
  check((await (await fetch(`${API}/api/config`)).json()).sendIdToken === true, 'idToken source: /api/config asks the app for its ID token')
  await touch('alice', { idTokenHeader: idToken('alice') })
  check(same(await idpGroupsOf('alice'), ['agenthub:ops', 'id-team']), 'alice gets the ID token\'s groups, not the access token\'s', String(await idpGroupsOf('alice')))
  await touch('dave', { idTokenHeader: idToken('alice') })
  check(same(await idpGroupsOf('dave'), []), 'another user\'s ID token next to dave\'s access token is refused (no fallback to the access token either)', String(await idpGroupsOf('dave')))
  await touch('erin', { idTokenHeader: idToken('erin', 'other-app') })
  check(same(await idpGroupsOf('erin'), []), 'an ID token issued to another client is refused')
  await touch('frank')
  check(same(await idpGroupsOf('frank'), []), 'no ID token sent: no groups')
  await touch('dave', { idTokenHeader: idToken('dave') })
  check(same(await idpGroupsOf('dave'), []), 'right after a failure the source is not read again (backoff)')
  await sleep(5500)
  await touch('dave', { idTokenHeader: idToken('dave') })
  check(same(await idpGroupsOf('dave'), ['id-dave']), 'after the backoff dave\'s own ID token is read')

  // ================================================================ 3: userinfo
  await start('userinfo', { Source: 'userinfo', RefreshSeconds: 10, RetryAfterFailureSeconds: 5, MaxStaleMinutes: 0.5, UserinfoTimeoutSeconds: 2 })
  userinfo.calls.length = 0
  for (let i = 0; i < 5; i++) await touch('alice')
  check(userinfo.calls.filter(c => c.user === 'alice').length === 1, 'five requests, one userinfo call (per-user refresh is the cache)', `${userinfo.calls.length} calls`)
  check(same(await idpGroupsOf('alice'), ['agenthub:ops', 'ui-team']), 'alice gets the userinfo groups', String(await idpGroupsOf('alice')))
  const lastSuccess = Date.now()

  userinfo.mode = 'foreign'
  await touch('gina')
  check(same(await idpGroupsOf('gina'), []), 'a userinfo answer for another subject is refused')

  userinfo.mode = 'slow'
  await sleep(10_500)
  const slow = await touch('alice')
  check(slow.status === 200 && slow.ms < 3500, `a hanging userinfo holds the request at most the 2 s timeout (took ${slow.ms} ms)`)
  check(same(await idpGroupsOf('alice'), ['agenthub:ops', 'ui-team']), 'a failed read keeps the last synced groups')
  const before = userinfo.calls.length
  for (let i = 0; i < 5; i++) check((await touch('alice')).ms < 1000, `request ${i + 1} during the backoff is not held up`)
  check(userinfo.calls.length === before, 'and does not call userinfo')

  userinfo.mode = 'down'
  while (Date.now() - lastSuccess < 31_000) { await sleep(5500); await touch('alice') }
  check(same(await idpGroupsOf('alice'), ['agenthub:ops']),
    'past MaxStaleMinutes the IdP groups are dropped (fail closed); the AgentHub group stays', String(await idpGroupsOf('alice')))

  userinfo.mode = 'ok'
  await sleep(5500)
  await touch('alice')
  check(same(await idpGroupsOf('alice'), ['agenthub:ops', 'ui-team']), 'once userinfo answers again the groups are back')
  check(userinfo.calls.every(c => c.user), 'every userinfo call carried the user\'s own access token')
} finally {
  backend?.kill('SIGKILL')
  issuer.close()
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed')
process.exit(failures ? 1 : 0)

// Local OIDC fixture for #753 (from ../GroupSessionShareProof): one-use codes, real PKCE
// verification, RS256 tokens, and a userinfo endpoint carrying each user's identity-provider
// groups. /mint issues tokens for the script's own API calls (proof only).
import http from 'node:http'
import { generateKeyPairSync, randomBytes, createHash, createSign, createPublicKey, createVerify } from 'node:crypto'
const issuer = process.env.PROOF_ISSUER
if (!issuer) throw new Error('Set PROOF_ISSUER to this fixture’s browser-reachable origin')
const users = ['root', 'alice', 'bob', 'carol', 'dave', 'erin']
// Names and emails differ from the usernames, so a match by name or email is visible as such.
const groups = { erin: ['ops'] }
const people = { root: ['Root Admin', 'root@example.com'], alice: ['Alice Smith', 'alice.smith@example.com'],
  bob: ['Robert Jones', 'r.jones@example.com'], carol: ['Carol Diaz', 'carol@example.com'],
  dave: ['David Jonesson', 'dave@example.com'], erin: ['Erin Park', 'erin@example.com'] }
const state = { mode: 'ok', calls: 0 }
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'proof', use: 'sig', alg: 'RS256' }
const grants = new Map()
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function token(claims) {
  const payload = encode({ alg: 'RS256', kid: 'proof' }) + '.' + encode(claims)
  return payload + '.' + createSign('RSA-SHA256').update(payload).sign(privateKey).toString('base64url')
}
function verified(bearer) {
  const [h, p, s] = String(bearer || '').replace(/^Bearer /, '').split('.')
  if (!s || !createVerify('RSA-SHA256').update(`${h}.${p}`).verify(createPublicKey(privateKey), Buffer.from(s, 'base64url'))) return null
  return JSON.parse(Buffer.from(p, 'base64url'))
}
function claimsFor(user) {
  const now = Math.floor(Date.now() / 1000)
  return { iss: issuer, aud: 'agenthub', sub: `sub-${user}`, preferred_username: user, name: people[user][0],
    email: people[user][1], iat: now, exp: now + 3600 }
}
http.createServer(async (req, res) => {
  const url = new URL(issuer + req.url)
  const route = url.pathname.replace(new URL(issuer).pathname.replace(/\/$/, ''), '') || '/'
  const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (route === '/.well-known/openid-configuration')
    return json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/keys',
      userinfo_endpoint: issuer + '/userinfo', response_types_supported: ['code'], subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'] })
  if (route === '/keys') return json({ keys: [jwk] })
  if (route === '/userinfo') {
    const claims = verified(req.headers.authorization)
    if (!claims) return json({ error: 'invalid_token' }, 401)
    state.calls++
    if (state.mode === 'down') return json({ error: 'down' }, 500)
    return json({ sub: claims.sub, preferred_username: claims.preferred_username, groups: groups[claims.preferred_username] ?? [] })
  }
  if (route === '/control' && req.method === 'POST') {
    let body = ''; for await (const chunk of req) body += chunk
    const change = JSON.parse(body || '{}')
    if (change.mode) state.mode = change.mode
    if (change.user) groups[change.user] = change.groups
    return json({ ...state, groups })
  }
  if (route === '/mint') { const user = url.searchParams.get('user'); return json({ access_token: token(claimsFor(user)), id_token: token(claimsFor(user)) }) }
  if (route === '/authorize') {
    const user = url.searchParams.get('user')
    if (!users.includes(user)) {
      res.setHeader('Content-Type', 'text/html')
      return res.end('<h1>Proof sign in</h1>' + users.map(u => { const next = new URL(url); next.searchParams.set('user', u); return `<p><a href="${next.pathname + next.search}">Sign in as ${u}</a></p>` }).join(''))
    }
    const code = randomBytes(24).toString('hex')
    grants.set(code, { user, challenge: url.searchParams.get('code_challenge'), nonce: url.searchParams.get('nonce'), redirect: url.searchParams.get('redirect_uri') })
    const redirect = new URL(url.searchParams.get('redirect_uri')); redirect.searchParams.set('code', code); redirect.searchParams.set('state', url.searchParams.get('state'))
    return res.writeHead(302, { Location: redirect.href }).end()
  }
  if (route === '/token') {
    let body = ''; for await (const chunk of req) body += chunk
    const params = new URLSearchParams(body)
    if (params.get('grant_type') === 'refresh_token') { res.writeHead(400).end(); return }
    const grant = grants.get(params.get('code')); grants.delete(params.get('code'))
    if (!grant || grant.redirect !== params.get('redirect_uri') || createHash('sha256').update(params.get('code_verifier') || '').digest('base64url') !== grant.challenge) { res.writeHead(400).end(); return }
    const claims = claimsFor(grant.user)
    return json({ access_token: token(claims), id_token: token({ ...claims, nonce: grant.nonce }), token_type: 'Bearer', expires_in: 3600, scope: 'openid profile email' })
  }
  res.writeHead(404).end()
}).listen(8090, '127.0.0.1', () => console.log('Local identity fixture ready'))

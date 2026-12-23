import { execFileSync, spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const [rig, phase] = process.argv.slice(2)
const provider = process.env.PROOF_PROVIDER || 'gitlab'
const api = 'http://127.0.0.1:8080/api'
const host = 'https://127.0.0.10'
const get = (...args) => JSON.parse(execFileSync('kubectl', ['--kubeconfig', rig + '/k/kubeconfig',
  '-n', 'agenthub-sessions', 'get', ...args, '-o', 'json']))
async function connect() {
  const { url } = await (await fetch(api + '/git/connect/' + provider)).json()
  const auth = await fetch(url, { redirect: 'manual' })
  const callback = await fetch(auth.headers.get('location'), { redirect: 'manual' })
  assert.equal(callback.status, 302)
}
// Leave a full token lifetime before the controller creates the first Job.
while (new Date().getSeconds() > 28) await sleep(500)
await connect()
const response = await fetch(api + '/sessions', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'Scheduled', schedule: '* * * * *', prompt: 'proof', agent: 'Claude',
    authMode: 'ApiKey', title: 'scheduled proof',
    repos: [{ url: host + '/group/project.git', branch: 'main', providerId: provider }] })
})
assert.equal(response.status, 200)
const { id } = await response.json()
const store = name => Buffer.from(get('secret', name).data.credentials, 'base64').toString()
const initial = store('gitcreds-' + id)
assert.ok(initial.includes('@127.0.0.10'))
console.log('Schedule created', id)
await sleep(25000)
let pod
for (let i = 0; i < 80 && !pod; i++) {
  pod = get('pods', '-l', 'agenthub.dev/session=' + id).items[0]
  if (!pod) await sleep(1000)
}
assert.ok(pod)
const init = pod.spec.initContainers.find(c => c.name === 'git-clone')
const mount = init.volumeMounts.find(m => m.name === 'gitcreds')
const name = pod.spec.volumes.find(v => v.name === mount.name).secret.secretName
assert.equal(name, 'gitcreds-' + id)
const current = store(name)
const home = fs.mkdtempSync(rig + '/clone-')
fs.writeFileSync(home + '/credentials', current, { mode: 0o600 })
// Redirect the two volume paths into a private directory on the rootless host.
const script = init.command[2].replaceAll(mount.mountPath, home).replaceAll('/workspace/', home + '/')
const clone = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8', env: {
  ...Object.fromEntries(init.env.map(e => [e.name, e.value])), PATH: process.env.PATH,
  HOME: home, GIT_TERMINAL_PROMPT: '0', GIT_SSL_CAINFO: rig + '/mock/certs/ca.crt',
  TERMINATION_MESSAGE_PATH: home + '/termination' } })
const stats = async () => (await fetch(host + '/mock/stats')).json()
console.log('Clone exit', clone.status, await stats())
if (phase === 'before') {
  assert.ok(current === initial && clone.status !== 0 && /Authentication failed/i.test(clone.stdout))
  assert.match(fs.readFileSync(rig + '/mock.log', 'utf8'), /expired/)
} else {
  assert.ok(current !== initial && clone.status === 0 && clone.stdout.includes('Clone finished'))
  assert.equal((await stats()).invalidGrants, 0)
  await fetch(host + '/mock/revoke', { method: 'POST' })
  // The existing problems menu matches the session's repository provider against
  // needsSignIn. Check both live inputs, including the owner scope of this schedule.
  const session = await (await fetch(api + '/sessions/' + id)).json()
  const refused = async () => (await (await fetch(api + '/git/providers')).json())
    .some(p => p.needsSignIn && session.repos.some(r => r.providerId === p.id))
  for (let i = 0; i < 30 && !await refused(); i++) await sleep(1000)
  assert.ok(await refused())
  for (let i = 0; i < 10 && store(name); i++) await sleep(500)
  assert.ok(!store(name).includes('@127.0.0.10'))
  console.log('Revoked grant requires sign-in for the scheduled repository')
  await connect()
  for (let i = 0; i < 15 && !store(name); i++) await sleep(1000)
  assert.ok(store(name).includes('@127.0.0.10') && !await refused())
  if (process.env.PROOF_LIVE) {
    // The local agent copies only once at startup. A second working credential after
    // reconnect and another rotation therefore proves delivery to the generated pod.
    const live = rig + '/pods/' + id + '/home'
    const reconnected = store(name)
    for (let i = 0; i < 30 && store(name) === reconnected; i++) await sleep(1000)
    const rotated = store(name)
    assert.ok(rotated && rotated !== reconnected)
    const updated = () => fs.existsSync(live + '/.git-credentials') &&
      fs.readFileSync(live + '/.git-credentials', 'utf8').trim() === rotated.trim()
    for (let i = 0; i < 10 && !updated(); i++) await sleep(500)
    assert.ok(updated())
    const git = spawnSync('git', ['ls-remote', host + '/group/project.git', 'HEAD'],
      { env: { PATH: process.env.PATH, HOME: live, GIT_TERMINAL_PROMPT: '0' } })
    assert.equal(git.status, 0)
    console.log('Live agent received the next rotation')
  }
}
const output = [clone.stdout, clone.stderr, JSON.stringify(get('cronjob', 'session-' + id)),
  ...['backend', 'mock'].map(n => fs.readFileSync(rig + '/' + n + '.log', 'utf8'))].join('\n')
for (const token of (initial + current).match(/[0-9a-f]{48}/g)) assert.ok(!output.includes(token))
console.log('PASS', phase)

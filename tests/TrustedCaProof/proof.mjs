// #593 end-to-end proof on a real kubelet (k3s) — README.md has the rig.
//   - the branch's backend (dev auth) as the chart's agenthub-backend service account, with the
//     chart's RBAC rendered from this branch; agent.trustedCaConfigMap=company-ca (or "" for the
//     "without" run), the real agent runtime image, real Postgres;
//   - a private CA in the ConfigMap and https://tlssrv.proof.svc (page + git repo) signed by it.
// Phase "with":    session with a repository on the private-CA host (the git-clone init must
//                  clone it), the tool matrix inside the agent pod, a helper through the
//                  backend's container route, and the factory's browser pods (with/without).
// Phase "without": the same session start must fail in git-clone; the agent tools fail.
// Run: NODE_PATH=<dir with pg> node proof.mjs <with|without> <admin-kubeconfig> <spec-dir>
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [phase, kubeconfig, specDir] = process.argv.slice(2)
const here = dirname(fileURLToPath(import.meta.url))
const pg = createRequire(import.meta.url)('pg')
const db = new pg.Client('postgres://postgres@127.0.0.1:54329/agenthub593'); await db.connect()
const NS = 'agenthub-sessions'
const REPO = 'https://tlssrv.proof.svc/repo.git'
const kubectl = (args, input) => execFileSync('kubectl', ['--kubeconfig', kubeconfig, ...args],
  { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 24 })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const check = (ok, what, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ' — ' + detail : ''}`) }
async function api(method, path, body, headers = {}) {
  const r = await fetch('http://127.0.0.1:8080' + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) })
  const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { }
  return { status: r.status, json, text }
}
async function podState(ns, name, until, limit = 600) {
  for (let i = 0; i < limit / 3; i++) {
    try {
      const pod = JSON.parse(kubectl(['-n', ns, 'get', 'pod', name, '-o', 'json']))
      if (until(pod)) return pod
    } catch { }
    await sleep(3000)
  }
  throw new Error(`${ns}/${name} did not reach the expected state`)
}
const matrix = readFileSync(join(here, 'tool-matrix.sh'), 'utf8')
const runMatrix = (ns, pod, container) =>
  kubectl(['-n', ns, 'exec', '-i', pod, '-c', container, '--', 'env', 'HOME=/tmp/home', 'T=https://tlssrv.proof.svc', 'bash', '-c', 'mkdir -p /tmp/home; bash -s'], matrix)
function judge(out, label) {
  const [without, withVars] = out.split('== with the factory')
  const priv = l => /tlssrv/.test(l)
  const lines = s => (s ?? '').split('\n').filter(l => /^\s+(OK|FAIL)/.test(l))
  console.log(out.trim().split('\n').map(l => '    ' + l).join('\n'))
  if (phase === 'with') {
    check(lines(without).filter(priv).every(l => l.includes('FAIL')), `${label}: private-CA site fails with the image's own trust store`)
    check(lines(withVars).length > 0 && lines(withVars).every(l => l.includes('OK')), `${label}: every tool reaches the private-CA site and public HTTPS with the variables`)
  } else {
    check(lines(without).filter(priv).every(l => l.includes('FAIL')) && lines(without).filter(l => !priv(l)).every(l => l.includes('OK')),
      `${label}: without the setting the private-CA site fails, public HTTPS works`)
  }
}

const browserOnly = process.env.BROWSER_ONLY === '1'
const session = browserOnly ? null : (await api('POST', '/api/sessions', { mode: 'Interactive', agent: 'Claude', authMode: 'ApiKey', title: `ca-${phase}`, repos: [{ url: REPO }] })).json
if (!browserOnly) {
console.log(`session ${session?.id} (${phase})`)
const podName = `session-${session.id}`
const done = p => p.status?.phase === 'Running' || p.status?.phase === 'Failed'
  || (p.status?.initContainerStatuses ?? []).some(s => s.state?.terminated && s.state.terminated.exitCode !== 0)
const pod = await podState(NS, podName, done)
const inits = Object.fromEntries((pod.status.initContainerStatuses ?? []).map(s => [s.name, s.state]))
console.log('init containers:', JSON.stringify(Object.fromEntries(Object.entries(inits).map(([k, v]) => [k, v.terminated ? `exit ${v.terminated.exitCode}` : Object.keys(v)[0]]))))

if (phase === 'with') {
  check(pod.status.phase === 'Running', 'agent pod runs: trusted-ca and git-clone init containers succeeded', pod.status.phase)
  const order = pod.spec.initContainers.map(c => c.name).join(',')
  check(order.indexOf('trusted-ca') < order.indexOf('git-clone'), 'trusted-ca runs before git-clone', order)
  console.log('    ' + kubectl(['-n', NS, 'logs', podName, '-c', 'trusted-ca']).trim())
  const environ = kubectl(['-n', NS, 'exec', podName, '-c', 'agent', '--', 'sh', '-c', 'tr "\\0" "\\n" < /proc/1/environ']).split('\n')
  const vars = environ.filter(l => /^(SSL_CERT_FILE|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE|GIT_SSL_CAINFO|NODE_EXTRA_CA_CERTS)=/.test(l))
  check(vars.length === 5, 'the agent process (PID 1) has the five variables', vars.join(' '))
  const files = kubectl(['-n', NS, 'exec', podName, '-c', 'agent', '--', 'sh', '-c',
    'ls -l /etc/agenthub/ca-bundle; grep -c "BEGIN CERTIFICATE" /etc/agenthub/ca-bundle/ca-certificates.crt; touch /etc/agenthub/ca-bundle/x 2>&1; cat /workspace/repo/README'])
  console.log(files.trim().split('\n').map(l => '    ' + l).join('\n'))
  check(/Read-only file system/.test(files), 'the bundle is read-only for the agent')
  check(/^proof$/m.test(files), 'git-clone cloned the repository from the private-CA host at startup')
  judge(runMatrix(NS, podName, 'agent'), 'agent pod (agent-runtime-claude)')

  // A helper through the backend's own route: the backend reads the ConfigMap (name-scoped RBAC).
  const token = (await db.query('select callback_token from sessions where id = $1', [session.id])).rows[0].callback_token
  const run = await api('POST', `/internal/sessions/${session.id}/containers`,
    { name: 'probe', image: 'docker.io/library/python:3.12-bookworm', command: ['sleep', 'infinity'] }, { 'X-Agent-Token': token })
  check(run.status === 200, 'container_run accepted', `${run.status} ${run.text.slice(0, 200)}`)
  const helperNs = `agenthub-sessions-${session.id}`
  const helper = await podState(helperNs, 'probe', p => p.status?.phase === 'Running')
  check(helper.metadata.namespace === helperNs, 'helper pod runs in its restricted namespace', helperNs)
  console.log('    ' + kubectl(['-n', helperNs, 'logs', 'probe', '-c', 'trusted-ca']).trim())
  judge(runMatrix(helperNs, 'probe', 'main'), 'helper container (python:3.12-bookworm)')
}

if (phase === 'without') {
  const clone = inits['git-clone']?.terminated
  check(clone && clone.exitCode !== 0 && /SSL|certificate/i.test(clone.message ?? ''), 'without the setting the clone from the private-CA host fails at startup',
    (clone?.message ?? '').split('\n').filter(l => /fatal|SSL/i.test(l)).join(' | '))
  check(!pod.spec.initContainers.some(c => c.name === 'trusted-ca'), 'no trusted-ca init container without the setting')
}

}

// Browser: the factory's pod with and without the policy, the image's real entrypoint, Chromium
// driven over its own CDP from inside the pod.
const cdp = `
const base = 'http://127.0.0.1:9223';
const target = await (await fetch(base + '/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl); let id = 0; const waits = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const send = (method, params = {}) => new Promise(r => { const i = ++id; waits.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
for (const url of process.argv.slice(1).filter(a => a.startsWith('https:'))) {
  await send('Page.navigate', { url }); await new Promise(r => setTimeout(r, 5000));
  const v = await send('Runtime.evaluate', { expression: 'location.href + " | " + document.title + " | " + document.body.innerText.replace(/\\\\s+/g, " ").slice(0, 160)' });
  console.log(url + ' => ' + v.result.result.value);
}
process.exit(0);`
// In a namespace of their own: the backend's browser reconciler deletes a browser pod in the
// sessions namespace that has no lease, which these stand-alone pods do not.
const BNS = 'proof-browser'
kubectl(['apply', '-f', '-'], kubectl(['create', 'ns', BNS, '--dry-run=client', '-o', 'yaml']))
kubectl(['-n', BNS, 'apply', '-f', '-'], kubectl(['-n', BNS, 'create', 'serviceaccount', 'agenthub-agent', '--dry-run=client', '-o', 'yaml']))
kubectl(['-n', BNS, 'apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'company-ca' },
  data: JSON.parse(kubectl(['-n', NS, 'get', 'configmap', 'company-ca', '-o', 'json'])).data }))
for (const name of phase === 'with' ? ['browser-ca', 'browser-plain'] : []) {
  const manifest = readFileSync(join(specDir, `${name}.json`), 'utf8').replaceAll(`"namespace":"${NS}"`, `"namespace":"${BNS}"`)
  kubectl(['apply', '-f', '-'], manifest)
  const pod = await podState(BNS, `browser-${name}`, p => p.status?.containerStatuses?.[0]?.state?.running)
  for (let i = 0; i < 40; i++) { try { kubectl(['-n', BNS, 'exec', pod.metadata.name, '--', 'curl', '-fs', 'http://127.0.0.1:9223/json/version']); break } catch { await sleep(2000) } }
  const out = kubectl(['-n', BNS, 'exec', '-i', pod.metadata.name, '-c', 'browser', '--', 'node', '--input-type=module', '-', 'https://tlssrv.proof.svc/', 'https://example.com/'], cdp)
  console.log(out.trim().split('\n').map(l => '    ' + l).join('\n'))
  // Lines are "<url> => <result>"; split on the separator rather than matching a URL prefix.
  const result = url => out.split('\n').map(l => l.split(' => ')).find(([u]) => u === url)?.join(' => ') ?? ''
  const priv = result('https://tlssrv.proof.svc/')
  const pub = result('https://example.com/')
  if (name === 'browser-ca') {
    console.log('    ' + kubectl(['-n', BNS, 'logs', pod.metadata.name, '-c', 'trusted-ca']).trim())
    const policy = kubectl(['-n', BNS, 'exec', pod.metadata.name, '-c', 'browser', '--', 'sh', '-c', 'ls -l /etc/chromium/policies/managed; touch /etc/chromium/policies/managed/x 2>&1 || true'])
    console.log(policy.trim().split('\n').map(l => '    ' + l).join('\n'))
    check(/TRUSTED-CA-OK/.test(priv), 'browser with the policy: Chromium loads the private-CA site', priv)
    check(/Read-only file system/.test(policy), 'the policy directory is read-only for the browser')
  } else {
    check(!/TRUSTED-CA-OK/.test(priv) && /ERR_CERT_AUTHORITY_INVALID|not private/i.test(priv), 'browser without the policy: Chromium refuses the private-CA site', priv)
  }
  check(/Example Domain/.test(pub), `${name}: public HTTPS still loads`, pub.slice(0, 80))
  kubectl(['delete', '-f', '-', '--wait=false'], manifest)
}
await db.end()
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`)
process.exit(results.every(Boolean) ? 0 : 1)

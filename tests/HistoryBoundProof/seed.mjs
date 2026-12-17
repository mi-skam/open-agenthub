// Creates a session on the real backend (dev auth) and stores a long history for it exactly as a
// session pod does: the whole transcript to object storage through the pod's own presigned
// AGENTHUB_TRANSCRIPT_PUT_URL, the tail and the scrollback through the callback endpoints, then
// pauses it. Run: node seed.mjs <Claude|Codex> <transcript.jsonl> [scrollback-chars] [title]
// Prints the session id. Needs the kubelet stand-in (tests/SessionResourcesProof/kubelet.mjs).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const [agent, file, scrollChars = '1000000', title = 'long history'] = process.argv.slice(2)
const API = process.env.API || 'http://127.0.0.1:8080'
const kubectl = (...a) => execFileSync(process.env.KUBECTL || 'kubectl', ['--kubeconfig', process.env.KUBECONFIG_ADMIN, '-n', 'agenthub-sessions', ...a], { encoding: 'utf8' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function api(method, p, body) {
  const r = await fetch(API + '/api' + p, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}
const session = await api('POST', '/sessions', { mode: 'Interactive', agent, authMode: 'ApiKey', title })
let pod
for (let i = 0; i < 60 && !pod; i++) {
  try { const p = JSON.parse(kubectl('get', 'pod', `session-${session.id}`, '-o', 'json')); if (p.status?.phase === 'Running') pod = p } catch { }
  if (!pod) await sleep(500)
}
if (!pod) throw new Error('pod did not come up')
const env = Object.fromEntries(pod.spec.containers.find(c => c.name === 'agent').env.map(e => [e.name, e.value]))
const jsonl = fs.readFileSync(file, 'utf8')
const put = async (url, body, headers = {}) => {
  const r = await fetch(url, { method: 'PUT', body, headers })
  if (!r.ok) throw new Error(`PUT ${url.split('?')[0]}: ${r.status}`)
}
await put(env.AGENTHUB_TRANSCRIPT_PUT_URL, jsonl)
// The pod sends the tail; the hub cuts it to its cap itself, so the whole tail of a cap is enough.
const cb = `${API}/internal/sessions/${session.id}`
const auth = { 'X-Agent-Token': env.AGENTHUB_CALLBACK_TOKEN }
await put(cb + '/transcript', jsonl.slice(-1_000_000), auth)
let scroll = ''
for (let i = 0; scroll.length < Number(scrollChars); i++) scroll += `\x1b[32m●\x1b[0m line ${i} of the agent's terminal output ${'x'.repeat(60)}\r\n`
scroll = scroll.slice(-Number(scrollChars))
await put(env.AGENTHUB_SCROLLBACK_PUT_URL, scroll)
await put(cb + '/scrollback', scroll, auth)
await api('POST', `/sessions/${session.id}/pause`)
console.log(session.id)

// The pod side of a RUNNING session for the rig: the real agent-runtime/common/server.js with the
// real Claude driver on AGENTHUB_PORT (the backend's AgentHub__AgentPort), serving the session's
// transcript through its real /agenthub/transcript route. The CLI itself is a stand-in that
// sleeps (no model, no login); the transcript is the generated file, placed where the driver
// looks for it. Run: [RESTORE_FRACTION=0.9] [UPLOADS=1] node live.mjs <repo> <session-id> <transcript.jsonl> [port]
// Needs the pod (kubelet stand-in) to be Running with podIP 127.0.0.1.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [repo, id, file, port = '7699'] = process.argv.slice(2)
const kubectl = (...a) => execFileSync(process.env.KUBECTL || 'kubectl', ['--kubeconfig', process.env.KUBECONFIG_ADMIN, '-n', 'agenthub-sessions', ...a], { encoding: 'utf8' })
const pod = JSON.parse(kubectl('get', 'pod', `session-${id}`, '-o', 'json'))
const podEnv = Object.fromEntries(pod.spec.containers.find(c => c.name === 'agent').env.map(e => [e.name, e.value]))
const root = fs.mkdtempSync(path.join(process.env.RIG || os.tmpdir(), 'live-'))
const home = root + '/home', work = root + '/work', bin = root + '/bin'
for (const d of [home, work, bin]) fs.mkdirSync(d, { recursive: true })
const uuid = '6200a000-0000-4000-8000-000000000620'
const dir = path.join(home, '.claude', 'projects', work.replace(/[^A-Za-z0-9]/g, '-'))
fs.mkdirSync(dir, { recursive: true })
const placed = path.join(dir, uuid + '.jsonl')
// RESTORE_FRACTION < 1 stands in for a state archive older than the hub's copy (#146): only that
// share of the file's lines is restored, and the pod's catch-up has to fetch the rest from the hub.
const fraction = Number(process.env.RESTORE_FRACTION || 1)
if (fraction < 1) {
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  fs.writeFileSync(placed, lines.slice(0, Math.floor((lines.length - 1) * fraction)).join('\n') + '\n')
} else fs.copyFileSync(file, placed)
// A resumed Claude pod finds its conversation id in this marker, as restored from the archive.
fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
fs.writeFileSync(path.join(home, '.claude', 'agenthub-session-id'), uuid + '\n')
fs.writeFileSync(bin + '/claude', '#!/bin/sh\nexec sleep 100000\n', { mode: 0o755 })
const env = {
  PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`, HOME: home, TMPDIR: root, TERM: 'xterm-256color', LANG: 'C.UTF-8',
  AGENTHUB_DRIVER: path.join(repo, 'agent-runtime/claude/driver.js'), AGENTHUB_MODE: 'interactive', AGENTHUB_PORT: port,
  AGENTHUB_SESSION_ID: id, AGENTHUB_CALLBACK_URL: podEnv.AGENTHUB_CALLBACK_URL, AGENTHUB_CALLBACK_TOKEN: podEnv.AGENTHUB_CALLBACK_TOKEN,
  AGENTHUB_CLAUDE_SESSION_ID: uuid, AGENTHUB_WORKDIR: work, AGENTHUB_SKILLS_SYNC_SECONDS: '0',
  ...(podEnv.AGENTHUB_RESUME ? { AGENTHUB_RESUME: podEnv.AGENTHUB_RESUME } : {}),
  ...(podEnv.AGENTHUB_HISTORY_MAX_BYTES ? { AGENTHUB_HISTORY_MAX_BYTES: podEnv.AGENTHUB_HISTORY_MAX_BYTES } : {}),
  // UPLOADS=1: the transcript also goes to object storage through the pod's own presigned url.
  ...(process.env.UPLOADS === '1' ? { AGENTHUB_TRANSCRIPT_PUT_URL: podEnv.AGENTHUB_TRANSCRIPT_PUT_URL } : {}),
  NODE_PATH: process.env.NODE_PATH || '/opt/session-agent/node_modules'
}
const child = spawn('node', [path.join(repo, 'agent-runtime/common/server.js')], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] })
const log = fs.createWriteStream(root + '/server.log')
child.stdout.pipe(log); child.stderr.pipe(log)
console.log(`server.js pid ${child.pid} on :${port}, log ${root}/server.log, transcript ${placed}`)
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { child.kill('SIGTERM'); process.exit(0) })
child.on('exit', code => { console.log('server.js exited', code); process.exit(code ?? 1) })

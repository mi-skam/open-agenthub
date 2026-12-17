// The pod side of a RUNNING session for the rig: the real agent-runtime/common/server.js with the
// real Claude driver on AGENTHUB_PORT (the backend's AgentHub__AgentPort), serving the session's
// transcript through its real /agenthub/transcript route. The CLI itself is a stand-in that
// sleeps (no model, no login); the transcript is the generated file, placed where the driver
// looks for it. Run: node live.mjs <repo> <session-id> <transcript.jsonl> [port]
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
fs.copyFileSync(file, path.join(dir, uuid + '.jsonl'))
fs.writeFileSync(bin + '/claude', '#!/bin/sh\nexec sleep 100000\n', { mode: 0o755 })
const env = {
  PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`, HOME: home, TMPDIR: root, TERM: 'xterm-256color', LANG: 'C.UTF-8',
  AGENTHUB_DRIVER: path.join(repo, 'agent-runtime/claude/driver.js'), AGENTHUB_MODE: 'interactive', AGENTHUB_PORT: port,
  AGENTHUB_SESSION_ID: id, AGENTHUB_CALLBACK_URL: podEnv.AGENTHUB_CALLBACK_URL, AGENTHUB_CALLBACK_TOKEN: podEnv.AGENTHUB_CALLBACK_TOKEN,
  AGENTHUB_CLAUDE_SESSION_ID: uuid, AGENTHUB_WORKDIR: work, AGENTHUB_SKILLS_SYNC_SECONDS: '0',
  NODE_PATH: process.env.NODE_PATH || '/opt/session-agent/node_modules'
}
const child = spawn('node', [path.join(repo, 'agent-runtime/common/server.js')], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] })
const log = fs.createWriteStream(root + '/server.log')
child.stdout.pipe(log); child.stderr.pipe(log)
console.log(`server.js pid ${child.pid} on :${port}, log ${root}/server.log`)
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { child.kill('SIGTERM'); process.exit(0) })
child.on('exit', code => { console.log('server.js exited', code); process.exit(code ?? 1) })

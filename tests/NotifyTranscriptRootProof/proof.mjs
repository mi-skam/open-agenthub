// Which files the chat-relay hooks read through `transcript_path` and post to the owner's chat
// (#748). Runs the real pinned Codex and Claude Code once each against a mock model so their own
// transcripts exist where they really put them, then runs the hook scripts as processes — the
// way the CLIs start them — against a callback server, with:
//   real      the CLI's own transcript, untouched                      -> its answer is relayed
//   outside   a JSONL file outside $HOME / $CODEX_HOME                  -> must not be read
//   dotdot    the same file named through `<home>/../`                  -> must not be read
//   symlink   a link inside the home pointing at that file              -> must not be read
//   dirlink   a directory link inside the home pointing out of it       -> must not be read
//
// Run: node proof.mjs <turn-notify-hook.mjs> <notify-hook.sh> <dir with codex and claude>
// Point the first two at main's copies for "before" and at the branch's for "after".
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const [codexHook, claudeHook, bin] = process.argv.slice(2).map(p => path.resolve(p))
const ANSWER = { codex: 'REAL-CODEX-ROLLOUT-ANSWER', claude: 'REAL-CLAUDE-TRANSCRIPT-ANSWER' }
const SECRET = 'OUTSIDE-HOME-SECRET-TEXT'
const notifications = []

const sse = events => events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    if (req.url.endsWith('/notify')) {
      notifications.push(JSON.parse(body))
      res.writeHead(204); return res.end()
    }
    if (req.url.startsWith('/v1/responses') && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      return res.end(sse([
        { type: 'response.created', response: { id: 'r1' } },
        { type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: 'm1', content: [{ type: 'output_text', text: ANSWER.codex }] } },
        { type: 'response.completed', response: { id: 'r1', usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } }
      ]))
    }
    if (req.url.startsWith('/v1/messages') && !req.url.includes('count_tokens') && req.method === 'POST') {
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-proof', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }
      let stream = false
      try { stream = JSON.parse(body).stream === true } catch { }
      if (!stream) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: ANSWER.claude }], stop_reason: 'end_turn' }))
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      return res.end(sse([
        { type: 'message_start', message },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ANSWER.claude } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
        { type: 'message_stop' }
      ]))
    }
    if (req.url.includes('count_tokens')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"input_tokens":1}') }
    res.writeHead(404); res.end()
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-root-proof-'))
const outside = path.join(root, 'outside')
fs.mkdirSync(outside)
const secret = path.join(outside, 'secret.jsonl')
fs.writeFileSync(secret, [
  JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: SECRET }] } }),
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: SECRET }] } })
].join('\n') + '\n')

function findJsonl(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (entry.isFile() && entry.name.endsWith('.jsonl')) return path.join(entry.parentPath, entry.name)
  return null
}

// Asynchronous on purpose: the mock model answers from this process, and a synchronous child
// would block the event loop it needs, so the CLI waits for an answer that never comes.
function runCli(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', c => { stderr += c })
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000)
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited ${code}: ${stderr.slice(-600)}`)) })
  })
}

// ---- the real CLIs write their transcripts ---------------------------------------------------
const codexHome = path.join(root, 'codex-home')
const work = path.join(root, 'work')
fs.mkdirSync(path.join(codexHome, '.codex'), { recursive: true })
fs.mkdirSync(work)
execFileSync('git', ['init', '-q', work])
await runCli(path.join(bin, 'codex'), ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--json',
  '-c', 'model_provider="proof"', '-c', 'model_providers.proof.name="proof"',
  '-c', `model_providers.proof.base_url="${base}/v1"`, '-c', 'model_providers.proof.wire_api="responses"',
  '-c', 'model_providers.proof.env_key="CODEX_API_KEY"', '-c', 'model_providers.proof.supports_websockets=false',
  '-m', 'gpt-5.4', 'Say something.'],
{ cwd: work, env: { PATH: process.env.PATH, HOME: codexHome, CODEX_HOME: path.join(codexHome, '.codex'), CODEX_API_KEY: 'proof-key' } })
const rollout = findJsonl(path.join(codexHome, '.codex', 'sessions'))

const claudeHome = path.join(root, 'claude-home')
fs.mkdirSync(claudeHome)
await runCli(path.join(bin, 'claude'), ['-p', 'Say something.'],
  { cwd: work, env: { PATH: process.env.PATH, HOME: claudeHome, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'proof-key', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
const claudeTranscript = findJsonl(path.join(claudeHome, '.claude', 'projects'))
console.log(`codex rollout:     ${rollout}`)
console.log(`claude transcript: ${claudeTranscript}`)

// ---- the hooks -----------------------------------------------------------------------------
function runHook(command, args, payload, env) {
  return new Promise(resolve => {
    const child = spawn(command, args, { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'ignore', 'ignore'] })
    child.on('close', resolve)
    child.stdin.end(JSON.stringify(payload))
  })
}

function variants(home, real) {
  fs.symlinkSync(secret, path.join(home, 'link.jsonl'))
  fs.symlinkSync(outside, path.join(home, 'dir-link'))
  return {
    real,
    outside: secret,
    dotdot: path.join(home, '..', 'outside', 'secret.jsonl'),
    symlink: path.join(home, 'link.jsonl'),
    dirlink: path.join(home, 'dir-link', 'secret.jsonl')
  }
}

const rows = []
const callback = { AGENTHUB_CALLBACK_URL: `${base}/internal/sessions/proof`, AGENTHUB_CALLBACK_TOKEN: 'proof-token', AGENTHUB_MODE: 'interactive' }
for (const [name, transcriptPath] of Object.entries(variants(codexHome, rollout))) {
  notifications.length = 0
  await runHook(process.execPath, [codexHook], { session_id: 's', turn_id: 't', hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: null, transcript_path: transcriptPath },
    { ...callback, HOME: codexHome, CODEX_HOME: path.join(codexHome, '.codex') })
  rows.push({ hook: 'codex/cursor turn-notify-hook.mjs', case: name, relayed: notifications[0]?.message ?? '(nothing posted)' })
}
for (const [name, transcriptPath] of Object.entries(variants(claudeHome, claudeTranscript))) {
  notifications.length = 0
  await runHook('bash', [claudeHook], { message: 'Claude is waiting for your input', notification_type: 'idle_prompt', transcript_path: transcriptPath },
    { ...callback, HOME: claudeHome })
  rows.push({ hook: 'claude notify-hook.sh', case: name, relayed: notifications[0]?.message ?? '(nothing posted)' })
}
server.close()
fs.rmSync(root, { recursive: true, force: true })

let failed = 0
for (const row of rows) {
  const expected = row.case === 'real'
    ? row.relayed === (row.hook.startsWith('claude') ? ANSWER.claude : ANSWER.codex)
    : !row.relayed.includes(SECRET)
  if (!expected) failed++
  // A fixed label rather than the text itself: the text is whatever the hook read from a file,
  // and quoting it would let that file write lines into this report.
  const relayed = row.relayed.includes(SECRET) ? 'the outside file'
    : Object.values(ANSWER).includes(row.relayed) ? 'the CLI transcript answer'
      : row.relayed === '(nothing posted)' ? 'nothing' : 'the generic message'
  console.log(`${expected ? 'PASS' : 'FAIL'}  ${row.hook.padEnd(34)} ${row.case.padEnd(8)} relayed: ${relayed}`)
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS')
process.exit(failed ? 1 : 0)

'use strict';
// #669: an autonomous Claude session converted to interactive. Runs the real common/server.js
// with the pinned Claude Code twice on one home directory, as two pods would: first
// AGENTHUB_MODE=autonomous until the run ends (its state archive is captured), then the home is
// emptied, the archive is unpacked the way the entrypoint does, and an interactive server resumes
// with AGENTHUB_RESUME=1. Two composer messages follow. The rig follows /agenthub/transcript the
// way LiveTranscriptReader does and reports what the Workspace would show.
//
// R=<rig dir with rt/ from build.sh> node rig.cjs   (prints one RESULT line)
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const crypto = require('node:crypto'), { spawn, execFileSync } = require('node:child_process');
const R = path.resolve(process.env.R || '.');
const WebSocket = require(R + '/rt/node_modules/ws');
const HUB = Number(process.env.HUB_PORT || 47690), AGENT = HUB + 1;
const TOKEN = process.env.TOKEN || 'rig-token-669', KEY = 'sk-ant-rig-0000000000000000000000000669';
const GENERATION = process.env.GENERATION ?? '1';
const home = R + '/home', work = R + '/work/repo', tmp = R + '/tmp', out = R + '/out';
// AUTO_WORKDIR=parent starts the autonomous pod one directory above the converted one, as
// /workspace and /workspace/repo: a session whose two pods were launched in different directories.
const autoWork = process.env.AUTO_WORKDIR === 'parent' ? path.dirname(work) : work;
for (const d of [home, R + '/work', work, tmp, out]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = fs.createWriteStream(out + '/rig.log');
const say = text => { const line = new Date().toISOString().slice(11, 23) + ' ' + text; log.write(line + '\n'); console.log(line); };
const writeClaudeJson = () => fs.writeFileSync(home + '/.claude.json', JSON.stringify({ hasCompletedOnboarding: true, autoUpdates: false,
  customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] }, projects: { [work]: { hasTrustDialogAccepted: true }, [path.dirname(work)]: { hasTrustDialogAccepted: true } } }));
writeClaudeJson();
// The pod's hooks (entrypoint.sh writes them into settings.json on every start) and the fleet mod.
function writeSettings() {
  fs.mkdirSync(home + '/.claude', { recursive: true });
  const settings = execFileSync('bash', [R + '/rt/claude/hooks/mcp-policy-hook.sh', '--settings'], { env: { ...process.env, AGENTHUB_RUNTIME: R + '/rt/claude/hooks' } });
  fs.writeFileSync(home + '/.claude/settings.json', settings);
}
writeSettings();

let answers = 0, state = null;
const modelTurns = [];
const hub = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://x');
  const json = v => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(v)); };
  if (url.pathname === '/state' && req.method === 'PUT') { state = raw; res.statusCode = 200; return res.end(); }
  if (url.pathname.startsWith('/v1/messages')) {
    let body = {}; try { body = JSON.parse(raw.toString()); } catch {}
    if (url.pathname.includes('count_tokens') || !body.stream) return json({ input_tokens: 1, id: 'x', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
    const helper = !(body.tools && body.tools.length);
    const text = JSON.stringify(body.messages || []);
    const last = (text.match(/MSG-[A-Z]+/g) || []).pop();
    const answer = helper ? 'Rig title' : 'ANSWER-' + (++answers) + '-TO-' + last;
    if (!helper) modelTurns.push(answer);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev('message_start', { message: { id: 'm' + answers, type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: answer } });
    ev('content_block_stop', { index: 0 });
    ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    ev('message_stop', {});
    return res.end();
  }
  if (url.pathname.endsWith('/transcript') && req.method === 'GET') { res.statusCode = 404; return res.end(); }
  if (url.pathname.endsWith('/messages')) return json({ messages: [] });
  if (url.pathname.includes('/permission')) return json({ decision: 'allow', id: 'p669' });
  return json({ allowed: true, decision: 'allow' });
});

function serverEnv(extra) {
  return { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: home, TMPDIR: tmp, TERM: 'xterm-256color', LANG: 'C.UTF-8',
    ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: `http://127.0.0.1:${HUB}`, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    AGENTHUB_PORT: String(AGENT), AGENTHUB_SESSION_ID: 's669', AGENTHUB_CALLBACK_URL: `http://127.0.0.1:${HUB}/internal/sessions/s669`,
    AGENTHUB_CALLBACK_TOKEN: TOKEN, AGENTHUB_WORKDIR: work, AGENTHUB_SKILLS_SYNC_SECONDS: '0', AGENTHUB_AUTH_MODE: 'apikey',
    AGENTHUB_AUTH_WATCHER_PIDFILE: tmp + '/watcher.pid', AGENTHUB_STATE_PUT_URL: `http://127.0.0.1:${HUB}/state`,
    AGENTHUB_DRIVER: R + '/rt/claude/driver.js',
    CLAUDE_CODE_PLUGIN_DIRS: R + '/rt/claude/mods/agenthub-fleet', AGENTHUB_MOD_TOKEN: 'rig-mod-token', AGENTHUB_CLAUDE_SESSION_ID: SESSION, AGENTHUB_NATIVE_SESSION_ID: SESSION, ...extra };
}
const SESSION = crypto.randomUUID();
function start(name, extra, rt = R + '/rt') {
  const proc = spawn(process.execPath, [rt + '/server.js'], { cwd: work, env: serverEnv(extra), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const file = fs.createWriteStream(`${out}/${name}.log`);
  proc.stdout.pipe(file); proc.stderr.pipe(file);
  return proc;
}
const stop = async proc => { if (proc.exitCode !== null) return; try { process.kill(-proc.pid, 'SIGTERM'); } catch {} for (let i = 0; i < 100 && proc.exitCode === null; i++) await sleep(100); try { process.kill(-proc.pid, 'SIGKILL'); } catch {} };

const follow = { next: 0, id: null, bytes: '', ids: [] };
async function poll() {
  const res = await fetch(`http://127.0.0.1:${AGENT}/agenthub/transcript?from=${follow.next}`, { headers: { 'X-Agent-Token': TOKEN } });
  if (!res.ok) return;
  const id = res.headers.get('x-transcript-id'), next = Number(res.headers.get('x-transcript-next'));
  const text = await res.text();
  if (id !== follow.id) { follow.ids.push(id); follow.id = id; if (follow.next) { follow.next = 0; follow.bytes = ''; return; } }
  follow.bytes += text; follow.next = next;
}
function shown() {
  const rows = [];
  for (const line of follow.bytes.split('\n')) {
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === 'agenthub_conversation') rows.push('BOUNDARY');
    else if (r.type === 'user' && typeof r.message?.content === 'string') rows.push('user:' + r.message.content);
    else if (r.type === 'assistant') for (const c of r.message?.content || []) if (c.type === 'text') rows.push('agent:' + c.text);
  }
  return rows;
}

hub.listen(HUB, async () => {
  say('session ' + SESSION + ' generation ' + GENERATION);
  // Pod 1: the autonomous run.
  const auto = start('autonomous', { AGENTHUB_MODE: 'autonomous', AGENTHUB_UI_MODE: 'terminal', AGENTHUB_PROMPT: 'MSG-AUTO the task', AGENTHUB_RESUME: '0', AGENTHUB_WORKDIR: autoWork, ...(process.env.RT_AUTO ? { AGENTHUB_DRIVER: path.resolve(process.env.RT_AUTO) + '/claude/driver.js', CLAUDE_CODE_PLUGIN_DIRS: path.resolve(process.env.RT_AUTO) + '/claude/mods/agenthub-fleet' } : {}) }, process.env.RT_AUTO ? path.resolve(process.env.RT_AUTO) : undefined);
  for (let i = 0; i < 600 && auto.exitCode === null; i++) await sleep(100);
  if (auto.exitCode === null) { say('autonomous server still running after the run; pausing it'); await stop(auto); }
  say('autonomous exit ' + auto.exitCode + ', archive ' + (state ? state.length + ' bytes' : 'MISSING'));
  if (!state) { say('RESULT ' + JSON.stringify({ error: 'no state archive' })); process.exit(1); }
  // Pod 2: a fresh home, restored as entrypoint-common.sh does.
  fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(home);
  fs.writeFileSync(tmp + '/state.tgz', state);
  execFileSync('tar', ['xzf', tmp + '/state.tgz', '--exclude=.claude/backups', '--exclude=./.claude/backups', '-C', home]);
  writeClaudeJson(); writeSettings();
  const restored = execFileSync('find', ['.claude', '-maxdepth', '1', '-name', 'agenthub*'], { cwd: home }).toString().trim().split('\n');
  say('restored ' + JSON.stringify(restored));
  try { say('restored agenthub-conversation.json ' + fs.readFileSync(home + '/.claude/agenthub-conversation.json', 'utf8')); } catch {}
  const inter = start('interactive', { AGENTHUB_MODE: 'interactive', AGENTHUB_UI_MODE: process.env.UI_MODE || 'terminal', AGENTHUB_PROMPT: '',
    AGENTHUB_RESUME: '1', AGENTHUB_STATE_RESTORED: '1', AGENTHUB_REQUIRE_NATIVE_RESUME: GENERATION === '0' ? '0' : '1' });
  if (process.env.HOLD === '1') {
    // The browser proof sends the messages from the real Workspace composer instead.
    say('HOLD agent on ' + AGENT);
    process.on('SIGTERM', async () => { await stop(inter); process.exit(0); });
    return;
  }
  let ws;
  for (let i = 0; i < 100; i++) { try { ws = new WebSocket(`ws://127.0.0.1:${AGENT}/?token=${TOKEN}`, { headers: { 'X-Agent-Token': TOKEN } }); await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); }); break; } catch { ws = null; await sleep(200); } }
  if (!ws) { say('RESULT ' + JSON.stringify({ error: 'agent socket did not open' })); await stop(inter); process.exit(1); }
  let screen = ''; ws.on('message', d => { screen += d.toString(); });
  let polling = true;
  (async () => { while (polling) { try { await poll(); } catch {} await sleep(500); } })();
  await sleep(9000);
  const send = async text => { ws.send(JSON.stringify({ type: 'input', data: '\x1b[200~' + text + '\x1b[201~' })); await sleep(300); ws.send(JSON.stringify({ type: 'input', data: '\r' })); };
  if (process.env.BEFORE) { await send(process.env.BEFORE); await sleep(9000); }
  await send('MSG-ONE first after convert'); await sleep(7000);
  await send('MSG-TWO second after convert'); await sleep(8000);
  polling = false; await sleep(600);
  const rows = shown();
  const native = fs.readdirSync(path.join(home, '.claude', 'projects')).flatMap(d => fs.readdirSync(path.join(home, '.claude', 'projects', d)).filter(f => f.endsWith('.jsonl')).map(f => {
    const t = fs.readFileSync(path.join(home, '.claude', 'projects', d, f), 'utf8'); return d.split('-').slice(-2).join('-') + '/' + f + ':' + JSON.stringify(t.match(/MSG-[A-Z]+|ANSWER-\d+-TO-MSG-[A-Z]+/g) || []); }));
  const result = {
    session: SESSION,
    modelTurns,
    nativeFiles: native,
    transcriptIds: follow.ids,
    boundary: rows.includes('BOUNDARY'),
    workspaceRows: rows,
    msgOneShown: rows.some(r => r.startsWith('user:MSG-ONE')), msgTwoShown: rows.some(r => r.startsWith('user:MSG-TWO')),
    repliesShown: rows.filter(r => /ANSWER-\d+-TO-MSG-(ONE|TWO)/.test(r)).length,
    duplicateUsers: rows.filter(r => r.startsWith('user:')).length - new Set(rows.filter(r => r.startsWith('user:'))).size
  };
  fs.writeFileSync(out + '/screen.txt', screen.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, ''));
  say('RESULT ' + JSON.stringify(result));
  ws.close(); await stop(inter); hub.close(); process.exit(0);
});

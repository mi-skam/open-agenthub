import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const host = 'http://127.0.0.1:8658';
const model = 'http://127.0.0.1:18613';
const runtime = path.resolve('agent-runtime');
const requests = path.resolve(process.argv[2], 'requests');
const get = async route => (await fetch(host + route)).json();
const calls = async () => (await get('/__relay/calls')).map(c => JSON.parse(c.body).text || '');
async function until(check, label) {
  for (let i = 0; i < 180; i++) {
    if (await check()) return;
    await sleep(250);
  }
  throw Error(label + JSON.stringify(await calls()));
}
let serial = 100;
async function chat(agent, text, reject = false) {
  const telegram = agent === 'claude';
  const data = telegram ? { message: { chat: { id: 5, type: reject ? 'group' : 'private' },
    from: { id: 5 }, message_thread_id: 11, message_id: ++serial, text } } :
    { event: { type: 'message', channel: 'C0PROOF', user: reject ? 'U_VICTOR' : 'U_CAROL',
      ts: '1700000001.' + (++serial), thread_ts: '1700000000.000200', text } };
  const res = await fetch(host + (telegram ? '/__tg/update' : '/__slack/envelope'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data)
  });
  assert.ok(res.ok);
}
async function run(agent) {
  const home = fs.mkdtempSync('/tmp/chat-resume-');
  console.log(agent, home);
  const marker = crypto.randomUUID();
  const id = 's-' + agent;
  const state = () => get('/__resume/' + id);
  const env = {
    PATH: process.env.PATH, HOME: home, CODEX_HOME: home + '/.codex', MOCK_KEY: 'proof-key',
    ANTHROPIC_BASE_URL: model, ANTHROPIC_API_KEY: 'proof-key', TERM: 'xterm-256color', LANG: 'C.UTF-8',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', TMPDIR: '/tmp',
    RUNTIME: runtime, NODE_PATH: runtime + '/session-agent/node_modules', AGENTHUB_WORKDIR: home,
    AGENTHUB_CLAUDE_SESSION_ID: crypto.randomUUID(), AGENTHUB_SESSION_ID: id
  };
  fs.mkdirSync(env.CODEX_HOME);
  fs.mkdirSync(home + '/.claude');
  fs.writeFileSync(env.CODEX_HOME + '/config.toml', `model = "gpt-5.1"
model_provider = "mock"
[model_providers.mock]
name = "mock"
base_url = "${model}/v1"
wire_api = "responses"
env_key = "MOCK_KEY"
supports_websockets = false
request_max_retries = 0
[projects."${home}"]
trust_level = "trusted"
`);
  fs.writeFileSync(home + '/.claude.json', JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark',
    autoUpdates: false, customApiKeyResponses: { approved: ['proof-key'], rejected: [] },
    projects: { [home]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  execFileSync(agent, agent === 'claude' ? ['-p', 'seed-' + marker, '--session-id', env.AGENTHUB_CLAUDE_SESSION_ID]
    : ['exec', '--skip-git-repo-check', 'seed-' + marker], { env, cwd: home, timeout: 35000, stdio: 'pipe' });
  if (agent === 'codex') {
    // The autonomous driver saves the exact rollout because --last can select a different thread.
    const rollout = fs.readdirSync(env.CODEX_HOME + '/sessions', { recursive: true }).find(f => f.endsWith('.jsonl'));
    fs.writeFileSync(env.CODEX_HOME + '/agenthub-thread-id', rollout.slice(-42, -6));
  }
  const { hooks } = JSON.parse(execFileSync('bash', [runtime + '/claude/hooks/mcp-policy-hook.sh', '--settings'], { env }));
  fs.writeFileSync(home + '/.claude/settings.json', JSON.stringify({ hooks: {
    Stop: hooks.Stop, UserPromptSubmit: hooks.UserPromptSubmit
  } }));
  const before = (await calls()).length;
  const starts = (await state()).starts;
  await chat(agent, 'denied', true);
  await until(async () => (await calls()).length > before, 'refusal');
  assert.equal((await state()).starts, starts);
  console.log((await calls()).slice(before));
  await chat(agent, 'first-' + marker);
  await chat(agent, 'second-' + marker);
  await until(async () => (await state()).info.phase === 'Pending', 'conversion');
  const log = fs.openSync(home + '/runtime.log', 'w');
  const child = spawn(process.execPath, ['-e',
    'require(process.env.RUNTIME+"/common/server").createCommonServer({driver:require(process.env.RUNTIME+"/' + agent + '/driver")})'],
  { cwd: home, detached: true, stdio: ['ignore', log, log], env: { ...env,
    AGENTHUB_CALLBACK_URL: host + '/internal/sessions/' + id, AGENTHUB_CALLBACK_TOKEN: 'proof-token-' + agent,
    AGENTHUB_MODE: 'interactive', AGENTHUB_PORT: '18658', AGENTHUB_RESUME: '1',
    AGENTHUB_STATE_RESTORED: '1', AGENTHUB_SKILLS_SYNC_SECONDS: '0' } });
  try {
    await until(() => fs.readdirSync(requests).some(file => {
      const body = fs.readFileSync(path.join(requests, file), 'utf8');
      return ['seed-', 'first-', 'second-'].every(prefix => body.includes(prefix + marker));
    }), 'model did not see saved context and both replies');
    await until(async () => (await calls()).slice(before).some(text => text.includes(' — done')), 'completion');
    assert.equal((await state()).starts, starts + 1);
    const sent = (await calls()).slice(before);
    assert.equal(sent.filter(text => text.includes('restarted interactively')).length, 1);
    console.log(agent, 'PASS', sent);
  } finally {
    if (child.exitCode === null) process.kill(-child.pid, 'SIGTERM');
    await sleep(1500);
  }
}
for (const agent of process.argv.slice(3).length ? process.argv.slice(3) : ['claude', 'codex']) await run(agent);

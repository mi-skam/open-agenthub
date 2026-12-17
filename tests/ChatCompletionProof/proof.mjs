import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const runtime = path.resolve('agent-runtime');
const { WebSocketServer } = createRequire(runtime + '/session-agent/package.json')('ws');
const host = 'http://127.0.0.1:8613';
const model = 'http://127.0.0.1:18613';
const terminal = new WebSocketServer({ host: '127.0.0.1', port: 18656 });
const inputs = [];
terminal.on('connection', socket => socket.on('message', raw => {
  const { data } = JSON.parse(raw);
  if (data !== '\r') inputs.push(data);
}));
async function post(route, body, token, method = 'POST') {
  const res = await fetch(host + route, { method, headers: {
    'content-type': 'application/json', 'X-Agent-Token': token ?? ''
  }, body: JSON.stringify(body) });
  assert.ok(res.ok, route + ' ' + res.status + ' ' + await res.text());
}
async function messages() {
  const calls = await (await fetch(host + '/__relay/calls')).json();
  return calls.filter(c => ['chat.postMessage', 'sendMessage'].includes(c.method))
    .map(c => ({ platform: c.platform, ...JSON.parse(c.body) }));
}
function run(agent, prompt, job = false, fail = false) {
  const home = fs.mkdtempSync('/tmp/chat-proof-');
  const env = {
    PATH: process.env.PATH, HOME: home, CODEX_HOME: home, MOCK_KEY: 'proof-key',
    ANTHROPIC_BASE_URL: fail ? 'http://127.0.0.1:1' : model, ANTHROPIC_API_KEY: 'proof-key',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    AGENTHUB_CALLBACK_URL: host + '/internal/sessions/' + (job ? 'job-' : 's-') + agent,
    AGENTHUB_CALLBACK_TOKEN: (job ? 'job-token-' : 'proof-token-') + agent,
    AGENTHUB_MODE: job ? 'autonomous' : 'interactive', AGENTHUB_PORT: '18657', RUNTIME: runtime
  };
  const hooks = JSON.parse(execFileSync('bash', [runtime + '/claude/hooks/mcp-policy-hook.sh', '--settings'], { env }));
  fs.writeFileSync(home + '/config.toml', `model = "gpt-5.1"
model_provider = "mock"
[model_providers.mock]
name = "mock"
base_url = "${fail ? 'http://127.0.0.1:1' : model}/v1"
wire_api = "responses"
env_key = "MOCK_KEY"
request_max_retries = 0
stream_max_retries = 0
`);
  if (job) {
    const result = spawnSync(process.execPath, [path.resolve('tests/ChatCompletionProof/job.cjs'), agent, fail ? 'fail' : 'ok'], {
      env: { ...env, NODE_PATH: runtime + '/session-agent/node_modules', AGENTHUB_WORKDIR: home, AGENTHUB_SESSION_ID: 'job-' + agent,
        AGENTHUB_CLAUDE_SESSION_ID: crypto.randomUUID(), TERMINATION_MESSAGE_PATH: home + '/exit',
        AGENTHUB_SKILLS_SYNC_SECONDS: '0', AGENTHUB_PORT: '0' }, cwd: home, encoding: 'utf8', timeout: 35000
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status === 0, !fail, result.stderr + result.stdout);
    console.log(agent, prompt, result.status);
    return result;
  }
  const result = spawnSync(agent, agent === 'claude'
    ? ['-p', prompt, '--settings', JSON.stringify({ hooks: { Stop: hooks.hooks.Stop } })]
    : ['exec', '--skip-git-repo-check', prompt], { cwd: home, env, encoding: 'utf8', timeout: 45000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status === 0, !fail, result.stderr);
  console.log(agent, prompt, result.status);
  return result;
}
async function chat(agent, platform, own) {
  const before = (await messages()).length;
  const prompt = 'Report ' + agent + ' ' + platform + ' ' + own;
  if (platform === 'telegram') await post('/__tg/update', { message: {
    chat: { id: 5 }, message_id: 100, message_thread_id: agent === 'claude' ? 11 : 22, text: prompt
  } });
  else await post('/__slack/envelope', { event: { type: 'message', user: 'U_ALICE', channel: 'C0PROOF',
    ts: '1700000001.000001', thread_ts: '1700000000.000' + (agent === 'claude' ? '100' : '200'), text: prompt } });
  for (let i = 0; i < 80 && !inputs.length; i++) await sleep(100);
  assert.equal(inputs.shift(), prompt);
  await sleep(350);
  const notify = body => post('/internal/sessions/s-' + agent + '/notify', body, 'proof-token-' + agent);
  if (own) await notify({ event: 'question', message: 'Already answered' });
  run(agent, prompt);
  await sleep(4300);
  const sent = (await messages()).slice(before);
  const notices = sent.filter(m => m.text.includes(' — done'));
  assert.equal(notices.length, own ? 0 : 1, JSON.stringify(sent));
  if (own) assert.equal(sent.filter(m => m.platform === platform && m.text.includes('Already answered')).length, 1);
  else {
    assert.equal(notices[0].platform, platform);
    if (platform === 'telegram') assert.equal(notices[0].message_thread_id, agent === 'claude' ? 11 : 22);
    else assert.equal(notices[0].thread_ts, '1700000000.000' + (agent === 'claude' ? '100' : '200'));
    assert.ok(notices[0].text.includes('https://example.com/s/s-' + agent));
    assert.ok(notices[0].text.includes('ok'));
  }
  await notify({ event: 'question', idle: true, message: 'late idle' });
  await sleep(4100);
  assert.equal((await messages()).length, before + sent.length);
}
async function jobs(agent, fail) {

  const before = (await messages()).length;

  const result = run(agent, 'Check the job', true, fail);
  assert.equal(result.status !== 0, fail);
  await sleep(4500);
  const sent = (await messages()).slice(before);
  assert.deepEqual(sent.map(m => m.platform).sort(), ['slack', 'telegram'], JSON.stringify(sent));
  for (const m of sent) {
    assert.ok(m.text.includes(fail ? 'exited with code' : 'done') && (fail || m.text.includes('ok')), m.text);
    if (fail) assert.ok(!m.text.includes('\nok\n'), 'previous run summary');
    assert.ok(m.text.includes('https://example.com/s/job-' + agent));
  }
}
try {
  await post('/__enabled/true');
  for (const agent of ['claude', 'codex']) {
    if (!process.env.JOBS_ONLY) {
      for (const platform of ['telegram', 'slack']) {
        await chat(agent, platform, false);
        await chat(agent, platform, true);
      }
    }
    await jobs(agent, false);
    await jobs(agent, true);
  }
  const burst = (await messages()).length;
  const status = body => post('/internal/sessions/job-claude/status', body, 'job-token-claude');
  await status({ status: 'Running' });
  await Promise.all([1, 2, 3].map(() => status({ status: 'Failed', reason: 'Issue proof-hidden-value', hasTranscript: false })));
  await sleep(4500);
  const notices = (await messages()).slice(burst);
  assert.deepEqual(notices.map(m => m.platform).sort(), ['slack', 'telegram']);
  assert.ok(notices.every(m => m.text.includes('[secret:') && !m.text.includes('proof-hidden-value')));
  const count = (await messages()).length;
  await post('/__enabled/false');
  for (const status of ['Running', 'Succeeded']) await post('/internal/sessions/job-claude/status', { status }, 'job-token-claude');
  await sleep(4500);
  assert.equal((await messages()).length, count);
  console.log('PASS');
} finally { terminal.close(); }

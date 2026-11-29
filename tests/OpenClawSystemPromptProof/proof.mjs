import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [source, scratch, prefix, expectation] = process.argv.slice(2);
assert.ok(source && scratch && prefix && ['before', 'after'].includes(expectation),
  'Usage: node proof.mjs CHECKOUT SCRATCH OPENCLAW_NPM_PREFIX before|after');
const root = fs.mkdtempSync(path.join(path.resolve(scratch), 'system-prompt-'));
const opt = path.join(root, 'opt');
const runtime = path.join(opt, 'session-agent');
const launcher = path.join(root, 'real-openclaw');
const subject = path.resolve(source, 'agent-runtime');
const installed = path.resolve(prefix, 'lib/node_modules/openclaw');
const pin = fs.readFileSync(path.join(subject, 'openclaw/Dockerfile'), 'utf8')
  .match(/^ARG OPENCLAW_VERSION=(.+)$/m)[1];
assert.equal(JSON.parse(fs.readFileSync(path.join(installed, 'package.json'))).version, pin);
fs.mkdirSync(path.join(opt, 'bin'), { recursive: true });
fs.mkdirSync(runtime);
for (const [, from, to] of fs.readFileSync(path.join(subject, 'openclaw/Dockerfile'), 'utf8')
  .matchAll(/^COPY ([a-z/-]+(?:\.[a-z]+)?) \/opt\/session-agent\/(.+)$/gm)) {
  fs.cpSync(path.join(subject, from), path.join(runtime, to), { recursive: true });
}
fs.chmodSync(path.join(runtime, 'common/setup-cli-auth.sh'), 0o700);
fs.symlinkSync('/opt/session-agent/node_modules', path.join(runtime, 'node_modules'));
fs.writeFileSync(launcher,
  '#!/bin/sh\nexec node /usr/local/lib/node_modules/openclaw/openclaw.mjs "$@"\n', { mode: 0o700 });
const wrapper = path.join(opt, 'bin/openclaw');
fs.copyFileSync(new URL('./openclaw-wrapper.sh', import.meta.url), wrapper);
fs.chmodSync(wrapper, 0o700);

const owner = 'Owner marker 588: résumer avec soin.\nKeep this second line.';
const stale = 'Stale restored instructions marker 588';
const archiveRoot = path.join(root, 'archive');
const legacyAgent = path.join(archiveRoot, '.openclaw/agents/main/agent');
fs.mkdirSync(legacyAgent, { recursive: true });
fs.writeFileSync(path.join(legacyAgent, 'APPEND_SYSTEM.md'), stale);
// The pinned CLI can fill a missing owner variable from restored state during config loading.
const state = path.join(archiveRoot, '.openclaw');
fs.writeFileSync(path.join(state, '.env'), 'AGENTHUB_SYSTEM_PROMPT="' + stale + '"\n');
fs.writeFileSync(path.join(state, 'openclaw.json'), JSON.stringify({
  env: { vars: { AGENTHUB_SYSTEM_PROMPT: stale } }
}));
const archive = path.join(root, 'state.tgz');
execFileSync('tar', ['-czf', archive, '-C', archiveRoot, '.openclaw']);

let recorded;
const server = http.createServer(async (req, res) => {
  if (req.url === '/state.tgz') {
    res.end(fs.readFileSync(archive));
    return;
  }
  if (req.url.startsWith('/internal/sessions/')) {
    res.setHeader('content-type', 'application/json');
    res.end('{}');
    return;
  }
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  recorded = JSON.parse(Buffer.concat(chunks));
  const chunk = (delta, finish_reason) => ({
    id: 'proof', object: 'chat.completion.chunk', created: 0, model: 'proof',
    choices: [{ index: 0, delta, finish_reason }]
  });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const item of [chunk({ role: 'assistant', content: 'Proof complete' }, null), chunk({}, 'stop')]) {
    res.write('data: ' + JSON.stringify(item) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const mock = 'http://127.0.0.1:' + server.address().port;

async function turn(mode, removal = false) {
  recorded = undefined;
  const dir = fs.mkdtempSync(path.join(root, mode + '-'));
  for (const name of ['home', 'tmp', 'secrets', 'work']) fs.mkdirSync(path.join(dir, name));
  const logPath = path.join(dir, 'entrypoint.log');
  const log = fs.openSync(logPath, 'wx+');
  const proot = process.env.PROOT || path.resolve(scratch, 'bin/proot');
  const agentListener = http.createServer();
  await new Promise(resolve => agentListener.listen(0, '127.0.0.1', resolve));
  const port = agentListener.address().port;
  await new Promise(resolve => agentListener.close(resolve));
  const child = spawn(proot, [
    '-b', opt + ':/opt/agenthub',
    '-b', path.join(dir, 'tmp') + ':/tmp',
    '-b', path.join(dir, 'secrets') + ':/secrets',
    '-b', installed + ':/usr/local/lib/node_modules/openclaw',
    '-b', launcher + ':/usr/local/bin/openclaw',
    'bash', '/opt/agenthub/session-agent/openclaw/entrypoint.sh'
  ], {
    detached: true,
    stdio: ['ignore', log, log],
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin', HOME: path.join(dir, 'home'), TERM: 'xterm-256color',
      TERMINATION_MESSAGE_PATH: path.join(dir, 'termination'),
      AGENTHUB_WORKDIR: path.join(dir, 'work'), AGENTHUB_PORT: String(port),
      AGENTHUB_AUTH_MODE: 'apikey', OPENAI_API_KEY: 'sk-proof-not-a-real-key',
      AGENTHUB_SESSION_ID: 'proof', AGENTHUB_FILE_ROOT: path.join(dir, 'files'),
      AGENTHUB_CALLBACK_URL: mock + '/internal/sessions/proof', AGENTHUB_CALLBACK_TOKEN: 'synthetic',
      AGENTHUB_MODE: mode, AGENTHUB_AUTO_APPROVE: '1', AGENTHUB_PROMPT: 'Reply to the proof task.',
      AGENTHUB_FILES_MCP_ENABLED: '1', AGENTHUB_BROWSER_ENABLED: '1',
      AGENTHUB_BLOCKED_MCP_SERVERS: '["agenthub_browser"]',
      PROOF_MODEL_URL: mock + '/v1', npm_config_offline: 'true',
      AGENTHUB_SYSTEM_PROMPT: removal ? '' : owner,
      ...(removal
        ? { AGENTHUB_RESUME: '1', AGENTHUB_STATE_GET_URL: mock + '/state.tgz' }
        : {})
    }
  });
  const exit = new Promise((resolve, reject) => {
    child.once('exit', resolve);
    child.once('error', reject);
  });
  try {
    for (let attempt = 0; attempt < 480 && !recorded && child.exitCode === null; attempt++) {
      await delay(250);
    }
    assert.ok(recorded, 'No model request. See ' + logPath);
    const system = recorded.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    const user = recorded.messages.filter(m => m.role === 'user').map(m => m.content).join('\n');
    const hasCapabilities = system.includes('- agenthub_files: present_file');
    const hasOwner = system.includes(owner);
    assert.match(system, /## Tooling/);
    assert.match(user, /Reply to the proof task\./);
    assert.ok(!user.includes(owner));
    assert.equal(system.split(owner).length - 1, expectation === 'after' && !removal ? 1 : 0);
    assert.equal(hasCapabilities, expectation === 'after');
    assert.ok(!system.includes('- agenthub_browser: a real browser'));
    assert.ok(!system.includes(stale));
    if (removal) {
      // Read the original log even while the child is still writing to its descriptor.
      const output = Buffer.alloc(fs.fstatSync(log).size);
      const bytes = fs.readSync(log, output, 0, output.length, 0);
      assert.match(output.toString('utf8', 0, bytes), /State restored\./);
      assert.ok(!fs.existsSync(path.join(dir, 'home/.openclaw/agents/main/agent/APPEND_SYSTEM.md')));
    }
    console.log(JSON.stringify({ pin, mode, removal, hasOwner, hasCapabilities, blocked: false }));
  } finally {
    try { process.kill(-child.pid, 'SIGTERM'); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
    try { await exit; } finally { fs.closeSync(log); }
  }
}

try {
  for (const mode of ['autonomous', 'interactive']) {
    await turn(mode);
    if (expectation === 'after') await turn(mode, true);
  }
} finally {
  server.close();
}

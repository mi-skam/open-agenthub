// #621 outage proof, driven by prove.sh on a disposable k3s worker. See README.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/tmp/provider-switch-tools/package.json');
const WebSocket = require('ws'), { Terminal } = require('@xterm/headless');
const ns = 'agenthub-sessions', control = 'agenthub';
const kubectl = (...args) => execFileSync('kubectl', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
const json = (...args) => JSON.parse(kubectl(...args, '-o', 'json'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const backendUrl = process.env.PROOF_BACKEND_URL;
const modelUrl = process.env.PROOF_MODEL_HOST_URL;
const key = Buffer.from(json('-n', control, 'get', 'secret', 'agenthub-api-key').data['api-key'], 'base64').toString();
const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Connection: 'close' };
const log = (...parts) => console.log(new Date().toISOString(), ...parts);

async function until(fn, description, seconds = 300) {
  let error;
  for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline;) {
    try { const value = await fn(); if (value) return value; } catch (caught) { error = caught; }
    await sleep(1000);
  }
  throw new Error(description + ': ' + (error?.message ?? 'timeout'));
}
async function api(route, method = 'GET', body, expected = 200) {
  const response = await fetch(backendUrl + '/api/' + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  assert.equal(response.status, expected, method + ' ' + route + ': ' + text);
  return text ? JSON.parse(text) : null;
}
async function openTerminal(id) {
  return until(async () => {
    const term = new Terminal({ cols: 120, rows: 36, allowProposedApi: true });
    const socket = new WebSocket(backendUrl.replace(/^http/, 'ws') + '/ws/sessions/' + id + '/terminal', { headers: { Authorization: 'Bearer ' + key } });
    socket.on('message', data => term.write(data.toString()));
    term.onData(data => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data })); });
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no upstream terminal output')), 10000);
        socket.once('message', () => { clearTimeout(timer); resolve(); });
        socket.once('close', code => { clearTimeout(timer); reject(new Error('terminal closed ' + code)); });
        socket.once('error', error => { clearTimeout(timer); reject(error); });
        socket.once('unexpected-response', (request, response) => { clearTimeout(timer); response.resume(); reject(new Error('terminal HTTP ' + response.statusCode)); });
      });
    } catch (error) { socket.terminate(); term.dispose(); throw error; }
    socket.send(JSON.stringify({ type: 'resize', cols: 120, rows: 36 }));
    const screen = () => { const lines = []; for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)?.translateToString(true) ?? ''); return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(); };
    const type = async text => {
      socket.send(JSON.stringify({ type: 'input', data: text }));
      await sleep(200);
      socket.send(JSON.stringify({ type: 'input', data: '\r' }));
    };
    return { screen, type, close() { socket.close(); term.dispose(); } };
  }, 'connect terminal ' + id, 240);
}
const session = id => api('sessions/' + id);
const conversationHas = async (id, text) => (await api('sessions/' + id + '/conversation?offset=0&max=500')).entries?.some(entry => entry.text?.includes(text));
const podOf = id => { try { return json('-n', ns, 'get', 'pod', 'session-' + id); } catch { return null; } };
const modelRequests = async () => (await (await fetch(modelUrl + '/proof/requests', { signal: AbortSignal.timeout(10000) })).json());
const sql = query => kubectl('-n', control, 'exec', 'postgres-0', '--', 'psql', '-U', 'agenthub', '-d', 'agenthub', '-At', '-c', query).trim();

// Kills the agent CLI of one session pod, and nothing else. A signal sent from a process exec'd into
// the pod is refused with EACCES, not EPERM, although both run as uid 1000 (run 49971554633): a
// security module, not file ownership, rejects it, so the log below prints each process's label.
// The runner is the node, so the proof kills from there. The container's PID 1 is the session
// agent (server.js) and the CLI is its PTY child; only that one host pid is signalled. Matching by
// name across the node would also hit the runner's own processes.
function killAgentCli(podName) {
  const status = json('-n', ns, 'get', 'pod', podName).status.containerStatuses.find(c => c.name === 'agent');
  const containerId = status.containerID.replace(/^containerd:\/\//, '');
  const root = JSON.parse(execFileSync('sudo', ['k3s', 'crictl', 'inspect', '-o', 'json', containerId], { encoding: 'utf8' })).info.pid;
  const field = (pid, name) => fs.readFileSync('/proc/' + pid + '/status', 'utf8').match(new RegExp('^' + name + ':\\s*(.*)$', 'm'))?.[1];
  const argv = pid => fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\0');
  const children = fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
    try { return field(pid, 'PPid') === String(root); } catch { return false; }
  });
  for (const pid of children) {
    let label = '-'; try { label = fs.readFileSync('/proc/' + pid + '/attr/current', 'utf8').trim(); } catch {}
    log(podName, 'child of PID 1:', 'host pid', pid, 'pod pid', field(pid, 'NSpid')?.split(/\s+/).at(-1), 'uid', field(pid, 'Uid')?.split(/\s+/)[0], 'label', label, argv(pid).slice(0, 3).join(' '));
  }
  // The npm package may run as `node /usr/local/bin/claude`, so the name is argv[0] or argv[1].
  const cli = children.filter(pid => argv(pid).slice(0, 2).some(arg => arg.split('/').at(-1) === 'claude'));
  assert.equal(cli.length, 1, podName + ': expected one claude child of the session agent, found ' + cli.join(', '));
  execFileSync('sudo', ['kill', '-KILL', cli[0]], { stdio: 'inherit' });
  log(podName, 'SIGKILL sent to the agent CLI, host pid', cli[0]);
}

// A session pod's own log and screen are gone once cleanup deletes it, and the workflow's
// Diagnostics step only covers the control namespace. Print them while they still exist.
async function dumpSession(item) {
  console.log('---- ' + item.name + ' terminal screen ----\n' + (item.terminal?.screen?.() ?? '(no terminal)'));
  try { console.log('---- ' + item.name + ' agent log ----\n' + kubectl('-n', ns, 'logs', 'session-' + item.id, '-c', 'agent', '--tail=200')); } catch (error) { console.log('agent log:', error.message); }
  try { console.log('---- ' + item.name + ' pod ----\n' + JSON.stringify(podOf(item.id)?.status, null, 1)); } catch {}
  try { console.log('---- ' + item.name + ' model requests ----\n' + JSON.stringify((await modelRequests()).filter(row => row.agent === item.name).map(({ sequence, route, markers, characters }) => ({ sequence, route, markers, characters })))); } catch (error) { console.log('model requests:', error.message); }
  try { console.log('---- ' + item.name + ' conversation ----\n' + JSON.stringify((await api('sessions/' + item.id + '/conversation?offset=0&max=500')).entries?.map(entry => [entry.role ?? entry.kind, entry.text?.slice(0, 160)]))); } catch (error) { console.log('conversation:', error.message); }
  try { console.log('---- interruption row ----\n' + sql(`select * from session_interruptions where session_id='${item.id}'`)); } catch (error) { console.log('interruption row:', error.message); }
}

const created = [];
try {
  await until(async () => { await api('credentials'); return true; }, 'backend ready');
  await api('credentials', 'PUT', { anthropicApiKey: 'synthetic-claude-proof', openAiApiKey: 'synthetic-codex-proof' }, 204);

  // Two sessions that must come back, one whose agent fails on its own and must not.
  const plan = [
    { name: 'claude', agent: 'Claude', first: 'SWITCH-PROOF-101', after: 'SWITCH-PROOF-102' },
    { name: 'codex', agent: 'Codex', first: 'SWITCH-PROOF-201', after: 'SWITCH-PROOF-202' },
    { name: 'self-failing', agent: 'Claude', first: 'SWITCH-PROOF-301' }
  ];
  for (const item of plan) {
    const value = await api('sessions', 'POST', { title: 'Outage proof ' + item.name, agent: item.agent, authMode: 'ApiKey', mode: 'Interactive', prompt: item.first, autoApprove: true });
    item.id = value.id; created.push(value.id);
    item.terminal = await openTerminal(item.id);
    await until(() => conversationHas(item.id, 'Answer ' + item.first), item.name + ': first real CLI answer', 420);
    log(item.name, 'answered', item.first, 'in session', item.id);
  }
  const scheduled = await api('sessions', 'POST', { title: 'Outage proof schedule', agent: 'Claude', authMode: 'ApiKey', mode: 'Scheduled', schedule: '* * * * *', prompt: 'SWITCH-PROOF-401' });
  created.push(scheduled.id);

  // The agent's own failure: kill the CLI with SIGKILL. The session agent reports Failed (#535)
  // before its process exits, which is exactly what the recovery must respect.
  const failing = plan[2];
  failing.terminal.close();
  killAgentCli('session-' + failing.id);
  await until(async () => (await session(failing.id)).phase === 'Failed', 'self-failing session reports Failed', 120);
  log('self-failing: agent killed by SIGKILL, session reports Failed');

  // Give each pod time for a periodic state archive after its answer (first tick 30 s, then every 2 min).
  await sleep(150000);
  const survivors = plan.slice(0, 2);
  for (const item of survivors) item.uid = podOf(item.id).metadata.uid;
  const jobsBefore = new Set(json('-n', ns, 'get', 'jobs').items.map(job => job.metadata.uid));

  // ------------------------------------------------------------------ the outage
  for (const item of survivors) item.terminal.close();
  const database = () => json('-n', control, 'get', 'pod', 'postgres-0').status.containerStatuses.find(c => c.name === 'postgres');
  const previousDatabase = database().containerID;
  const outageAt = new Date();
  log('OUTAGE: killing every k3s process and container on the node');
  execFileSync('sudo', ['/usr/local/bin/k3s-killall.sh'], { stdio: 'inherit' });
  // Long enough for the every-minute schedule to miss several runs.
  await sleep(200000);
  execFileSync('sudo', ['systemctl', 'start', 'k3s'], { stdio: 'inherit' });
  const restartAt = new Date();
  log('k3s started again');
  await until(() => { try { kubectl('get', 'nodes'); return true; } catch { return false; } }, 'API server back', 300);

  // What the platform left behind, before the hub acts on it.
  for (const item of survivors) {
    const pod = podOf(item.id);
    log(item.name, 'pod after restart:', pod ? `${pod.status.phase} reason=${pod.status.reason ?? '-'} agent=${JSON.stringify(pod.status.containerStatuses?.find(c => c.name === 'agent')?.state ?? {})}` : 'gone');
  }
  // Kubelet may still report the old container as Ready. Require a live writable server
  // in the replacement container, then exercise the checkpointer's signal path directly.
  assert.equal(execFileSync('sysctl', ['-n', 'kernel.apparmor_restrict_unprivileged_unconfined'], { encoding: 'utf8' }).trim(), '1');
  await until(() => {
    const db = database();
    return db.ready && db.containerID && db.containerID !== previousDatabase && sql('select pg_is_in_recovery()') === 'f';
  }, 'Postgres out of recovery', 90);
  log('Postgres ready after k3s start (seconds):', (Date.now() - restartAt) / 1000);
  assert.equal(sql("set statement_timeout = '15s'; checkpoint").split('\n').at(-1), 'CHECKPOINT');
  log('Postgres CHECKPOINT passed');
  await until(async () => { await api('credentials'); return true; }, 'backend back', 600);
  kubectl('-n', control, 'rollout', 'status', 'deployment/agenthub-backend', '--timeout=600s');
  const replicas = json('-n', control, 'get', 'pods', '-l', 'app=agenthub-backend').items
    .filter(pod => pod.status.containerStatuses?.every(c => c.ready));
  assert.equal(replicas.length, 2);
  log('ready backend replicas:', replicas.map(pod => pod.metadata.name).join(', '));

  const phases = Object.fromEntries(survivors.map(item => [item.name, []]));
  for (const item of survivors) {
    await until(async () => {
      const value = await session(item.id);
      const seen = value.phase + (value.interruption ? '/' + value.interruption.state : '');
      if (phases[item.name].at(-1) !== seen) phases[item.name].push(seen);
      const pod = podOf(item.id);
      return value.phase === 'Running' && pod && pod.metadata.uid !== item.uid
        && pod.status.containerStatuses?.find(c => c.name === 'agent')?.ready;
    }, item.name + ': back to Running in a new pod', 600);
    log(item.name, 'phases seen after the outage:', phases[item.name].join(' -> '));
    assert(!phases[item.name].some(phase => phase.startsWith('Failed')), item.name + ' was shown as Failed: ' + phases[item.name]);
  }

  // The conversation continues: a new owner turn reaches the model together with the turn from
  // before the outage, which only a resumed native conversation can contain. It goes in as a plain
  // inbox message: before #643 a CLI without the fleet mod (Codex) held such a message until a
  // turn ended, and a resumed CLI reports no turn until someone types (run 49985575423). If it is
  // still held, the proof says so loudly and types the turn into the terminal, the Workspace's
  // path, so the recovery itself is still checked.
  const typedInstead = [];
  for (const item of survivors) {
    item.terminal = await openTerminal(item.id);
    await until(() => /Ask Codex|❯|>\s*$|›/m.test(item.terminal.screen()), item.name + ': prompt shown after recovery', 120)
      .catch(() => log(item.name, 'no prompt recognised on screen'));
    const sent = await until(() => api('sessions/' + item.id + '/messages', 'POST', { body: item.after }), item.name + ': send after recovery', 120);
    log(item.name, 'plain message after recovery:', JSON.stringify(sent));
    try {
      await until(() => conversationHas(item.id, 'Answer ' + item.after), item.name + ': answer to the plain message', 240);
      log(item.name, 'plain message to the resumed session was answered');
    } catch {
      log('PLAIN MESSAGE NOT DELIVERED to the resumed', item.name, 'session; typing the turn instead');
      await dumpSession(item);
      typedInstead.push(item.name);
      await item.terminal.type(item.after);
      try {
        await until(() => conversationHas(item.id, 'Answer ' + item.after), item.name + ': answer after recovery', 420);
      } catch (error) {
        await dumpSession(item);
        throw error;
      }
    }
    const rows = await modelRequests();
    const resumed = rows.find(row => row.agent === item.name && row.markers?.includes(item.after) && row.markers.includes(item.first));
    assert(resumed, item.name + ': model request after recovery lacks the earlier turn ' + JSON.stringify(rows.filter(row => row.agent === item.name)));
    log(item.name, 'continued its conversation: request after the outage carries', resumed.markers.join(', '));
    item.terminal.close();
  }

  // The agent that failed on its own stays failed: no new pod, no interruption.
  const failed = await session(failing.id);
  assert.equal(failed.phase, 'Failed');
  const failedPod = podOf(failing.id);
  assert(!failedPod || failedPod.status.phase !== 'Running', 'self-failing session was restarted');
  assert.equal(sql(`select count(*) from session_interruptions where session_id='${failing.id}'`), '0');
  log('self-failing: still Failed, not restarted');

  // Two replicas, one restart per session: the interruption row counts one attempt, and the
  // backend logs of both replicas together name one restart.
  const logs = replicas.map(pod => kubectl('-n', control, 'logs', pod.metadata.name, '-c', 'backend')).join('\n');
  for (const item of survivors) {
    const attempts = sql(`select attempts from session_interruptions where session_id='${item.id}'`);
    const restarts = logs.split('\n').filter(line => line.includes('Restarting session ' + item.id)).length;
    log(item.name, `interruption attempts=${attempts}, restart log lines across ${replicas.length} replicas=${restarts}`);
    assert.equal(attempts, '1');
    assert.equal(restarts, 1);
  }

  // Scheduled: the CronJob controller starts one missed run after the outage, not one per missed
  // minute. A Job's name ends in its scheduled time in minutes since the epoch, so a run created
  // well after that time is a catch-up for a missed minute. A catch-up may come at any second of a
  // minute and the next on-time run at the following boundary (run 49995492436: 07:02:27, then
  // 07:03:00), so a gap between creations cannot tell a burst apart; the number of catch-ups can.
  await sleep(90000);
  const jobsAfter = json('-n', ns, 'get', 'jobs').items
    .filter(job => !jobsBefore.has(job.metadata.uid) && job.metadata.ownerReferences?.some(owner => owner.name === 'session-' + scheduled.id))
    .map(job => ({ created: new Date(job.metadata.creationTimestamp), scheduled: new Date(Number(job.metadata.name.split('-').at(-1)) * 60000) }))
    .filter(job => job.created >= outageAt).sort((a, b) => a.created - b.created);
  log('scheduled jobs created since the outage (scheduled -> created):',
    jobsAfter.map(job => job.scheduled.toISOString().slice(11, 19) + ' -> ' + job.created.toISOString().slice(11, 19)).join(', '));
  assert(jobsAfter.length >= 1, 'no run after the outage');
  assert(jobsAfter.every(job => !Number.isNaN(job.scheduled.getTime())), 'a job name does not end in its scheduled minute');
  const catchUps = jobsAfter.filter(job => job.created - job.scheduled > 30000);
  assert(catchUps.length <= 1, 'missed runs started in a burst: ' + catchUps.length + ' catch-up runs');
  assert.equal(new Set(jobsAfter.map(job => job.scheduled.getTime())).size, jobsAfter.length, 'one scheduled minute ran twice');
  log(`OUTAGE PROOF PASSED (outage ${Math.round((restartAt - outageAt) / 1000)} s; plain message after recovery ` +
    (typedInstead.length ? 'NOT delivered to ' + typedInstead.join(', ') + ', typed instead)' : 'answered by every session)'));
} finally {
  for (const id of created) {
    try { await api('sessions/' + id, 'DELETE', undefined, 204); } catch (error) { console.error('cleanup', id, error.message); }
  }
}

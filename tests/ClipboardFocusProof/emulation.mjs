// What Emulation.setFocusEmulationEnabled does to a background tab, with raw CDP and no Playwright
// (#740): focus belongs to the page (last write from any session wins), visibility to the session
// that turned the emulation on (until it detaches).
// Run from browser-runtime/ with DISPLAY and AGENTHUB_TEST_BROWSER_EXECUTABLE set:
//   node ../tests/ClipboardFocusProof/emulation.mjs
import { launchBrowser } from '../../browser-runtime/test/launch-browser.mjs';

const cleanup = [];
let next = 0;
function cdp(url) {
  const socket = new WebSocket(url);
  const waiting = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    // Only answers to our own numbered requests; events and anything else the socket sends are
    // not looked up, let alone called.
    if (!Number.isInteger(message.id) || !waiting.has(message.id)) return;
    const resolve = waiting.get(message.id);
    waiting.delete(message.id);
    if (typeof resolve === 'function') resolve(message);
  };
  const open = new Promise(resolve => { socket.onopen = resolve; });
  const send = (method, params = {}, sessionId) => new Promise(resolve => {
    const id = ++next;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return { open, send, close: () => socket.close() };
}

try {
  const endpoint = await launchBrowser({ diagnostic: () => {} }, cleanup);
  const client = cdp((await (await fetch(`${endpoint}/json/version`)).json()).webSocketDebuggerUrl);
  await client.open;
  const background = (await client.send('Target.getTargets')).result.targetInfos.find(info => info.type === 'page').targetId;
  const front = (await client.send('Target.createTarget', { url: 'about:blank' })).result.targetId;
  await client.send('Target.activateTarget', { targetId: front });
  const attach = async targetId => (await client.send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId;
  const reader = { background: await attach(background), front: await attach(front) };
  const read = async session => (await client.send('Runtime.evaluate',
    { expression: '`${document.hasFocus()} ${document.visibilityState}`', returnByValue: true }, session)).result.result.value;
  const rows = [];
  const show = async label => rows.push({ step: label, background: await read(reader.background), front: await read(reader.front) });

  await show('no emulation');
  const enabling = await attach(background);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: true }, enabling);
  await show('session E enables emulation on background');
  const other = await attach(background);
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: false }, other);
  await show('session O disables it');
  await client.send('Target.detachFromTarget', { sessionId: other });
  await show('O detached');
  await client.send('Target.detachFromTarget', { sessionId: enabling });
  await show('E detached');
  console.table(rows);
  client.close();
} finally {
  for (const step of cleanup.reverse()) await step().catch(() => undefined);
}

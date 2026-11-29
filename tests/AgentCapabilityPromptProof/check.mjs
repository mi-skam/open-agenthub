// Reads the model requests recorded by model.mjs and reports what the CLI sent: the capability
// block, the owner's own system prompt, and each in-pod server's MCP instructions.
//   node check.mjs <outdir> <open|blocked>
import fs from 'node:fs';

const [out, scenario] = process.argv.slice(2);
// Phrases unique to each source, plain ASCII so JSON escaping cannot hide them.
const MARKERS = {
  capabilityBlock: '# AgentHub session',
  blockSecretRequest: 'Call secret_request; never ask the user to paste',
  blockBrowserLine: '- agenthub_browser:',
  ownerPrompt: 'OWNER-MARKER-585',
  instructionsBrowser: 'shown live to the user next to the',
  instructionsSessions: 'AgentHub platform tools for this session',
  instructionsFiles: 'which the user sees in the web app',
  instructionsNetwork: 'outgoing traffic is limited to DNS'
};
const dir = `${out}/requests`;
const files = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
const rows = files.map(file => {
  const raw = fs.readFileSync(`${dir}/${file}`, 'utf8');
  let toolNames = [];
  try {
    const body = JSON.parse(raw);
    toolNames = (body.tools || []).map(t => t.name || t.function?.name).filter(Boolean);
  } catch { /* not json */ }
  const found = Object.fromEntries(Object.entries(MARKERS).map(([k, v]) => [k, raw.includes(v)]));
  return { file, bytes: raw.length, tools: toolNames.length,
    browserTools: toolNames.filter(n => /browser_/.test(n)).length, found };
});
// Agent turns are the requests carrying the owner's prompt and offering tools. Probes carry
// neither, and side requests such as Codex's title generation repeat the prompt but offer no
// tools. The first is what a fresh session starts with, the last what it has once every server
// is connected.
const turns = rows.filter(r => r.found.ownerPrompt && r.tools > 0);
console.log(`requests recorded: ${rows.length}`);
for (const r of rows) console.log(`  ${r.file} ${r.bytes}B tools=${r.tools} ${Object.entries(r.found).filter(([, v]) => v).map(([k]) => k).join(',')}`);
if (!turns.length) { console.log('RESULT: no request with the owner prompt'); process.exit(0); }
for (const [label, turn] of [['first', turns[0]], ['last', turns.at(-1)]])
  console.log(`RESULT ${label} turn (${turn.file}): ` + JSON.stringify({ scenario, ...turn.found, browserToolsOffered: turn.browserTools }));

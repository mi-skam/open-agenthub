// Recording mock model for the #585 proof. Answers the Anthropic Messages API (Claude Code), the
// OpenAI Responses API (Codex) and Chat Completions (OpenCode, OpenClaw) with a fixed "done", and
// writes every request body it receives to <outdir>/requests/, because what is under test is
// exactly what the CLI put into its request: the system prompt and the MCP server instructions.
//   node model.mjs <port> <outdir>
import fs from 'node:fs';
import http from 'node:http';

const port = Number(process.argv[2] || 18600);
const out = process.argv[3] || '.';
fs.mkdirSync(`${out}/requests`, { recursive: true });
let n = 0;

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString();
    const path = new URL(req.url, 'http://x').pathname;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* not json */ }
    if (req.method === 'POST') fs.writeFileSync(`${out}/requests/${String(++n).padStart(3, '0')}${path.replaceAll('/', '_')}.json`, raw);
    console.log(JSON.stringify({ method: req.method, path, bytes: raw.length }));

    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'm1', object: 'model', created: 0, owned_by: 'mock' }] }));
    }
    // model-endpoint.js probes each route with a body that has only `model`; a real server rejects
    // that as a bad request, which is what tells the runtime the route exists.
    if (!body.messages && !body.input) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end('{"error":"bad request"}');
    }
    if (path.startsWith('/v1/messages')) {
      if (path.includes('count_tokens') || !body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ input_tokens: 10, id: 'x', type: 'message', role: 'assistant', model: body.model,
          content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: body.model, content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      return res.end();
    }
    if (path.endsWith('/responses')) {
      const id = `r${n}`;
      const item = { type: 'message', role: 'assistant', id: `m${id}`, content: [{ type: 'output_text', text: 'done' }] };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return res.end([
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
      ].map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
    }
    if (path.endsWith('/chat/completions')) {
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }], usage }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const b = { id: `c${n}`, object: 'chat.completion.chunk', created: 1, model: body.model };
      const send = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
      send({ ...b, choices: [{ index: 0, delta: { role: 'assistant', content: 'done' } }] });
      send({ ...b, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      send({ ...b, choices: [], usage });
      return res.end('data: [DONE]\n\n');
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
}).listen(port, '127.0.0.1', () => console.log(`mock model on ${port}`));

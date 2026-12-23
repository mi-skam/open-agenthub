// The MCP SDK reaches @hono/node-server only through its streamable-HTTP server transport, so this
// runs one tool call over that transport with the SDK and hono copies inside the OpenClaw tree.
// OpenClaw itself only uses the SDK's clients and stdio server; this covers the SDK's own range
// (^1.19.9 || ^2.0.5) for the 2.x pin.
// usage: node sdk-http-proof.mjs <openclaw package dir>
import http from 'node:http';
import { randomUUID } from 'node:crypto';
const sdk = `${process.argv[2]}/node_modules/@modelcontextprotocol/sdk/dist/esm`;
const { McpServer } = await import(`${sdk}/server/mcp.js`);
const { StreamableHTTPServerTransport } = await import(`${sdk}/server/streamableHttp.js`);
const { Client } = await import(`${sdk}/client/index.js`);
const { StreamableHTTPClientTransport } = await import(`${sdk}/client/streamableHttp.js`);

const server = new McpServer({ name: 'proof', version: '1.0.0' });
server.tool('echo', 'echo text', async () => ({ content: [{ type: 'text', text: 'echo-ok' }] }));
const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
await server.connect(transport);
const httpServer = http.createServer((req, res) => transport.handleRequest(req, res));
await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));

const client = new Client({ name: 'proof-client', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpServer.address().port}/mcp`)));
const tools = (await client.listTools()).tools.map((t) => t.name);
const result = await client.callTool({ name: 'echo', arguments: {} });
const hono = JSON.parse(await (await import('node:fs/promises')).readFile(
  `${process.argv[2]}/node_modules/@hono/node-server/package.json`, 'utf8')).version;
console.log(`sdk streamable-http with @hono/node-server ${hono}: tools=${tools} result=${result.content[0].text}`);
await client.close(); httpServer.close(); process.exit(0);

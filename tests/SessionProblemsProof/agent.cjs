// Feed the real terminal proxy the two runtime status frames without putting sign-in data in an archive.
const { WebSocketServer } = require(process.env.WS || 'ws')
const server = new WebSocketServer({ host: '127.0.0.1', port: 7699 })
server.on('connection', socket => {
  for (const frame of [
    { subtype: 'persistence', withheld: true },
    { subtype: 'handover', failed: true, reason: 'context_clear_input_not_ready', next: 'it is sent at the next safe point' }
  ]) socket.send(JSON.stringify({ type: 'agenthub', ...frame }))
})

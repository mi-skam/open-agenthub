// The browser's network, as a TCP proxy in front of Vite: LISTEN (default 5173) -> TARGET (5174).
// A dropped network does not close anyone's TCP connections; the packets just stop arriving, and
// both ends keep the connection until a timeout many minutes later. Playwright's setOffline
// fires the page's offline/online events and fails new requests, but leaves an open WebSocket
// working, so on its own it cannot show a socket that "looks open but is dead". This proxy can:
//   POST /drop     every connection open now goes silent for good (never closed, never forwarded);
//                  new connections are refused while dropped
//   POST /restore  new connections work again; the silent ones stay silent, as after a real drop
//   GET  /stats    counts
// Control port: CONTROL (default 5199).
import net from 'node:net'
import http from 'node:http'

const LISTEN = Number(process.env.LISTEN || 5173)
const TARGET = Number(process.env.TARGET || 5174)
const CONTROL = Number(process.env.CONTROL || 5199)
const live = new Set()
let dropped = false
let silenced = 0

net.createServer(client => {
  client.on('error', () => {})
  if (dropped) { client.destroy(); return }
  const upstream = net.connect(TARGET, '127.0.0.1')
  upstream.on('error', () => client.destroy())
  const pair = { client, upstream, dead: false }
  live.add(pair)
  client.on('data', chunk => { if (!pair.dead) upstream.write(chunk) })
  upstream.on('data', chunk => { if (!pair.dead) client.write(chunk) })
  const end = () => { if (pair.dead) return; live.delete(pair); client.destroy(); upstream.destroy() }
  client.on('close', end)
  upstream.on('close', end)
}).listen(LISTEN, '127.0.0.1')

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/drop') {
    dropped = true
    for (const pair of live) { pair.dead = true; silenced++ }
    live.clear()
  } else if (req.method === 'POST' && req.url === '/restore') {
    dropped = false
  }
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ dropped, live: live.size, silenced }))
}).listen(CONTROL, '127.0.0.1', () => console.log(`net-proxy :${LISTEN} -> :${TARGET}, control :${CONTROL}`))

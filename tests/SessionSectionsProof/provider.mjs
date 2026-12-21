import { createServer } from 'node:http'

// Keep the disposable provider local. Connection status still comes from the real owner store.
createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify([{ path: 'example', path_with_namespace: 'team/example',
    http_url_to_repo: 'https://example.com/team/example.git', default_branch: 'main' }]))
}).listen(8137, '127.0.0.1')

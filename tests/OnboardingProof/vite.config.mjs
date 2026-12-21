// The branch's frontend over HTTPS on the pod IP, so the session browser (another pod) gets a
// secure context for PKCE and WebSockets; the identity fixture is proxied under /__identity.
import frontend from '../../frontend/vite.config.js'
import fs from 'node:fs'
import path from 'node:path'
const RIG = process.env.RIG || process.env.HOME + '/rig/ux'
export default ({ mode }) => {
  const config = frontend({ mode })
  config.root = path.resolve(import.meta.dirname, '../../frontend')
  config.server.host = '0.0.0.0'
  config.server.https = { key: fs.readFileSync(`${RIG}/ui.key`), cert: fs.readFileSync(`${RIG}/ui.crt`) }
  config.server.proxy['/__identity'] = { target: 'http://127.0.0.1:8090', rewrite: p => p.replace(/^\/__identity/, '') }
  return config
}

import fs from 'node:fs'
import frontend from '../../frontend/vite.config.js'

// The session browser runs in another pod, and a plain-HTTP pod address is not a secure context:
// without crypto.subtle the real OIDC client cannot build its PKCE challenge. PROOF_TLS_* serve
// Vite over HTTPS with a throwaway certificate for that address instead.
export default ({ mode }) => {
  const config = frontend({ mode })
  config.root = new URL('../../frontend', import.meta.url).pathname
  if (process.env.PROOF_TLS_KEY)
    config.server.https = { key: fs.readFileSync(process.env.PROOF_TLS_KEY), cert: fs.readFileSync(process.env.PROOF_TLS_CERT) }
  config.server.proxy['/__identity'] = { target: 'http://127.0.0.1:8090', rewrite: path => path.replace(/^\/__identity/, '') }
  return config
}

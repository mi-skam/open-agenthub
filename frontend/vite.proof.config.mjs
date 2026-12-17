import base from './vite.config.js'
const config = base({ mode: 'development' })
config.server.proxy = { '/api': { target: 'http://127.0.0.1:8081', changeOrigin: true } }
config.server.allowedHosts = true
export default config

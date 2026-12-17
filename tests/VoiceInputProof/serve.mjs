import { createServer } from '../../frontend/node_modules/vite/dist/node/index.js'
import { fileURLToPath } from 'node:url'

const server = await createServer({
  root: fileURLToPath(new URL('../../frontend', import.meta.url)),
  server: { host: '127.0.0.1', strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8080' }
  } },
  plugins: [{
    name: 'composer-proof',
    configureServer(dev) {
      dev.middlewares.use('/voice-proof', async (_, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end(await dev.transformIndexHtml('/voice-proof', `<!doctype html>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <div id="app"></div><script type="module">
          import { createApp, h } from 'vue'
          import Composer from '/src/components/workspace/WorkspaceComposer.vue'
          import '/src/style.css'
          window.sent = []
          createApp({ render: () => h(Composer, {
            sessionId: 'proof', enabled: true, dictation: location.search === '?browser' ? 'browser' : 'hub',
            send: async value => window.sent.push(value)
          }) }).mount('#app')
          </script>`))
      })
    }
  }]
})
await server.listen()
